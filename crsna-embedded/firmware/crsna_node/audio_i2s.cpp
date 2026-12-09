#include "audio_i2s.h"
#include <esp_attr.h>

esp_err_t I2sMicrophoneSource::begin() {
  i2s_chan_config_t channel = I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_AUTO, I2S_ROLE_MASTER);
  channel.dma_frame_num = frameSamples / 2;
  esp_err_t result = i2s_new_channel(&channel, nullptr, &rx);
  if (result != ESP_OK) return result;

  // INMP441 needs two 32-bit Philips I2S slots even with a single microphone.
  i2s_std_config_t config{};
  config.clk_cfg = I2S_STD_CLK_DEFAULT_CONFIG(sampleRate);
  config.slot_cfg = I2S_STD_PHILIP_SLOT_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_32BIT, I2S_SLOT_MODE_STEREO);
  config.gpio_cfg.mclk = I2S_GPIO_UNUSED;
  config.gpio_cfg.bclk = GPIO_NUM_26;
  config.gpio_cfg.ws = GPIO_NUM_25;
  config.gpio_cfg.dout = I2S_GPIO_UNUSED;
  config.gpio_cfg.din = GPIO_NUM_34;
  result = i2s_channel_init_std_mode(rx, &config);

  i2s_event_callbacks_t callbacks{};
  callbacks.on_recv_q_ovf = onOverflow;
  if (result == ESP_OK) result = i2s_channel_register_event_callback(rx, &callbacks, this);
  if (result == ESP_OK) result = i2s_channel_enable(rx);
  if (result != ESP_OK) {
    i2s_del_channel(rx);
    rx = nullptr;
  }
  return result;
}

void I2sMicrophoneSource::end() {
  if (!rx) return;
  i2s_channel_disable(rx);
  i2s_del_channel(rx);
  rx = nullptr;
  observedOverflow = overruns();
}

bool IRAM_ATTR I2sMicrophoneSource::onOverflow(i2s_chan_handle_t, i2s_event_data_t*, void* context) {
  auto* source = static_cast<I2sMicrophoneSource*>(context);
  // The peripheral ISR is the only writer.
  source->overflowCount.store(source->overruns() + 1, std::memory_order_relaxed);
  return false;
}

bool I2sMicrophoneSource::read(AudioFrame& frame) {
  size_t received = 0;
  const auto result = i2s_channel_read(rx, stereoSamples, sizeof(stereoSamples), &received, 50);
  const unsigned currentOverflow = overruns();
  const bool continuous = currentOverflow == observedOverflow;
  observedOverflow = currentOverflow;
  if (result != ESP_OK || received != sizeof(stereoSamples) || !continuous) return false;

  constexpr int32_t fullScale = 1 << 23;
  frame.clippedSamples = 0;
  for (size_t i = 0; i < frameSamples; ++i) {
    // Grounded L/R selects the left slot. The signed sample occupies the upper 24 bits.
    const int32_t sample = stereoSamples[2 * i] >> 8;
    frame.samples[i] = static_cast<float>(sample) / fullScale;
    if (sample == -fullScale || sample == fullScale - 1) ++frame.clippedSamples;
  }
  return true;
}
