#pragma once
#include "audio.h"

struct Features {
  float rms;
  float peak;
  float dominantHz;
  uint16_t clippedSamples;
};

class Spectrum {
 public:
  Spectrum();
  Features analyze(const AudioFrame& frame);
  static constexpr size_t binCount = frameSamples / 2 + 1;

 private:
  float window[frameSamples];
  float real[frameSamples];
  float imaginary[frameSamples];
};
