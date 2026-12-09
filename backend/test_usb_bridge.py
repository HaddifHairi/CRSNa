"""Check serial framing recovery and USB switch metadata forwarding."""

from binascii import crc_hqx
import json
from types import SimpleNamespace
import unittest

from paho.mqtt import client as mqtt

from usb_bridge import AUDIO, HEARTBEAT, CHECKSUM, HEADER, MAGIC, PACKET, Bridge, SerialFrames


def serial_frame(kind, payload):
    data = HEADER.pack(MAGIC, kind, len(payload)) + payload
    return data + CHECKSUM.pack(crc_hqx(data[len(MAGIC):], 0xFFFF))


class UsbBridgeTests(unittest.TestCase):
    def test_parser_handles_chunks_noise_and_corruption(self):
        samples = PACKET.pack(42, 0, bytes(PACKET.size - 8))
        good = serial_frame(AUDIO, samples)
        bad = bytearray(good)
        bad[-3] ^= 0x01
        stream = b"Boot log\r\n" + bad + good + serial_frame(HEARTBEAT, b"{}")
        parser = SerialFrames()
        decoded = [frame for i in range(0, len(stream), 17) for frame in parser.feed(stream[i:i + 17])]
        self.assertEqual(decoded, [(AUDIO, samples), (HEARTBEAT, b"{}")])

    def test_audio_requires_current_mic_on_heartbeat(self):
        messages = []

        def publish(topic, payload, qos):
            messages.append(topic.rsplit("/", 1)[1])
            return SimpleNamespace(rc=mqtt.MQTT_ERR_SUCCESS)

        client = SimpleNamespace(is_connected=lambda: True, want_write=lambda: False, publish=publish)
        bridge = Bridge(client, "CRSNA-001")
        heartbeat = {
            "node_id": "CRSNA-001", "schema_version": 1, "firmware_version": "0.3.0",
            "runtime": "esp32", "source": "microphone", "timestamp": None, "uptime_ms": 1000,
            "health": dict.fromkeys(("frames", "overruns", "read_errors", "clipped_frames", "dropped_events",
                                     "free_heap_bytes", "min_free_heap_bytes"), 0),
        }

        def set_session(session):
            bridge.forward(HEARTBEAT, json.dumps(dict(heartbeat, audio_session=session)).encode())

        samples = PACKET.pack(42, 0, bytes(PACKET.size - 8))
        bridge.forward(AUDIO, samples)
        set_session(42)
        bridge.forward(AUDIO, samples)
        bridge.connection += 1
        bridge.forward(AUDIO, samples)
        set_session(0)
        bridge.forward(AUDIO, samples)
        self.assertEqual(messages, ["heartbeat", "audio", "heartbeat"])
