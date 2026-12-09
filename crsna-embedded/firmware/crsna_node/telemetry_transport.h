#pragma once
#include "audio.h"
#include "telemetry.h"

// Both transports send the same little-endian PCM payload.
constexpr size_t packetSamples = frameSamples / 2;
struct AudioPacket {
  uint32_t session;
  uint32_t sequence;
  int16_t pcm[packetSamples];
};
static_assert(sizeof(AudioPacket) == 8 + packetSamples * 2);

inline void fillAudioPacket(AudioPacket& packet, const float* samples) {
  for (size_t i = 0; i < packetSamples; ++i) {
    packet.pcm[i] = static_cast<int16_t>(samples[i] * 32768.0f);
  }
}

void startTransport(const Health& initialHealth);
void updateAudioHealth(const Health& health);
void sendAudio(const AudioFrame& frame, uint32_t session, uint32_t sequence);
