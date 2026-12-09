#include "config.h"
#if CRSNA_USB_STREAM

#include <Arduino.h>
#include <esp_timer.h>

#include "telemetry_transport.h"

namespace {
constexpr uint8_t magic[] = {0x93, 'C', 'R', 'S'};
constexpr uint8_t heartbeatKind = 1;
constexpr uint8_t audioKind = 2;
uint32_t lastHeartbeat;
uint32_t publishedSession;
bool heartbeatSent;

uint16_t updateCrc(uint16_t crc, const uint8_t* data, size_t length) {
  for (size_t i = 0; i < length; ++i) {
    crc ^= static_cast<uint16_t>(data[i]) << 8;
    for (int bit = 0; bit < 8; ++bit) {
      crc = (crc << 1) ^ ((crc & 0x8000) ? 0x1021 : 0);
    }
  }
  return crc;
}

bool writeFrame(uint8_t kind, const uint8_t* payload, size_t length) {
  const uint8_t header[] = {magic[0], magic[1], magic[2], magic[3], kind,
                            static_cast<uint8_t>(length), static_cast<uint8_t>(length >> 8)};
  if (Serial.availableForWrite() < static_cast<int>(sizeof(header) + length + 2)) return false;
  const uint16_t crc = updateCrc(updateCrc(0xffff, header + sizeof(magic), 3), payload, length);
  const uint8_t trailer[] = {static_cast<uint8_t>(crc), static_cast<uint8_t>(crc >> 8)};
  Serial.write(header, sizeof(header));
  Serial.write(payload, length);
  Serial.write(trailer, sizeof(trailer));
  return true;
}
}  // namespace

void startTransport(const Health& initialHealth) {
  Serial.setTxBufferSize(2048);
  Serial.begin(460800);
  updateAudioHealth(initialHealth);
}

void updateAudioHealth(const Health& health) {
  const auto now = millis();
  if (heartbeatSent && publishedSession == health.audioSession && now - lastHeartbeat < heartbeatMs) return;

  auto snapshot = health;
  snapshot.freeHeap = ESP.getFreeHeap();
  snapshot.minFreeHeap = ESP.getMinFreeHeap();
  char payload[512];
  const int length = formatHeartbeat(payload, sizeof(payload), "null", esp_timer_get_time() / 1000, snapshot);
  if (length > 0 && length < sizeof(payload)
      && writeFrame(heartbeatKind, reinterpret_cast<const uint8_t*>(payload), length)) {
    lastHeartbeat = now;
    publishedSession = health.audioSession;
    heartbeatSent = true;
  }
}

void sendAudio(const AudioFrame& frame, uint32_t session, uint32_t sequence) {
  if (!session || publishedSession != session) return;
  AudioPacket packet{session, (sequence - 1) * 2, {}};
  for (size_t offset = 0; offset < frameSamples; offset += packetSamples) {
    fillAudioPacket(packet, frame.samples + offset);
    writeFrame(audioKind, reinterpret_cast<const uint8_t*>(&packet), sizeof(packet));
    ++packet.sequence;
  }
}

#endif
