"""Verify node diagnostics and the MQTT-to-dashboard integration."""

import argparse
from base64 import b64encode
from contextlib import ExitStack
from datetime import datetime, timezone
from io import BytesIO
import json
import os
from pathlib import Path
import socket
import sqlite3
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from uuid import uuid4
import wave

from paho.mqtt import client as mqtt

from threading import Event

EMBEDDED = Path(__file__).resolve().parents[1]
ROOT = EMBEDDED.parent
SKETCH = EMBEDDED / "firmware" / "crsna_node"
NODE = "CRSNA-001"


def run_dsp(directory):
    executable = directory / "dsp-test"
    subprocess.run([
        os.environ.get("CXX", "c++"), "-std=c++17", "-O2", "-Wall", "-Wextra", "-Werror",
        "-DCRSNA_IGNORE_LOCAL_CONFIG", "-I", str(SKETCH), str(EMBEDDED / "tests/dsp_test.cpp"),
        str(SKETCH / "dsp.cpp"), str(SKETCH / "telemetry.cpp"), "-o", str(executable),
    ], check=True)
    heartbeat = json.loads(subprocess.check_output([executable], text=True))
    timestamp = datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
    heartbeat["timestamp"] = timestamp
    event = {
        key: heartbeat[key] for key in ("schema_version", "node_id", "firmware_version", "source", "runtime", "timestamp")
    }
    event.update(event_id=uuid4().hex, event_type="impact_sound", duration_ms=512, confidence=0.8,
                 signal={"rms": 0.35, "peak": 0.5, "dominant_frequency_hz": 1250, "clipped_samples": 0})
    print("Passed INMP441 DSP and heartbeat formatter checks")
    return heartbeat, event


def publish(port, messages):
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
    ready = Event()
    client.on_connect = lambda client, userdata, flags, reason, properties: ready.set() if not reason.is_failure else None
    client.connect("127.0.0.1", port)
    client.loop_start()
    try:
        if not ready.wait(5):
            raise TimeoutError("No MQTT CONNACK")
        for topic, payload in messages:
            result = client.publish(topic, payload, qos=1)
            result.wait_for_publish(5)
            if not result.is_published():
                raise TimeoutError(f"No MQTT PUBACK for {topic}")
    finally:
        client.disconnect()
        client.loop_stop()


def publish_fixtures(port, heartbeat, event, check_validation=False):
    base = f"crsna/nodes/{NODE}/"
    messages = [(base + "heartbeat", json.dumps(heartbeat)),
                (base + "events", json.dumps(event))]
    if check_validation:
        messages += [
            messages[1],
            (base + "events", json.dumps({**event, "event_id": "invalid", "node_id": "CRSNA-002"})),
        ]
    publish(port, messages)


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def wait_for(action, label):
    deadline = time.monotonic() + 15
    last_error = None
    while time.monotonic() < deadline:
        try:
            if result := action():
                return result
        except (OSError, sqlite3.OperationalError) as error:
            last_error = error
        time.sleep(0.1)
    raise TimeoutError(f"Timed out waiting for {label}") from last_error


def stop(process):
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=3)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


