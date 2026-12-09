#pragma once
#include <cstddef>
#include <cstdint>

struct Health {
  unsigned frames;
  unsigned overruns;
  unsigned readErrors;
  unsigned clippedFrames;
  unsigned freeHeap;
  unsigned minFreeHeap;
  uint32_t audioSession;
};

int formatHeartbeat(char* output, size_t size, const char* timestamp,
                    uint64_t uptimeMs, const Health& health);
