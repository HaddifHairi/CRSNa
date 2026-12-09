#include "audio_i2s.h"
#include "config.h"
#include "telemetry_transport.h"
#if !CRSNA_USB_STREAM
#include "dsp.h"
#endif

#include <esp_random.h>

namespace {
I2sMicrophoneSource microphone;
AudioFrame frame;
Health health{};
uint32_t sequence;
uint32_t lastOpen;
uint32_t lastStartAttempt;
#if !CRSNA_USB_STREAM
Spectrum spectrum;
uint32_t lastLog;
#endif

void stopListening() {
  lastOpen = millis();
  if (!health.audioSession) return;
  health.audioSession = 0;
  updateAudioHealth(health);
  microphone.end();
#if !CRSNA_USB_STREAM
  Serial.println("Listening OFF");
#endif
}
}  // namespace

void setup() {
  pinMode(listenSwitchPin, INPUT_PULLUP);
  lastOpen = millis();
  lastStartAttempt = lastOpen - 1000;
#if !CRSNA_USB_STREAM
  Serial.begin(115200);
  Serial.printf("CRSNa %s node=%s INMP441 sample_rate=%u switch=GPIO%u\n",
                firmwareVersion, nodeId, sampleRate, listenSwitchPin);
#endif
  startTransport(health);
}

void loop() {
  const uint32_t now = millis();
  if (digitalRead(listenSwitchPin) == HIGH) {
    stopListening();
#if CRSNA_USB_STREAM
    updateAudioHealth(health);
#endif
    delay(5);
    return;
  }

  if (!health.audioSession) {
    // Start only after a stable closed contact. Opening the contact takes effect immediately.
    if (now - lastOpen < 40 || now - lastStartAttempt < 1000) {
      delay(5);
      return;
    }
    lastStartAttempt = now;
    const esp_err_t result = microphone.begin();
    if (result != ESP_OK) {
      ++health.readErrors;
      updateAudioHealth(health);
#if !CRSNA_USB_STREAM
      Serial.printf("INMP441 startup failed: %s\n", esp_err_to_name(result));
#endif
      return;
    }
    if (digitalRead(listenSwitchPin) == HIGH) {
      lastOpen = millis();
      microphone.end();
      return;
    }
    health.audioSession = esp_random();
    if (!health.audioSession) health.audioSession = 1;
    sequence = 0;
    updateAudioHealth(health);
#if !CRSNA_USB_STREAM
    Serial.println("Listening ON");
#endif
  }

  const bool received = microphone.read(frame);
  if (digitalRead(listenSwitchPin) == HIGH) {
    stopListening();
    return;
  }
  ++sequence;
  health.overruns = microphone.overruns();
  if (!received) {
    ++health.readErrors;
    updateAudioHealth(health);
    delay(1);
    return;
  }

  ++health.frames;
  if (frame.clippedSamples) ++health.clippedFrames;
#if CRSNA_USB_STREAM
  updateAudioHealth(health);
  sendAudio(frame, health.audioSession, sequence);
#else
  sendAudio(frame, health.audioSession, sequence);
  if (now - lastLog >= 1000) {
    lastLog = now;
    const Features features = spectrum.analyze(frame);
    Serial.printf("audio frames=%u overruns=%u errors=%u clipped_frames=%u rms=%.4f peak=%.4f hz=%.2f\n",
                  health.frames, health.overruns, health.readErrors, health.clippedFrames,
                  features.rms, features.peak, features.dominantHz);
    updateAudioHealth(health);
  }
#endif
}
