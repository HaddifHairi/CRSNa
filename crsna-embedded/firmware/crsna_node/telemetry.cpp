#include "config.h"
#include "telemetry.h"
#include <cstdio>

int formatHeartbeat(char* buffer, size_t size, const char* timestamp,
                    uint64_t uptimeMs, const Health& health) {
  return std::snprintf(buffer, size,
    "{\"schema_version\":1,\"node_id\":\"%s\",\"firmware_version\":\"%s\","
    "\"source\":\"microphone\",\"runtime\":\"esp32\",\"timestamp\":%s,\"uptime_ms\":%llu,\"audio_session\":%lu,"
    "\"health\":{\"frames\":%u,\"overruns\":%u,\"read_errors\":%u,"
    "\"clipped_frames\":%u,\"dropped_events\":0,\"free_heap_bytes\":%u,\"min_free_heap_bytes\":%u}}",
    nodeId, firmwareVersion, timestamp, static_cast<unsigned long long>(uptimeMs),
    static_cast<unsigned long>(health.audioSession),
    health.frames, health.overruns, health.readErrors, health.clippedFrames,
    health.freeHeap, health.minFreeHeap);
}
