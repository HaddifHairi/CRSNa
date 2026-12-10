# ESP32 microphone node

## Wiring

With USB disconnected, wire the INMP441 to a classic ESP32 Dev Module.

![Two breadboard layouts for the INMP441 and ESP32](docs/inmp441-wiring.png)

Use the illustration for component placement and the table below for electrical connections. Some illustrated wire paths and breadboard coordinates conflict with the pin mapping. Check the labels printed on your boards before connecting power.

| INMP441 | ESP32 |
| --- | --- |
| SCK | GPIO26 |
| WS | GPIO25 |
| SD | GPIO34 |
| VDD | 3V3 |
| GND and L/R | GND |

Wire a latching switch between **GPIO27** and **GND**. Close it to start capture. Open it to stop capture.

Grounding L/R selects the left slot. If the breakout lacks an SD pull-down, the [INMP441 datasheet](https://invensense.tdk.com/wp-content/uploads/2015/02/INMP441.pdf#page=11) specifies 100 kΩ from SD to GND.

## Run over USB

Open [crsna_node.ino](firmware/crsna_node/crsna_node.ino) in Arduino IDE. Select **ESP32 Dev Module**, **Minimal SPIFFS**, and the board's USB port, then upload. `CRSNA_USB_STREAM` defaults to `1`. Start with GPIO27 open and close Serial Monitor and Serial Plotter so the bridge can open the USB port. The USB cable powers the ESP32 and carries audio and heartbeats.

From the repository root, install the Python dependencies. Set up the [YAMNet model](#start-yamnet-on-the-mac) if it is missing.

```sh
python3 -m venv .venv
.venv/bin/pip install -r requirements-yamnet.txt
```

Open five tabs in Terminal and change to the repository root in each tab. Run one command per tab. If the web server is already running, leave it open and use four new tabs. Replace `YOUR_ESP32_PORT` with the full port path shown in Arduino IDE.

- `mosquitto -c backend/mosquitto.local.conf`
- `.venv/bin/python backend/ingest.py`
- `.venv/bin/python backend/yamnet.py --node CRSNA-001`
- `.venv/bin/python backend/usb_bridge.py --port YOUR_ESP32_PORT`
- `npm --prefix crsna-reporting run serve:self-hosted` after [installing and building the dashboard](../crsna-reporting/README.md#run-your-own-installation)

Open **Fleet → CRSNA-001** at `http://127.0.0.1:5173/dashboard/`. Look for **Microphone off** and a heartbeat every five seconds. Connect GPIO27 to ground to start capture. The USB bridge should report about 312 audio packets every five seconds. Leave the mic on for at least four seconds before playing a clear crash or scream clip. **Fleet → Alerts** shows the event as soon as a rule fires. Leave the mic on for about three seconds after the last sound to capture what follows, then play the recording in Fleet. Open GPIO27 again to stop capture. The loopback stack keeps the most recent 100 event recordings per node in SQLite.

## Verification

Run `.venv/bin/python crsna-embedded/tools/verify.py` to check DSP and exercise the local broker, ingester, and dashboard API using test messages and temporary databases. Use `--dsp-only` to run the host diagnostics checks alone. Run `crsna-embedded/tools/verify_firmware.sh` to compile both USB and Wi-Fi modes.

## Run wirelessly with a physical listening switch

Connect a latching two-terminal switch between **GPIO27 and GND**. An open switch, including a disconnected switch wire, defaults to **Off**. Close the switch to start sampling. Open it to stop the I²S clocks and clear pending audio. The ESP32 still sends health heartbeats so Fleet can show **Microphone off**. For a bench check, a removable jumper from GPIO27 to GND acts as the switch.

To use Wi-Fi, copy [local_config.example.h](firmware/crsna_node/local_config.example.h) to `local_config.h`, set `CRSNA_USB_STREAM` to `0`, fill in the Wi-Fi and MQTT settings, and re-upload. The ESP32 publishes directly to MQTT in this mode. Open Serial Monitor at 115200 to read microphone and Wi-Fi diagnostics.

After flashing by USB, move the ESP32 to an enclosure with a charged USB power bank. No USB data connection to the Mac is needed in service. The ESP32 and the always-on Mac must both reach the MQTT broker. For a first test, use the same private Wi‑Fi network and a broker listening on the Mac’s LAN address. For a remote installation, use a reachable, authenticated TLS broker with access to each node’s own topics. Set the broker host, credentials and CA on both the ESP32 and the Mac services.

For an isolated bench network, start this temporary broker in place of the loopback-only command above. Set `mac_ip` to the Mac’s Wi‑Fi address and set the ESP32’s broker URI to `mqtt://<Mac-LAN-IP>:1884`.

```sh
mac_ip="$(ipconfig getifaddr en0)"
test -n "$mac_ip" &&
  bench_config="$(mktemp)" &&
  printf 'listener 1884 127.0.0.1\nlistener 1884 %s\nallow_anonymous true\npersistence false\n' "$mac_ip" > "$bench_config" &&
  mosquitto -c "$bench_config"
```

## Start YAMNet on the Mac

Install the classifier dependencies in the project environment and download the pinned model once.

```sh
.venv/bin/pip install -r requirements-yamnet.txt
mkdir -p backend/.data
curl --fail --location \
  https://storage.googleapis.com/mediapipe-models/audio_classifier/yamnet/float32/1/yamnet.tflite \
  --output backend/.data/yamnet.tflite
```

Start the broker, ingester and reporting app as above, then run:

```sh
.venv/bin/python backend/yamnet.py --node CRSNA-001
```

The service accepts `--host`, `--port` and `--tls-ca`. It reads the optional `CRSNA_MQTT_USER` and `CRSNA_MQTT_PASSWORD` environment variables. Run one instance per node with Node.js 24 or newer on the Mac. YAMNet scores 975 ms windows every 480 ms and passes the top 28 labels to the event rules. For example, vehicle activity followed by a skid and impact can trigger **Possible vehicle collision**. A strong scream or impact can also trigger a standalone event. Use `--show-scores` to print the top predictions.

The service publishes the alert as soon as a rule fires, then updates it with the final rule, cue scores and continuous recording. It includes up to four seconds before the first cue and normally closes about three seconds after the last cue. Keep the classifier process running when you close the dashboard.

For the wireless bench test, power the ESP32 from the battery, switch on, and look for **Microphone on** in Fleet. Play a short prerecorded crash or scream near the mic and look for the matching event. Switch off and confirm the status changes and further playback creates no new detection.

For connection troubleshooting, boot with the listening switch open. Serial reports the assigned Wi-Fi IP, RSSI and channel, plus the MQTT connection result and audio delivery counters. Fleet should see heartbeats with the switch open. Compare those results with a second run with the switch closed.
