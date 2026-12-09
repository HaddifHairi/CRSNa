# Civic Reporting and Safety Node (CRSNa)

CRSNa is a course project for **EL5183 IoT Applications and Systems** at **Institut Teknologi Bandung**, led by **Dr Hamonangan Situmorang**.

The project explores how an IoT safety node can send acoustic event telemetry to a staff dashboard. It also gives people a way to report issues manually. The prototype brings together ESP32 firmware, a protocol lab, and a web demo set around ITB’s Ganesha campus.

## Try the reporting demo

1. Open the [reporting form](https://haddifhairi.github.io/CRSNa/?node=CRSNA-001) and submit a test report.
2. In the same browser, open the [staff dashboard](https://haddifhairi.github.io/CRSNa/dashboard/) to review and triage the report.

This demo stores reports in the browser used to submit them.

## Preview this build locally

Clone into a folder named `CRSNa` and serve its parent directory.

```bash
git clone https://github.com/HaddifHairi/CRSNa.git
python3 -m http.server 8000 --bind 127.0.0.1
```

Open the [local preview](http://127.0.0.1:8000/CRSNa/?node=CRSNA-001).

## How the IoT prototype fits together

The ESP32 prototype sends node heartbeats and acoustic event metadata over MQTT. The local backend ingests that telemetry for the dashboard. A separate protocol lab sends the same synthetic events over MQTT, CoAP, and HTTP to compare how each transport handles delivery and message protection.
