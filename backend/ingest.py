"""Store validated CRSNa telemetry and detected event clips in SQLite."""

import argparse
from base64 import b64decode
from binascii import Error as Base64Error
from datetime import datetime
import json
import logging
import math
import os
from pathlib import Path
import re
import sqlite3
import ssl
from struct import iter_unpack
import time

from paho.mqtt import client as mqtt

HERE = Path(__file__).resolve().parent
DEFAULT_DB = HERE / ".data" / "telemetry.sqlite"
TOPIC = re.compile(r"crsna/nodes/(CRSNA-[A-Z0-9-]{1,32})/(events|heartbeat)")
SOURCES = {"synthetic", "prerecorded", "microphone"}
LEGACY_ALERT_TYPES = {"distress_like_sound", "impact_sound", "traffic_sound"}
EVENT_TYPES = LEGACY_ALERT_TYPES | {"test_tone", "background_noise", "acoustic_incident"}
HEALTH_KEYS = ("frames", "overruns", "read_errors", "clipped_frames", "dropped_events",
               "free_heap_bytes", "min_free_heap_bytes")
TIMESTAMP = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z")
EVENT_CLIP_MS = 975
MAX_INCIDENT_MS = 30_000
PCM_BYTES_PER_MS = 32  # 16 kHz mono PCM16
MAX_EVENT_BYTES = 4 * ((MAX_INCIDENT_MS * PCM_BYTES_PER_MS + 2) // 3) + 131_072
CLIPS_PER_NODE = 100


def uint(value):
    return type(value) is int and 0 <= value <= 2**53 - 1


def bounded(value, maximum):
    return type(value) in (int, float) and 0 <= value <= maximum


def incident_details(payload, duration):
    reason, priority = payload.get("reason"), payload.get("priority")
    cues, supports = payload.get("cues"), payload.get("supports")
    if (not isinstance(reason, str) or not reason.strip() or len(reason) > 100
            or type(priority) is not bool or not isinstance(cues, list) or not 0 < len(cues) <= 600
            or not isinstance(supports, list) or len(supports) > len(cues)):
        raise ValueError("invalid acoustic incident")
    clean_cues = []
    ids = set()
    for cue in cues:
        if not isinstance(cue, dict):
            raise ValueError("invalid incident cue")
        cue_id, start, end = cue.get("id"), cue.get("start"), cue.get("end")
        if (not uint(cue_id) or cue_id in ids or not uint(start) or not uint(end)
                or not start < end <= duration or not bounded(cue.get("score"), 1)
                or not all(isinstance(cue.get(key), str) and 0 < len(cue[key]) <= 100
                           for key in ("kind", "name", "label"))):
            raise ValueError("invalid incident cue")
        ids.add(cue_id)
        clean_cues.append({key: cue[key] for key in ("id", "kind", "name", "label", "score", "start", "end")})
    if not all(uint(cue_id) and cue_id in ids for cue_id in supports) or len(set(supports)) != len(supports):
        raise ValueError("invalid incident rule cues")
    return {"reason": reason, "priority": priority, "cues": clean_cues, "supports": supports}


def decode(topic, data):
    match = TOPIC.fullmatch(topic)
    if not match or not 0 < len(data) <= (MAX_EVENT_BYTES if match[2] == "events" else 4096):
        raise ValueError("invalid topic or payload length")
    node, kind = match.groups()
    payload = json.loads(data.decode("utf-8"))
    if not isinstance(payload, dict):
        raise ValueError("expected an object")
    version = payload.get("firmware_version")
    source = payload.get("source")
    timestamp = payload.get("timestamp")
    runtime = payload.get("runtime")
    fields = {"schema_version": 1, "node_id": node, "firmware_version": version,
              "source": source, "runtime": runtime, "timestamp": timestamp}
    if (type(payload.get("schema_version")) is not int or payload["schema_version"] != 1
            or payload.get("node_id") != node or not isinstance(version, str)
            or not re.fullmatch(r"[a-zA-Z0-9.+-]{1,32}", version)
            or not isinstance(source, str) or source not in SOURCES
            or runtime not in ("esp32", "host") or (runtime == "host" and source == "microphone")
            or "timestamp" not in payload):
        raise ValueError("invalid envelope")
    if timestamp is not None:
        if not isinstance(timestamp, str) or not TIMESTAMP.fullmatch(timestamp):
            raise ValueError("timestamp must be UTC or null")
        datetime.fromisoformat(timestamp.replace("Z", "+00:00"))

    if kind == "heartbeat":
        health = payload.get("health")
        uptime = payload.get("uptime_ms")
        if not uint(uptime) or not isinstance(health, dict) or not all(uint(health.get(k)) for k in HEALTH_KEYS):
            raise ValueError("invalid heartbeat")
        fields.update(uptime_ms=uptime, health={k: health[k] for k in HEALTH_KEYS})
        if "audio_session" in payload:
            session = payload["audio_session"]
            if not uint(session) or session > 0xFFFFFFFF:
                raise ValueError("invalid audio session")
            fields["audio_session"] = session
    else:
        event_id = payload.get("event_id")
        event_type = payload.get("event_type")
        signal = payload.get("signal")
        duration = payload.get("duration_ms")
        confidence = payload.get("confidence")
        model_score = payload.get("model_score")
        has_impact_score = (event_type == "impact_sound" and source == "microphone"
                            and type(model_score) in (int, float)
                            and 0 <= model_score <= 1e6 and math.isfinite(model_score))
        if (not isinstance(event_id, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,80}", event_id)
                or not isinstance(event_type, str) or event_type not in EVENT_TYPES
                or (event_type == "test_tone" and source == "microphone")
                or not uint(duration) or duration == 0 or not isinstance(signal, dict)
                or not bounded(signal.get("rms"), 2) or not bounded(signal.get("peak"), 2)
                or not bounded(signal.get("dominant_frequency_hz"), 8000)
                or not uint(signal.get("clipped_samples"))
                or (event_type != "test_tone" and not (bounded(confidence, 1) or has_impact_score))):
            raise ValueError("invalid event")
        fields.update(event_id=event_id, event_type=event_type, duration_ms=duration, signal={
            k: signal[k] for k in ("rms", "peak", "dominant_frequency_hz", "clipped_samples")
        })
        if event_type != "test_tone" and bounded(confidence, 1):
            fields["confidence"] = confidence
        if has_impact_score:
            fields["model_score"] = model_score
        if "label" in payload:
            label = payload["label"]
            if not isinstance(label, str) or not label.strip() or len(label) > 100:
                raise ValueError("invalid acoustic label")
            fields["label"] = label
        incident = event_type == "acoustic_incident"
        if incident:
            pending = payload.get("recording_pending", False)
            has_pcm = "event_pcm" in payload
            if (source != "microphone" or not EVENT_CLIP_MS <= duration <= MAX_INCIDENT_MS
                    or type(pending) is not bool or pending == has_pcm):
                raise ValueError("invalid incident recording")
            if pending:
                fields["recording_pending"] = True
            fields.update(incident_details(payload, duration))
        if "event_pcm" in payload:
            encoded = payload["event_pcm"]
            if source != "microphone" or (not incident and
                    (duration != EVENT_CLIP_MS or event_type not in LEGACY_ALERT_TYPES)):
                raise ValueError("invalid event audio format")
            pcm_bytes = duration * PCM_BYTES_PER_MS
            if not isinstance(encoded, str) or len(encoded) != 4 * ((pcm_bytes + 2) // 3):
                raise ValueError("invalid event audio format")
            try:
                pcm = b64decode(encoded, validate=True)
            except (Base64Error, ValueError) as error:
                raise ValueError("invalid event audio encoding") from error
            if len(pcm) != pcm_bytes:
                raise ValueError("invalid event audio length")
            fields["event_pcm"] = pcm
    return kind, fields


def connect_database(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path)
    db.execute("PRAGMA foreign_keys=ON")
    db.execute("PRAGMA journal_mode=WAL")
    db.executescript((HERE / "schema.sql").read_text())
    return db


def store(db, kind, payload):
    received_at = time.time_ns() // 1_000_000
    metadata = payload.copy()
    pcm = metadata.pop("event_pcm", None)
    if pcm is not None:
        # Keep waveform detail on longer clips without sending PCM with each dashboard snapshot.
        samples = [abs(sample) for sample, in iter_unpack("<h", pcm)]
        bins = max(48, min(120, payload["duration_ms"] // 125))
        metadata["waveform"] = [max(samples[i * len(samples) // bins:(i + 1) * len(samples) // bins])
                                for i in range(bins)]
    serialized = json.dumps(metadata, separators=(",", ":"), allow_nan=False)
    with db:
        if kind == "heartbeat":
            db.execute(
                "INSERT INTO heartbeats VALUES (?, ?, ?) ON CONFLICT(node_id) DO UPDATE SET "
                "received_at_ms=excluded.received_at_ms, payload=excluded.payload",
                (payload["node_id"], received_at, serialized),
            )
        else:
            key = payload["node_id"], payload["event_id"]
            # Only a completed incident can replace its early alert. Keep the original receipt time.
            saved = db.execute("""INSERT INTO acoustic_events VALUES (?, ?, ?, ?)
                               ON CONFLICT(node_id, event_id) DO UPDATE SET payload=excluded.payload
                               WHERE json_extract(acoustic_events.payload, '$.recording_pending') = 1
                                 AND json_extract(excluded.payload, '$.event_type') = 'acoustic_incident'
                                 AND json_extract(excluded.payload, '$.recording_pending') IS NULL""",
                               (*key, received_at, serialized))
            if saved.rowcount and pcm is not None:
                db.execute("INSERT INTO acoustic_clips VALUES (?, ?, ?)", (*key, pcm))
                db.execute("""DELETE FROM acoustic_clips WHERE node_id = ? AND event_id IN (
                    SELECT e.event_id FROM acoustic_events e JOIN acoustic_clips c USING (node_id, event_id)
                    WHERE e.node_id = ? ORDER BY e.received_at_ms DESC, e.event_id DESC LIMIT -1 OFFSET ?
                )""", (key[0], key[0], CLIPS_PER_NODE))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=1884)
    parser.add_argument("--db", type=Path, default=Path(os.environ.get("CRSNA_TELEMETRY_DB", DEFAULT_DB)))
    parser.add_argument("--tls-ca", help="Enable TLS and verify the broker with this CA")
    parser.add_argument("--client-id", default="crsna-ingest")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")

    def on_connect(client, userdata, flags, reason, properties):
        if reason.is_failure:
            logging.error("Broker rejected connection: %s", reason)
            return
        client.subscribe([("crsna/nodes/+/events", 1), ("crsna/nodes/+/heartbeat", 1)])

    def on_subscribe(client, userdata, mid, reasons, properties):
        if [reason.value for reason in reasons] != [1, 1]:
            raise RuntimeError(f"Broker did not grant QoS 1 subscriptions: {reasons}")
        logging.info("Listening for CRSNa node telemetry on %s:%s", args.host, args.port)

    def on_message(client, userdata, message):
        try:
            if message.retain:
                raise ValueError("retained messages are unsupported")
            kind, payload = decode(message.topic, message.payload)
        except (ValueError, RecursionError) as error:
            logging.warning("Rejected telemetry: %s", error)
        else:
            store(db, kind, payload)
        if message.qos:
            client.ack(message.mid, message.qos)

    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=args.client_id,
                         clean_session=False, manual_ack=True)
    client.on_connect = on_connect
    client.on_subscribe = on_subscribe
    client.on_message = on_message
    if args.tls_ca:
        client.tls_set_context(ssl.create_default_context(cafile=args.tls_ca))
    if username := os.environ.get("CRSNA_MQTT_USER"):
        client.username_pw_set(username, os.environ.get("CRSNA_MQTT_PASSWORD"))
    db = connect_database(args.db)
    try:
        client.connect_async(args.host, args.port)
        client.loop_forever(retry_first_connection=True)
    except KeyboardInterrupt:
        pass
    finally:
        client.disconnect()
        db.close()


if __name__ == "__main__":
    main()
