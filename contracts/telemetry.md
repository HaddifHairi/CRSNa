# Node telemetry v1

MQTT topics are `crsna/nodes/<node_id>/events` and `crsna/nodes/<node_id>/heartbeat`. Publish events at QoS 1 and current firmware heartbeats at QoS 0, with retain disabled for both. Node IDs use the same format and installation IDs as the reporting site's QR and NFC URLs. The dashboard lists the installations in `crsna-reporting/nodes.mjs`.

Both messages carry `schema_version: 1`, `node_id`, `firmware_version`, `source`, `runtime` and `timestamp`. The node in the message must match the topic. This firmware uses `microphone`. The ingester still accepts historical `synthetic` and `prerecorded` telemetry. The runtime is `esp32` for device measurements or `host` for software verification. Timestamps are UTC ISO 8601, or null when the device clock is unavailable. The backend records its own receipt time.

A heartbeat adds `uptime_ms` and a `health` object with integer counters `frames`, `overruns`, `read_errors`, `clipped_frames`, `dropped_events`, `free_heap_bytes` and `min_free_heap_bytes`. Firmware sends current state on connection, on switch changes, and every five seconds. The fleet shows **Never seen** before the first heartbeat and **Offline** once 90 seconds elapse since receipt. Heartbeat status reflects connectivity. Check audio counters for acquisition health.

An event adds `event_id`, `event_type`, `duration_ms` and a `signal` object with `rms`, `peak`, `dominant_frequency_hz` and `clipped_samples`. RMS and peak use the normalized, DC-removed signal. Frequency is in hertz. The backend deduplicates by node and event ID. The ingester accepts historical `test_tone` events without a confidence score and supports `distress_like_sound`, `impact_sound`, `traffic_sound` and `background_noise` with a confidence in [0, 1].

Resident reports and telemetry are stored independently and linked in the staff dashboard by node ID.

For compatibility with stored reports, the ingester accepts `impact_sound` with `model_score` in place of confidence. This is the nonnegative raw model output for a triggered 512 ms window. The signal fields describe its loudest frame.

## Live audio

An ESP32 heartbeat may include `audio_session`. Zero means the physical switch has stopped capture. A nonzero 32-bit session ID identifies the current capture run. The ESP32 sends a new heartbeat when the switch changes state.

While enabled, the ESP32 publishes to `crsna/nodes/<node_id>/audio` at QoS 0 with retain disabled. Each 520-byte message contains a little-endian unsigned 32-bit session ID, an unsigned 32-bit frame sequence, and 256 signed little-endian 16-bit samples at 16 kHz. Audio packets are 16 ms apart. The classifier requires a matching heartbeat and stops accepting audio with an expired heartbeat. It resets partial windows when the switch turns off, the session changes, or a gap is too large. It fills up to two missing packets at a time with silence and skips windows with more than three missing packets. It uses 15,600-sample windows with a 7,680-sample hop.

The classifier uses the same per-label thresholds and ordered cue rules as the simulator. It merges overlapping detections into cues and publishes an `acoustic_incident` as soon as a rule fires, with `recording_pending: true` and no audio. Once the timeline closes, it publishes the completed event and audio under the same event ID. The event carries `reason`, `priority`, a `confidence` equal to the highest contributing cue score, `cues` with start and end offsets in milliseconds, and `supports` with the cue IDs that matched the rule. The ingester updates the early alert in place and ignores duplicate messages.

`event_pcm` carries the continuous recording across those cues, including up to four seconds of preceding audio and about three seconds of audio after the last cue if capture continues. It contains up to 30 seconds of base64-encoded signed little-endian 16-bit mono PCM at 16 kHz. The ingester also accepts the historical 975 ms recording format. The broker does not retain audio messages. The ingester keeps up to 100 recordings per node in local SQLite. The staff API returns sound labels, cue timings, rule cue IDs, waveform peaks, clip availability, and node status. Scores and device diagnostics stay in the telemetry database. The local staff API serves WAV audio when the operator selects an event.

## USB transport

The USB firmware sends the same JSON heartbeat and 520-byte PCM payload over serial at 460800 baud, 8N1. Frames start with `93 43 52 53` (hex), followed by a one-byte kind (`1` heartbeat or `2` audio), a little-endian 16-bit payload length, the payload, and a little-endian CRC-16. The CRC uses polynomial `0x1021` and initial value `0xffff` over the kind, length, and payload. The Mac bridge reassembles and checks these frames before forwarding them to the same topics over local MQTT. It requires a fresh matching mic-on heartbeat before it forwards PCM.
