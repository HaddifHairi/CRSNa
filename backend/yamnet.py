"""Classify live ESP32 PCM with YAMNet and publish replayable acoustic incidents."""

import argparse
from base64 import b64encode
from collections import deque
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json
import logging
import os
from pathlib import Path
import re
from struct import Struct
import subprocess
from threading import Condition
import time
from uuid import uuid4
from zipfile import ZipFile

from paho.mqtt import client as mqtt

from ingest import MAX_INCIDENT_MS, decode

SAMPLE_RATE = 16_000
WINDOW = 15_600
HOP = 7_680
PACKET = Struct("<II512s")
PCM_BYTES = PACKET.size - 8
WINDOW_PACKETS = (2 * WINDOW + PCM_BYTES - 1) // PCM_BYTES
HOP_PACKETS = 2 * HOP // PCM_BYTES
SESSION_TIMEOUT = 12
MAX_GAP_PACKETS = 2
MAX_WINDOW_LOSS = 3
MAX_PACKET_PAUSE = 0.5
MODEL_HASH = "4d8b4a53282dc83ef04e3e7dbc4fbc98082e34e44ed798e16c3a0cdd4c584faf"
HISTORY_BYTES = MAX_INCIDENT_MS * (2 * SAMPLE_RATE // 1000)
LEAD_IN_MS = 4000


class LiveAudio:
    """Buffer one node's continuous PCM with at most one window awaiting inference."""

    def __init__(self):
        self.changed = Condition()
        self.session = 0
        self.revision = 0
        self.sequence = None
        self.samples = bytearray()
        self.packet_loss = deque()
        self.pending = None
        self.last_heartbeat = 0.0
        self.last_packet = 0.0
        self.history = bytearray()
        self.end_sample = 0

    def _clear(self):
        self.revision += 1
        self.sequence = None
        self.samples.clear()
        self.packet_loss.clear()
        self.pending = None
        self.history.clear()
        self.end_sample = 0

    def set_session(self, session):
        with self.changed:
            now = time.monotonic()
            if session != self.session or now - self.last_heartbeat > SESSION_TIMEOUT:
                self._clear()
            self.session = session
            self.last_heartbeat = now

    def feed(self, data):
        if len(data) != PACKET.size:
            return
        session, sequence, pcm = PACKET.unpack(data)
        with self.changed:
            now = time.monotonic()
            if not session or session != self.session or now - self.last_heartbeat > SESSION_TIMEOUT:
                return
            if self.sequence is not None:
                distance = (sequence - self.sequence) & 0xFFFFFFFF
                # Ignore duplicates and packets older than the latest accepted packet.
                if distance == 0 or distance >= 0x80000000:
                    return
                if distance > MAX_GAP_PACKETS + 1 or now - self.last_packet > MAX_PACKET_PAUSE:
                    self._clear()
                elif distance > 1:
                    missing = distance - 1
                    silence = bytes(missing * PCM_BYTES)
                    self.samples.extend(silence)
                    self.history.extend(silence)
                    self.end_sample += missing * PCM_BYTES // 2
                    self.packet_loss.extend([True] * missing)
            self.sequence = sequence
            self.last_packet = now
            self.samples.extend(pcm)
            self.history.extend(pcm)
            self.end_sample += PCM_BYTES // 2
            if len(self.history) > HISTORY_BYTES:
                del self.history[:-HISTORY_BYTES]
            self.packet_loss.append(False)
            if len(self.samples) >= 2 * WINDOW:
                if sum(list(self.packet_loss)[:WINDOW_PACKETS]) <= MAX_WINDOW_LOSS:
                    end = self.end_sample - (len(self.samples) // 2 - WINDOW)
                    self.pending = self.revision, now, bytes(self.samples[:2 * WINDOW]), end
                    self.changed.notify()
                del self.samples[:2 * HOP]
                for _ in range(HOP_PACKETS):
                    self.packet_loss.popleft()

    def take(self):
        with self.changed:
            self.changed.wait_for(lambda: self.pending is not None, timeout=1)
            result, self.pending = self.pending, None
            return result

    def clip(self, revision, start, end):
        with self.changed:
            if self.revision != revision:
                return None
            oldest_sample = self.end_sample - len(self.history) // 2
            start = max(start, oldest_sample)
            if start >= end:
                return None
            return start, bytes(self.history[2 * (start - oldest_sample):2 * (end - oldest_sample)])


class Yamnet:
    def __init__(self, path):
        import numpy as np
        from ai_edge_litert.interpreter import Interpreter

        if sha256(path.read_bytes()).hexdigest() != MODEL_HASH:
            raise ValueError("Unexpected YAMNet file. Use the pinned model from the setup guide.")
        with ZipFile(path) as archive:
            labels = archive.read("yamnet_label_list.txt").decode().splitlines()

        self.np = np
        self.model = Interpreter(model_path=str(path), num_threads=2)
        self.model.allocate_tensors()
        self.input = self.model.get_input_details()[0]
        self.output = self.model.get_output_details()[0]["index"]
        self.labels = labels

    def classify(self, pcm, *, show_scores=False):
        np = self.np
        audio = np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768
        if np.sqrt(np.mean(audio ** 2)) < 0.001:
            return []
        gain = min(5, max(1, 0.72 / float(np.max(abs(audio)))))
        audio *= gain
        self.model.set_tensor(self.input["index"], audio.reshape(self.input["shape"]))
        self.model.invoke()
        scores = self.model.get_tensor(self.output).reshape(-1)
        top = np.argsort(-scores, kind="stable")[:28]
        if show_scores:
            logging.info("Top sounds: %s", ", ".join(f"{self.labels[i]} {scores[i]:.1%}" for i in top[:3]))
        return [{"categoryName": self.labels[i], "score": float(scores[i])} for i in top]

    def signal(self, pcm):
        np = self.np
        audio = np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768
        centered = audio - audio.mean()
        spectrum = abs(np.fft.rfft(centered * np.hanning(len(audio))))
        dominant = 1 + np.argmax(spectrum[1:]) if np.any(spectrum[1:]) else 0
        return {
            "rms": float(np.sqrt(np.mean(centered ** 2))),
            "peak": float(np.max(abs(centered))),
            "dominant_frequency_hz": float(dominant * SAMPLE_RATE / len(audio)),
            "clipped_samples": int(np.count_nonzero((audio == -1) | (audio == 32767 / 32768))),
        }


def evaluate_rules(rules, categories, end, reset):
    millis = end * 1000 // SAMPLE_RATE
    rules.stdin.write(json.dumps({"categories": categories, "time": millis, "reset": reset}) + "\n")
    rules.stdin.flush()
    result = rules.stdout.readline()
    if not result:
        raise RuntimeError("The acoustic rules process stopped")
    return json.loads(result)


@dataclass
class RecordedIncident:
    event_id: str
    number: int
    timestamp: datetime
    start_sample: int
    duration: int
    cues: list
    pcm: bytes
    update: dict


def capture_event(audio, revision, end, update, received, previous):
    start_ms = min(cue["start"] for cue in update["cues"]) - LEAD_IN_MS
    start = start_ms * SAMPLE_RATE // 1000
    if previous:
        start = min(start, previous.start_sample)
    clip = audio.clip(revision, start, end)
    if clip is None:
        return previous
    first_sample, pcm = clip
    origin = first_sample * 1000 // SAMPLE_RATE
    duration = len(pcm) * 1000 // (2 * SAMPLE_RATE)
    cues = [{**cue, "start": max(0, cue["start"] - origin), "end": cue["end"] - origin}
            for cue in update["cues"] if cue["end"] > origin]
    timestamp = (previous.timestamp if previous else datetime.now(timezone.utc)
                 - timedelta(seconds=time.monotonic() - received))
    event_id = previous.event_id if previous else uuid4().hex
    return RecordedIncident(event_id, update["number"], timestamp, first_sample, duration, cues, pcm, update)


def publish_event(client, topic, node, classifier, event, *, pending=False):
    update = event.update
    cue_ids = {cue["id"] for cue in event.cues}
    payload = {
        "schema_version": 1, "node_id": node, "firmware_version": "yamnet-3",
        "source": "microphone", "runtime": "esp32", "event_id": event.event_id,
        "timestamp": event.timestamp.isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        "event_type": "acoustic_incident", "reason": update["reason"],
        "priority": update["priority"], "confidence": update["score"],
        "duration_ms": event.duration, "signal": classifier.signal(event.pcm), "cues": event.cues,
        "supports": [cue for cue in update["supports"] if cue in cue_ids],
    }
    if pending:
        payload["recording_pending"] = True
    else:
        payload["event_pcm"] = b64encode(event.pcm).decode("ascii")
    receipt = client.publish(topic, json.dumps(payload), qos=1)
    if receipt.rc != mqtt.MQTT_ERR_SUCCESS:
        logging.warning("Could not publish %s", update["reason"])
    elif pending:
        logging.info("%s (collecting recording)", update["reason"])
    else:
        logging.info("%s (%.0f%% cue score, %.1fs recording)",
                     update["reason"], 100 * update["score"], event.duration / 1000)
    return receipt


def run(args):
    classifier = Yamnet(args.model)
    audio = LiveAudio()
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=f"crsna-yamnet-{args.node}")
    client.max_queued_messages_set(8)
    if username := os.getenv("CRSNA_MQTT_USER"):
        client.username_pw_set(username, os.getenv("CRSNA_MQTT_PASSWORD"))
    if args.tls_ca:
        client.tls_set(ca_certs=str(args.tls_ca))

    topic = f"crsna/nodes/{args.node}"
    heartbeat_topic = f"{topic}/heartbeat"
    audio_topic = f"{topic}/audio"
    event_topic = f"{topic}/events"

    def on_connect(client, userdata, flags, reason, properties):
        if reason.is_failure:
            logging.error("MQTT connection failed: %s", reason)
            return
        client.subscribe([(heartbeat_topic, 1), (audio_topic, 0)])
        logging.info("Waiting for live audio from %s", args.node)

    def on_disconnect(client, userdata, flags, reason, properties):
        audio.set_session(0)

    def on_message(client, userdata, message):
        if message.retain:
            return
        if message.topic == audio_topic:
            audio.feed(message.payload)
        elif message.topic == heartbeat_topic:
            try:
                _, heartbeat = decode(heartbeat_topic, message.payload)
            except ValueError:
                return
            audio.set_session(heartbeat.get("audio_session", 0))

    client.on_connect = on_connect
    client.on_disconnect = on_disconnect
    client.on_message = on_message
    rules = subprocess.Popen(["node", str(Path(__file__).with_name("yamnet-rules.mjs"))],
                             stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    revision = None
    deadline = float("inf")
    event = None
    next_score_log = 0.0
    try:
        client.connect_async(args.host, args.port)
        client.loop_start()
        while True:
            window = audio.take()
            if revision != audio.revision or (window is None and time.monotonic() > deadline):
                if event:
                    publish_event(client, event_topic, args.node, classifier, event)
                event = None
                revision = None
                deadline = float("inf")
            if window is None:
                continue
            window_revision, received, pcm, end = window
            now = time.monotonic()
            if now - received > 2 or window_revision != audio.revision:
                continue
            show_scores = args.show_scores and now >= next_score_log
            if show_scores:
                next_score_log = now + 1
            categories = classifier.classify(pcm, show_scores=show_scores)
            if window_revision != audio.revision:
                continue
            result = evaluate_rules(rules, categories, end, revision != window_revision)
            revision = window_revision
            deadline = received + result["idleMs"] / 1000
            update = result.get("update")
            if event:
                closing = event.number != result.get("incident")
                # Keep the audio after the last cue even when the rules have no metadata update.
                latest = event.update if closing else update or event.update
                event = capture_event(audio, revision, end, latest, received, event)
                if closing:
                    publish_event(client, event_topic, args.node, classifier, event)
                    event = None
            if event is None and update:
                event = capture_event(audio, revision, end, update, received, None)
                if event:
                    publish_event(client, event_topic, args.node, classifier, event, pending=True)
    except KeyboardInterrupt:
        if event:
            receipt = publish_event(client, event_topic, args.node, classifier, event)
            if receipt.rc == mqtt.MQTT_ERR_SUCCESS:
                receipt.wait_for_publish(timeout=2)
    finally:
        rules.stdin.close()
        rules.stdout.close()
        rules.wait()
        client.disconnect()
        client.loop_stop()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", default=1884, type=int)
    parser.add_argument("--node", default="CRSNA-001")
    parser.add_argument("--model", type=Path, default=Path(__file__).parent / ".data/yamnet.tflite")
    parser.add_argument("--tls-ca", type=Path)
    parser.add_argument("--show-scores", action="store_true", help="Log top predictions roughly once a second")
    args = parser.parse_args()
    if not re.fullmatch(r"CRSNA-[A-Z0-9-]{1,32}", args.node):
        parser.error("use a CRSNA node ID")
    logging.basicConfig(level=logging.INFO)
    if not args.model.is_file():
        parser.error(f"model file missing: {args.model} (see the setup guide)")
    run(args)
