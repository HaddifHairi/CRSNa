#include <ESP_I2S.h>
#include <math.h>

constexpr int bitClockPin = 26;
constexpr int wordSelectPin = 25;
constexpr int dataInPin = 34;
constexpr uint32_t sampleRate = 16000;
constexpr size_t framesPerRead = 512;
constexpr unsigned readsPerReport = 4;

I2SClass microphone;
int32_t stereoSamples[framesPerRead * 2];

void setup() {
  Serial.begin(115200);
  microphone.setPins(bitClockPin, wordSelectPin, -1, dataInPin);
  microphone.setTimeout(250);
  if (!microphone.begin(I2S_MODE_STD, sampleRate, I2S_DATA_BIT_WIDTH_32BIT,
                        I2S_SLOT_MODE_STEREO)) {
    while (true) {
      Serial.println("I2S initialization failed");
      delay(1000);
    }
  }
}

void loop() {
  double sum = 0;
  double sumSquares = 0;
  for (unsigned block = 0; block < readsPerReport; ++block) {
    const size_t received = microphone.readBytes(
        reinterpret_cast<char*>(stereoSamples), sizeof(stereoSamples));
    if (received != sizeof(stereoSamples)) {
      Serial.println("Incomplete I2S read");
      return;
    }
    for (size_t frame = 0; frame < framesPerRead; ++frame) {
      // L/R is grounded. Read the left slot and discard the low eight bits.
      const double sample = (stereoSamples[frame * 2] >> 8) / 8388608.0;
      sum += sample;
      sumSquares += sample * sample;
    }
  }
  constexpr size_t sampleCount = framesPerRead * readsPerReport;
  const double mean = sum / sampleCount;
  const double rms = sqrt(fmax(0.0, sumSquares / sampleCount - mean * mean));
  Serial.printf("RMS:%.7f\n", rms);
}
