# CRSNa INMP441 node

CRSNa pairs an ESP32 and INMP441 with a staff dashboard and a phone reporting form. Run the software on your own computer. In the wired setup, USB powers the ESP32 and carries audio and node status. The listening switch controls capture. The NFC sticker opens the form with the same node ID used by the dashboard.

1. Install Node.js 24 or newer, Python 3, Mosquitto, and Arduino IDE with the ESP32 board package.
2. [Wire the microphone, flash the ESP32, and run the USB services](crsna-embedded/README.md#run-over-usb).
3. [Start the self-hosted reporting app](crsna-reporting/README.md#run-your-own-installation) and open **Fleet → CRSNA-001**.

Fleet shows each event with a sound timeline and a replayable recording. The computer keeps classifying while the dashboard is closed. Reports and event recordings stay in separate databases on the host.

The dashboard works locally without an account. Use [optional Google sign-in](crsna-reporting/README.md#optional-staff-sign-in) to let staff use Fleet over HTTPS. Each installation uses its own Firebase project and staff allowlist. The [GitHub Pages demo](https://haddifhairi.github.io/CRSNa/) is available for trying the reporting workflow.