def run_integration(directory, heartbeat, event):
    telemetry_db = directory / "telemetry.sqlite"
    mqtt_port, http_port = free_port(), free_port()
    while mqtt_port == http_port:
        http_port = free_port()
    broker_config = directory / "mosquitto.conf"
    broker_config.write_text(f"listener {mqtt_port} 127.0.0.1\nallow_anonymous true\npersistence false\n")
    web = ROOT / "crsna-reporting"
    env = os.environ | {"CRSNA_TELEMETRY_DB": str(telemetry_db),
                        "CRSNA_REPORTS_DB": str(directory / "reports.sqlite")}
    processes = {}

    def start(stack, name, command, cwd=ROOT):
        log_path = directory / f"{name}.log"
        log = stack.enter_context(log_path.open("w"))
        process = subprocess.Popen(command, cwd=cwd, env=env, stdout=log, stderr=subprocess.STDOUT)
        stack.callback(stop, process)
        processes[name] = (process, log_path)
        return log_path

    def request(path, body=None):
        payload = None if body is None else json.dumps(body).encode()
        req = Request(f"http://127.0.0.1:{http_port}{path}", data=payload,
                      headers={"Content-Type": "application/json"})
        with urlopen(req, timeout=2) as response:
            return json.load(response)

    try:
        with ExitStack() as stack:
            start(stack, "broker", ["mosquitto", "-c", str(broker_config)])
            ingest = start(stack, "ingest", [sys.executable, str(ROOT / "backend/ingest.py"),
                                             "--port", str(mqtt_port), "--db", str(telemetry_db)])
            start(stack, "dashboard", ["node", "node_modules/vite/bin/vite.js", "--host", "127.0.0.1",
                                       "--port", str(http_port), "--strictPort"], cwd=web)
            wait_for(lambda: "Listening for CRSNa" in ingest.read_text(), "MQTT subscription")
            publish_fixtures(mqtt_port, heartbeat, event, check_validation=True)
            wait_for(lambda: "Rejected telemetry" in ingest.read_text(), "invalid-payload rejection")

            def received_event():
                node = request("/api/staff/telemetry")[NODE]
                return node if node["events"] else None

            node = wait_for(received_event, "dashboard telemetry")
            assert node["status"] == "Online"
            assert node["microphoneOn"] and node["lastSeen"] and "heartbeat" not in node
            assert len(node["events"]) == 1 and node["events"][0]["event_id"] == event["event_id"]
            assert node["events"][0]["priority"] and "signal" not in node["events"][0]
            assert request("/api/staff/telemetry")["CRSNA-002"]["status"] == "Never seen"

            report = {"id": str(uuid4()), "node": NODE, "category": "Safety",
                      "location": "Integration test", "description": "Telemetry integration test"}
            assert request("/api/reports/", report)["reference"] == report["id"]
            staff_report = request("/api/staff/reports/" + report["id"])
            assert staff_report["node"] == node["events"][0]["node_id"]

            with urlopen(f"http://127.0.0.1:{http_port}/api/staff/telemetry/stream", timeout=2) as stream:
                assert stream.headers.get_content_type() == "text/event-stream"

                def stream_until(predicate):
                    deadline = time.monotonic() + 2
                    while time.monotonic() < deadline:
                        line = stream.readline()
                        if not line:
                            break
                        if line.startswith(b"data: "):
                            node = json.loads(line.removeprefix(b"data: "))[NODE]
                            if predicate(node):
                                return node
                    raise TimeoutError("Expected telemetry update did not arrive on the stream")

                initial = stream_until(lambda _: True)
                assert initial["status"] == "Online" and initial["events"][0]["event_id"] == event["event_id"]
                # Move expiry into the near future and verify the stream goes offline
                # without another write to the database.
                with sqlite3.connect(telemetry_db) as db:
                    db.execute("UPDATE heartbeats SET received_at_ms = ?", (time.time_ns() // 1_000_000 - 89_300,))
                stream_until(lambda n: n["status"] == "Offline")
                assert request("/api/staff/telemetry")[NODE]["status"] == "Offline"
                assert received_event()["events"][0]["event_id"] == event["event_id"]

                publish(mqtt_port, [(f"crsna/nodes/{NODE}/heartbeat", json.dumps(heartbeat))])
                stream_until(lambda n: n["status"] == "Online")

                # Represent a microphone event in this isolated broker and database.
                impact = {**event, "event_id": uuid4().hex, "event_type": "impact_sound",
                          "runtime": "esp32", "source": "microphone", "model_score": 0.42,
                          "duration_ms": 512}
                del impact["confidence"]
                started = time.monotonic()
                publish(mqtt_port, [(f"crsna/nodes/{NODE}/events", json.dumps(impact))])
                node = stream_until(lambda n: any(e["event_id"] == impact["event_id"] for e in n["events"]))
                elapsed_ms = (time.monotonic() - started) * 1000
                stored = next(e for e in node["events"] if e["event_id"] == impact["event_id"])
                assert not stored["priority"] and stored["duration_ms"] == 512
                assert not any(key in stored for key in ("confidence", "model_score", "signal", "runtime"))

                pcm = b"\x00\x00\x00\x20\x00\x00\x00\xe0" * 3900
                recorded = {**impact, "event_id": uuid4().hex, "duration_ms": 975, "confidence": 0.7,
                            "event_pcm": b64encode(pcm).decode("ascii")}
                publish(mqtt_port, [(f"crsna/nodes/{NODE}/events", json.dumps(recorded))])
                stream_until(lambda n: n["events"][0]["event_id"] == recorded["event_id"])
                alert = request(f"/api/staff/telemetry/alerts?node={NODE}")[0]
                assert alert["hasAudio"] and alert["waveform"] == [8192] * 48 and "event_pcm" not in alert

                audio_path = f"http://127.0.0.1:{http_port}/api/staff/telemetry/audio/{NODE}/"
                audio_url = audio_path + recorded["event_id"]
                with urlopen(audio_url, timeout=2) as response:
                    assert response.headers.get_content_type() == "audio/wav"
                    assert response.headers["Cache-Control"] == "private, no-store"
                    wav = response.read()
                with wave.open(BytesIO(wav)) as clip:
                    assert (clip.getnchannels(), clip.getsampwidth(), clip.getframerate()) == (1, 2, 16000)
                    assert clip.getnframes() == 15600 and clip.readframes(15600) == pcm
                with urlopen(Request(audio_url, headers={"Range": "bytes=0-1"}), timeout=2) as response:
                    assert response.status == 206 and response.headers["Content-Range"] == f"bytes 0-1/{len(wav)}"
                    assert response.read() == wav[:2]
                for req, status in (
                    (Request(audio_path + impact["event_id"]), 404),
                    (Request(audio_url, headers={"Origin": "https://outside.example"}), 403),
                ):
                    try:
                        with urlopen(req, timeout=2):
                            raise AssertionError(f"Expected status {status} for clip request")
                    except HTTPError as error:
                        assert error.code == status
                        error.close()

                incident_pcm = pcm * 3
                incident = {**recorded, "event_id": uuid4().hex, "event_type": "acoustic_incident",
                            "reason": "Possible vehicle collision", "priority": True, "duration_ms": 2925,
                            "cues": [
                                {"id": 1, "kind": "impact", "name": "Impact-like sound", "label": "Bang",
                                 "start": 0, "end": 975, "score": 0.6},
                                {"id": 2, "kind": "scream", "name": "Scream", "label": "Screaming",
                                 "start": 975, "end": 1950, "score": 0.7},
                                {"id": 3, "kind": "blast", "name": "Blast-like sound", "label": "Explosion",
                                 "start": 1950, "end": 2925, "score": 0.6},
                            ], "supports": [1, 2, 3], "event_pcm": b64encode(incident_pcm).decode("ascii")}
                malformed = {**incident, "event_id": "bad-incidence", "supports": [4]}
                topic = f"crsna/nodes/{NODE}/events"
                provisional = {**incident, "recording_pending": True, "reason": "Possible crash or abrupt impact",
                               "duration_ms": 975, "cues": incident["cues"][:1], "supports": []}
                del provisional["event_pcm"]
                publish(mqtt_port, [(topic, json.dumps(provisional))])
                initial_alert = stream_until(lambda n: n["events"][0]["event_id"] == incident["event_id"])["events"][0]
                assert initial_alert["recording_pending"] and not initial_alert["hasAudio"]
                assert initial_alert["reason"] == provisional["reason"]
                publish(mqtt_port, [(topic, json.dumps(item)) for item in (malformed, incident, incident)])
                stream_until(lambda n: n["events"][0]["event_id"] == incident["event_id"] and n["events"][0]["hasAudio"])
                publish(mqtt_port, [(topic, json.dumps(provisional))])
                history = request(f"/api/staff/telemetry/alerts?node={NODE}")
                assert [row["event_id"] for row in history].count(incident["event_id"]) == 1
                assert all(row["event_id"] != malformed["event_id"] for row in history)
                assert history[0]["reason"] == incident["reason"] and history[0]["priority"]
                assert history[0]["hasAudio"]
                assert history[0]["cues"] == [{key: value for key, value in cue.items() if key != "score"}
                                              for cue in incident["cues"]]
                assert history[0]["supports"] == incident["supports"] and "event_pcm" not in history[0]
                assert "recording_pending" not in history[0] and history[0]["receivedAt"] == initial_alert["receivedAt"]
                with urlopen(audio_path + incident["event_id"], timeout=2) as response:
                    with wave.open(BytesIO(response.read())) as clip:
                        assert clip.getnframes() == 46800 and clip.readframes(46800) == incident_pcm

            print(f"Passed MQTT ingestion, deduplication, report linkage, and live telemetry stream "
                  f"(MQTT publish to stream: {elapsed_ms:.0f} ms)")
            print("Passed event clip storage, waveform, WAV playback, range requests, and local access checks")
    except (OSError, AssertionError, KeyError, URLError):
        for name, (_, log) in processes.items():
            print(f"{name} log:\n{log.read_text()}", file=sys.stderr)
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--dsp-only", action="store_true", help="Run only host DSP tests")
    mode.add_argument("--publish", action="store_true", help="Publish host DSP fixtures to a running bench broker")
    parser.add_argument("--port", type=int, default=1884, help="Loopback broker port for --publish")
    args = parser.parse_args()
    with TemporaryDirectory(prefix="crsna-verify-") as temp:
        directory = Path(temp)
        heartbeat, event = run_dsp(directory)
        if args.publish:
            publish_fixtures(args.port, heartbeat, event)
            print(f"Published heartbeat and event {event['event_id']} for {NODE}")
        elif not args.dsp_only:
            run_integration(directory, heartbeat, event)


if __name__ == "__main__":
    main()
