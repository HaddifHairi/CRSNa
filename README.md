# Civic Reporting and Safety Node (CRSNa)

CRSNa is a course project for **EL5183 IoT Applications and Systems** at **Institut Teknologi Bandung**, led by **Dr Hamonangan Situmorang**.

The project explores how an IoT safety node can send acoustic event telemetry to a staff dashboard. It also gives people a way to report issues manually. The prototype pairs ESP32 firmware with a reporting form and staff dashboard set around ITB’s Ganesha campus.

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

## Run CRSNa with an ESP32

Use the [self-hosted installation guide](https://github.com/HaddifHairi/CRSNa/tree/self-hosted) to run CRSNa on a Mac, accept reports from a phone on the same Wi-Fi network, and review live audio alerts.
