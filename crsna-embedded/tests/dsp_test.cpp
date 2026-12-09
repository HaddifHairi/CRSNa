#include "dsp.h"
#include "telemetry.h"

#include <cassert>
#include <cmath>
#include <cstdio>

int main() {
  AudioFrame frame{};
  Spectrum spectrum;

  for (float& sample : frame.samples) sample = 0.25f;
  const auto silence = spectrum.analyze(frame);
  assert(silence.rms == 0 && silence.peak == 0 && silence.dominantHz == 0);

  constexpr double tau = 6.283185307179586;
  for (size_t i = 0; i < frameSamples; ++i) {
    frame.samples[i] = 0.25f + 0.5f * std::sin(tau * 1250 * i / sampleRate);
  }
  const auto tone = spectrum.analyze(frame);
  assert(std::fabs(tone.rms - 0.5 / std::sqrt(2.0)) < 0.0001);
  assert(std::fabs(tone.peak - 0.5) < 0.0001);
  assert(tone.dominantHz == 1250);

  frame.clippedSamples = 1;
  assert(spectrum.analyze(frame).clippedSamples == 1);

  char payload[512];
  const int length = formatHeartbeat(payload, sizeof(payload), "null", 1000, {31, 0, 0, 0, 0, 0, 42});
  assert(length > 0 && length < static_cast<int>(sizeof(payload)));
  std::puts(payload);
}
