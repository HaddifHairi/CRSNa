"""Forward CRSNa USB heartbeats and PCM to the local MQTT broker."""

import argparse
from binascii import crc_hqx
import logging
from struct import Struct
import time

from paho.mqtt import client as mqtt
from serial import Serial, SerialException

from ingest import decode
from yamnet import PACKET, SESSION_TIMEOUT

MAGIC = b"\x93CRS"
HEADER = Struct("<4sBH")
CHECKSUM = Struct("<H")
HEARTBEAT = 1
AUDIO = 2


class SerialFrames:
    def __init__(self):
        self.buffer = bytearray()

    def feed(self, data):
        self.buffer.extend(data)
        while True:
            offset = self.buffer.find(MAGIC)
            if offset < 0:
                del self.buffer[:-(len(MAGIC) - 1)]
                return
            del self.buffer[:offset]
            if len(self.buffer) < HEADER.size:
                return
            _, kind, length = HEADER.unpack_from(self.buffer)
            if not (kind == HEARTBEAT and 0 < length <= 511 or kind == AUDIO and length == PACKET.size):
                del self.buffer[0]
                continue
            payload_end = HEADER.size + length
            frame_end = payload_end + CHECKSUM.size
            if len(self.buffer) < frame_end:
                return
            expected, = CHECKSUM.unpack_from(self.buffer, payload_end)
            actual = crc_hqx(self.buffer[len(MAGIC):payload_end], 0xFFFF)
            if actual != expected:
                del self.buffer[0]
                continue
            payload = bytes(self.buffer[HEADER.size:payload_end])
            del self.buffer[:frame_end]
            yield kind, payload


class Bridge:
    def __init__(self, client, node):
        self.client = client
        self.heartbeat_topic = f"crsna/nodes/{node}/heartbeat"
        self.audio_topic = f"crsna/nodes/{node}/audio"
        self.connection = 0
        self.announced_connection = -1
        self.session = 0
        self.heartbeat_at = 0
        self.forwarded = 0

    def on_connect(self, client, userdata, flags, reason, properties):
        if reason.is_failure:
            logging.error("MQTT connection failed: %s", reason)
        else:
            self.connection += 1
            logging.info("Connected to local MQTT")

    def forward(self, kind, payload):
        if not self.client.is_connected():
            return
        connection = self.connection
        if kind == HEARTBEAT:
            try:
                _, heartbeat = decode(self.heartbeat_topic, payload)
                session = heartbeat["audio_session"]
            except (KeyError, ValueError, RecursionError):
                logging.warning("Rejected USB heartbeat")
                return
            if self.client.publish(self.heartbeat_topic, payload, qos=0).rc == mqtt.MQTT_ERR_SUCCESS:
                if self.session != session or self.announced_connection != connection:
                    logging.info("Microphone %s", "on" if session else "off")
                self.session = session
                self.heartbeat_at = time.monotonic()
                self.announced_connection = connection
        elif (self.session and self.announced_connection == connection
              and time.monotonic() - self.heartbeat_at <= SESSION_TIMEOUT
              and not self.client.want_write()):
            session, _, _ = PACKET.unpack(payload)
            if session == self.session and self.client.publish(self.audio_topic, payload, qos=0).rc == mqtt.MQTT_ERR_SUCCESS:
                self.forwarded += 1


def run(args):
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=f"crsna-usb-{args.node}")
    bridge = Bridge(client, args.node)
    client.on_connect = bridge.on_connect
    client.connect_async("127.0.0.1", args.mqtt_port)
    client.loop_start()
    try:
        while True:
            try:
                with Serial(args.port, 460800, timeout=0.1, exclusive=True) as device:
                    logging.info("Reading %s at 460800 baud", args.port)
                    parser = SerialFrames()
                    bridge.announced_connection = -1
                    previous_count = bridge.forwarded
                    report_at = time.monotonic() + 5
                    while True:
                        data = device.read(min(device.in_waiting or 1, 4096))
                        for kind, payload in parser.feed(data):
                            bridge.forward(kind, payload)
                        if time.monotonic() >= report_at:
                            count = bridge.forwarded - previous_count
                            if count:
                                logging.info("Forwarded %d audio packets in the last 5 seconds", count)
                            previous_count = bridge.forwarded
                            report_at = time.monotonic() + 5
            except (SerialException, OSError) as error:
                logging.warning("USB connection unavailable: %s", error)
                time.sleep(2)
    except KeyboardInterrupt:
        pass
    finally:
        client.disconnect()
        client.loop_stop()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", required=True, help="macOS USB serial path, for example /dev/cu.usbserial-120")
    parser.add_argument("--mqtt-port", type=int, default=1884, help="MQTT port on 127.0.0.1")
    parser.add_argument("--node", default="CRSNA-001")
    logging.basicConfig(level=logging.INFO)
    run(parser.parse_args())
