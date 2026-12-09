#pragma once

#include "audio.h"

#include <atomic>
#include <driver/i2s_std.h>

class I2sMicrophoneSource {
 public:
  esp_err_t begin();
  void end();
  bool read(AudioFrame& frame);
  unsigned overruns() const { return overflowCount.load(std::memory_order_relaxed); }

 private:
  static bool onOverflow(i2s_chan_handle_t, i2s_event_data_t*, void*);
  i2s_chan_handle_t rx = nullptr;
  std::atomic<unsigned> overflowCount{0};
  unsigned observedOverflow = 0;
  int32_t stereoSamples[frameSamples * 2]{};
};
