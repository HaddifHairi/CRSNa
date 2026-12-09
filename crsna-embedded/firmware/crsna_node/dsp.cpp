#include "dsp.h"

#include <cmath>

constexpr float tau = 6.28318530718f;

Spectrum::Spectrum() {
  for (size_t i = 0; i < frameSamples; ++i) {
    window[i] = 0.5f - 0.5f * std::cos(tau * i / (frameSamples - 1));
  }
}

Features Spectrum::analyze(const AudioFrame& frame) {
  float mean = 0;
  for (float sample : frame.samples) mean += sample;
  mean /= frameSamples;

  float sumSquares = 0;
  float peak = 0;
  for (size_t i = 0; i < frameSamples; ++i) {
    const float centered = frame.samples[i] - mean;
    peak = std::fmax(peak, std::fabs(centered));
    sumSquares += centered * centered;
    real[i] = centered * window[i];
    imaginary[i] = 0;
  }

  for (size_t i = 1, reversed = 0; i < frameSamples; ++i) {
    size_t bit = frameSamples >> 1;
    while (reversed & bit) {
      reversed ^= bit;
      bit >>= 1;
    }
    reversed ^= bit;
    if (i < reversed) {
      const float value = real[i];
      real[i] = real[reversed];
      real[reversed] = value;
    }
  }

  for (size_t length = 2; length <= frameSamples; length *= 2) {
    const float rotationReal = std::cos(-tau / length);
    const float rotationImag = std::sin(-tau / length);
    const size_t half = length / 2;
    for (size_t start = 0; start < frameSamples; start += length) {
      float wr = 1;
      float wi = 0;
      for (size_t odd = start + half; odd < start + length; ++odd) {
        const size_t even = odd - half;
        const float tr = wr * real[odd] - wi * imaginary[odd];
        const float ti = wr * imaginary[odd] + wi * real[odd];
        real[odd] = real[even] - tr;
        imaginary[odd] = imaginary[even] - ti;
        real[even] += tr;
        imaginary[even] += ti;
        const float next = wr * rotationReal - wi * rotationImag;
        wi = wi * rotationReal + wr * rotationImag;
        wr = next;
      }
    }
  }

  size_t dominant = 0;
  float maxPower = 0;
  for (size_t i = 1; i < binCount; ++i) {
    const float power = real[i] * real[i] + imaginary[i] * imaginary[i];
    if (power > maxPower) {
      maxPower = power;
      dominant = i;
    }
  }
  return {std::sqrt(sumSquares / frameSamples), peak,
          dominant * (static_cast<float>(sampleRate) / frameSamples), frame.clippedSamples};
}
