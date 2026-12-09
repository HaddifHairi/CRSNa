# CRSNa reporting

| Route | Use |
| --- | --- |
| `/?node=CRSNA-001` | NFC reporting form |
| `/dashboard/` | Staff reports and node fleet |

## Run your own installation

Use Node.js 24 or newer. From the repository root, run:

```sh
npm --prefix crsna-reporting ci
npm --prefix crsna-reporting run build:self-hosted
npm --prefix crsna-reporting run serve:self-hosted
```

Open [Fleet](http://127.0.0.1:5173/dashboard/?view=fleet) on the host. Follow the [embedded guide](../crsna-embedded/README.md#run-over-usb) for the ESP32, broker, and YAMNet services. If another app occupies port 5173, set `CRSNA_PORT` in `crsna-reporting/.env`. The same Node server serves the report form and live Fleet. For development, `npm --prefix crsna-reporting run dev` also serves the loopback dashboard.

Customize the installation locations and node IDs in [nodes.mjs](nodes.mjs). Match a node ID to `CRSNA_NODE_ID` in the firmware and rebuild the web app after changing the list. Reports and triage activity are stored in `crsna-reporting/.data/reports.sqlite`. The [MQTT ingester](../backend/ingest.py) owns the separate `backend/.data/telemetry.sqlite` database.

Select an event in **Overview → Priority alerts** or **Fleet → Alerts** to see the waveform, sound labels, timings, and the cues that matched the rule. Alerts appear as soon as a rule fires. Replay becomes available on the same alert when recording finishes, with up to four seconds of audio before the first cue and about three seconds after the last cue while the mic stays on. **View all** in Fleet shows the latest 100 alerts. Clip playback is available on the Mac running the local stack, which retains up to 100 recordings per node.

## Submit a report from a phone on the same Wi-Fi

Connect the phone and Mac to the same Wi-Fi network. Build the self-hosted app first. If the reporting server is already running, stop it with Ctrl+C. On a Mac with Wi-Fi on `en0`, run:

```sh
CRSNA_PORT=5174 CRSNA_INTAKE_HOST="$(ipconfig getifaddr en0)" npm --prefix crsna-reporting run serve:self-hosted
```

Open the **Phone reporting form** URL printed in Terminal on the phone. If no phone URL appears, make sure the command finds your Mac’s Wi-Fi address and that your checkout supports `CRSNA_INTAKE_HOST`. Open [Reports on the host](http://127.0.0.1:5174/dashboard/) to see the submission. The Wi-Fi address serves the report form and accepts submissions. The staff dashboard and recordings are available through the loopback address.

## Optional staff sign-in

1. Create a Firebase project, register a web app, enable the Google sign-in provider, and add the dashboard hostname under **Authentication → Settings → Authorized domains**. Copy the web app configuration. [Firebase setup](https://firebase.google.com/docs/auth/web/google-signin)
2. Copy [`.env.example`](.env.example) to `crsna-reporting/.env`. Set `CRSNA_STAFF_ORIGIN` to your HTTPS origin with no trailing slash, put authorized Google email addresses in `CRSNA_STAFF_EMAILS`, and put the Firebase web configuration in `CRSNA_FIREBASE_WEB_CONFIG` as one line of JSON.
3. Configure your HTTPS reverse proxy to serve that origin and forward to `http://127.0.0.1:5173` on the host. Keep the CRSNa server and MQTT listener on loopback for the USB setup. An HTTPS proxy such as Caddy can serve the origin with a configuration like:

   ```caddyfile
   fleet.example.org {
       reverse_proxy 127.0.0.1:5173
   }
   ```

4. Start the self-hosted server and open `/dashboard/` on the HTTPS origin. Staff sign in with their existing Google account. The HTTPS report form remains public. To point an NFC tag at this installation, write its HTTPS report URL ending in `/?node=CRSNA-001` and test it on a phone. Set `VITE_CRSNA_CONTACT_EMAIL` before building if the report confirmation should list a contact address.

Firebase supplies identity for the dashboard. The host verifies staff access before returning reports, node status, alerts, or audio. Each host stores its own data locally.

## Build the public demo

`npm run build:pages` produces a static reporting preview that stores reports in the same browser. Hardware telemetry is available through the local dashboard and ingester.

Run `npm test` for reporting, staff access, and telemetry API regression checks.
