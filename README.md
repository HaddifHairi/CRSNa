# Civic Reporting and Safety Node (CRSNa)

CRSNa is a course project for **EL5183 IoT Applications and Systems** at **Institut Teknologi Bandung**, led by **Dr Hamonangan Situmorang**.

The project explores how an IoT safety node can send acoustic event telemetry to a staff dashboard. It also gives people a way to report issues manually. The prototype brings together ESP32 firmware, a protocol lab, and a web demo set around ITB’s Ganesha campus.

## Walk through the web demo

1. Open the reporting form (`index.html`) to submit a test report for a node.
2. Open the sound simulator (`simulator/`) to arrange sounds on the campus map. Select **Play and analyze** to see what the browser’s audio classifier detects.
3. Open the staff dashboard (`dashboard/`) on the same site and select **Fleet** to review alerts. Open an alert to inspect its sound timeline.

The static demo stores reports and alerts in the same browser. Sound labels are model estimates and can be wrong.

## Preview this build locally

The bundled assets use the original GitHub Pages path. Clone into a folder with that name, then serve its parent directory with Python.

```bash
git clone https://github.com/HaddifHairi/CRSNa.git EL5183-Civic-Reporting-and-Safety-Node-CRSNa-
python3 -m http.server 8000 --bind 127.0.0.1
```

Open the [local preview](http://127.0.0.1:8000/EL5183-Civic-Reporting-and-Safety-Node-CRSNa-/?node=CRSNA-001).

## How the IoT prototype fits together

The ESP32 prototype sends node heartbeats and acoustic event metadata over MQTT. The local backend ingests that telemetry for the dashboard. A separate protocol lab sends the same synthetic events over MQTT, CoAP, and HTTP to compare how each transport handles delivery and message protection. The static web demo runs the sound simulation and classification in the browser.
