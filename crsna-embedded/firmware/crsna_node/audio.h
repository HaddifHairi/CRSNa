#pragma once

#include <cstddef>
#include <cstdint>

constexpr unsigned sampleRate = 16000;
constexpr size_t frameSamples = 512;
constexpr unsigned frameMs = frameSamples * 1000 / sampleRate;

struct AudioFrame {
  float samples[frameSamples];
  uint16_t clippedSamples = 0;
};
