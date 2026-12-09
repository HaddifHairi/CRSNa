#include "config.h"
#if !CRSNA_USB_STREAM
#include "telemetry_transport.h"

#include <Arduino.h>
#include <WiFi.h>
#include <atomic>
#include <cstring>
#include <esp_timer.h>
#include <mqtt_client.h>
#include <sys/time.h>

namespace {
QueueHandle_t healthUpdates;
QueueHandle_t audioUpdates;
std::atomic<uint32_t> connection{0};
std::atomic<unsigned> audioQueuedDrops{0};

struct QueuedAudio {
  AudioPacket packet;
  uint32_t connection;
  uint32_t capturedAt;
};

void wifiState(arduino_event_id_t event, arduino_event_info_t info) {
  if (event == ARDUINO_EVENT_WIFI_STA_GOT_IP) {
    Serial.printf("WiFi got IP %s gateway=%s RSSI=%ld dBm channel=%ld\n",
                  WiFi.localIP().toString().c_str(), WiFi.gatewayIP().toString().c_str(),
                  static_cast<long>(WiFi.RSSI()), static_cast<long>(WiFi.channel()));
  } else if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) {
    Serial.printf("WiFi disconnected reason=%u\n", info.wifi_sta_disconnected.reason);
  }
}

void mqttState(void*, esp_event_base_t, int32_t event, void* data) {
  static uint32_t generation = 0;
  if (event == MQTT_EVENT_CONNECTED) {
    if (++generation == 0) ++generation;
    connection = generation;
    Serial.println("MQTT connected");
  } else if (event == MQTT_EVENT_DISCONNECTED) {
    connection = 0;
    xQueueReset(audioUpdates);
    Serial.println("MQTT disconnected");
  } else if (event == MQTT_EVENT_ERROR) {
    auto* error = static_cast<esp_mqtt_event_handle_t>(data)->error_handle;
    if (error) {
      Serial.printf("MQTT error type=%d socket_errno=%d transport=0x%x broker=%d\n",
                    error->error_type, error->esp_transport_sock_errno, error->esp_tls_last_esp_err,
                    error->connect_return_code);
    }
  }
}

bool clockReady() { return time(nullptr) >= 1700000000; }

void timestamp(char (&output)[32], uint64_t capturedUs) {
  std::strcpy(output, "null");
  if (!clockReady()) return;

  timeval now{};
  gettimeofday(&now, nullptr);
  const int64_t age = esp_timer_get_time() - static_cast<int64_t>(capturedUs);
  const time_t seconds = (now.tv_sec * 1000000LL + now.tv_usec - age) / 1000000;
  tm utc{};
  if (gmtime_r(&seconds, &utc)) {
    strftime(output, sizeof(output), "\"%Y-%m-%dT%H:%M:%SZ\"", &utc);
  }
}

void networkTask(void*) {
  const bool tls = std::strncmp(CRSNA_MQTT_URI, "mqtts://", 8) == 0;
  const bool plain = std::strncmp(CRSNA_MQTT_URI, "mqtt://", 7) == 0;
  if ((!tls && !plain) || (tls && !*CRSNA_MQTT_CA)) {
    Serial.println("MQTT configuration error: use mqtt:// or mqtts:// with a CA");
    vTaskDelete(nullptr);
    return;
  }

  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  // The network task owns retries so they don't interrupt Arduino's automatic retry loop.
  WiFi.setAutoReconnect(false);
  WiFi.setScanMethod(WIFI_ALL_CHANNEL_SCAN);
  WiFi.setSortMethod(WIFI_CONNECT_AP_BY_SIGNAL);
  WiFi.onEvent(wifiState);
  Serial.println("WiFi joining configured network");
  WiFi.begin(CRSNA_WIFI_SSID, CRSNA_WIFI_PASSWORD);
  configTime(0, 0, "pool.ntp.org");

  char heartbeatTopic[96], audioTopic[96], clientId[64];
  snprintf(heartbeatTopic, sizeof(heartbeatTopic), "crsna/nodes/%s/heartbeat", nodeId);
  snprintf(audioTopic, sizeof(audioTopic), "crsna/nodes/%s/audio", nodeId);
  snprintf(clientId, sizeof(clientId), "%.40s-%012llx", nodeId,
           static_cast<unsigned long long>(ESP.getEfuseMac()));
  esp_mqtt_client_config_t config{};
  config.broker.address.uri = CRSNA_MQTT_URI;
  config.broker.verification.certificate = tls ? CRSNA_MQTT_CA : nullptr;
  config.credentials.client_id = clientId;
  config.credentials.username = *CRSNA_MQTT_USER ? CRSNA_MQTT_USER : nullptr;
  config.credentials.authentication.password = *CRSNA_MQTT_PASSWORD ? CRSNA_MQTT_PASSWORD : nullptr;
  config.outbox.limit = 8192;
  config.session.keepalive = 20;
  config.network.timeout_ms = 5000;
  config.network.reconnect_timeout_ms = 3000;
  auto client = esp_mqtt_client_init(&config);
  if (!client || esp_mqtt_client_register_event(client, MQTT_EVENT_ANY, mqttState, nullptr) != ESP_OK) {
    if (client) esp_mqtt_client_destroy(client);
    Serial.println("MQTT initialization failed");
    vTaskDelete(nullptr);
    return;
  }

  bool started = false;
  uint32_t announcedConnection = 0;
  uint32_t lastHeartbeat = millis() - heartbeatMs;
  uint32_t lastHeartbeatAttempt = millis() - 250;
  uint32_t lastMqttStart = millis() - 5000;
  uint32_t lastWifiRetry = millis();
  uint32_t lastStats = millis();
  uint32_t publishedSession = 0;
  unsigned audioSent = 0, audioFailed = 0, audioExpired = 0;
  Health health{};
  static QueuedAudio queued{};
  for (;;) {
    const uint32_t nowMs = millis();
    const bool wifiReady = WiFi.isConnected();
    if (wifiReady) {
      lastWifiRetry = nowMs;
    } else if (nowMs - lastWifiRetry >= 15000) {
      lastWifiRetry = nowMs;
      Serial.printf("WiFi retry status=%d\n", WiFi.status());
      WiFi.reconnect();
    }
    if (!started && wifiReady && (!tls || clockReady()) && nowMs - lastMqttStart >= 5000) {
      lastMqttStart = nowMs;
      started = esp_mqtt_client_start(client) == ESP_OK;
    }

    const uint32_t active = wifiReady ? connection.load() : 0;
    if (active) {
      char payload[512], utc[32];
      xQueuePeek(healthUpdates, &health, 0);
      if ((announcedConnection != active || publishedSession != health.audioSession
           || nowMs - lastHeartbeat >= heartbeatMs) && nowMs - lastHeartbeatAttempt >= 250) {
        lastHeartbeatAttempt = nowMs;
        health.freeHeap = ESP.getFreeHeap();
        health.minFreeHeap = ESP.getMinFreeHeap();
        const uint64_t now = esp_timer_get_time();
        timestamp(utc, now);
        const int length = formatHeartbeat(payload, sizeof(payload), utc, now / 1000, health);
        // Publish current state on this TCP connection without an offline backlog.
        if (length > 0 && length < sizeof(payload)
            && esp_mqtt_client_publish(client, heartbeatTopic, payload, length, 0, 0) == 0
            && connection.load() == active) {
          lastHeartbeat = millis();
          announcedConnection = active;
          publishedSession = health.audioSession;
        }
      }
      if (xQueueReceive(audioUpdates, &queued, 0) == pdTRUE) {
        xQueuePeek(healthUpdates, &health, 0);
        const auto& packet = queued.packet;
        if (queued.connection != active || connection.load() != active || announcedConnection != active
            || packet.session != health.audioSession || packet.session != publishedSession
            || millis() - queued.capturedAt > 250) {
          ++audioExpired;
        } else if (esp_mqtt_client_publish(client, audioTopic, reinterpret_cast<const char*>(&packet),
                                           sizeof(packet), 0, 0) == 0) {
          ++audioSent;
        } else {
          ++audioFailed;
        }
      }
    }
    if (nowMs - lastStats >= 10000) {
      lastStats = nowMs;
      Serial.printf("MQTT audio sent=%u queue_drops=%u failed=%u expired=%u\n",
                    audioSent, audioQueuedDrops.load(), audioFailed, audioExpired);
    }
    vTaskDelay(1);
  }
}
}  // namespace

void startTransport(const Health& initialHealth) {
  if (!*CRSNA_WIFI_SSID || !*CRSNA_MQTT_URI) {
    Serial.println("MQTT disabled by configuration");
    return;
  }
  healthUpdates = xQueueCreate(1, sizeof(Health));
  audioUpdates = xQueueCreate(12, sizeof(QueuedAudio));
  if (healthUpdates && audioUpdates) {
    xQueueOverwrite(healthUpdates, &initialHealth);
    if (xTaskCreate(networkTask, "crsna-network", 4096, nullptr, 1, nullptr) == pdPASS) return;
  }
  if (healthUpdates) vQueueDelete(healthUpdates);
  if (audioUpdates) vQueueDelete(audioUpdates);
  healthUpdates = audioUpdates = nullptr;
  Serial.println("Network task allocation failed");
}

void updateAudioHealth(const Health& health) {
  if (healthUpdates) xQueueOverwrite(healthUpdates, &health);
  if (audioUpdates && !health.audioSession) xQueueReset(audioUpdates);
}

void sendAudio(const AudioFrame& frame, uint32_t session, uint32_t sequence) {
  const uint32_t active = connection.load();
  if (!audioUpdates || !active) return;
  QueuedAudio queued{{session, (sequence - 1) * 2, {}}, active, millis()};
  auto& packet = queued.packet;
  for (size_t offset = 0; offset < frameSamples; offset += packetSamples) {
    fillAudioPacket(packet, frame.samples + offset);
    if (xQueueSend(audioUpdates, &queued, 0) != pdTRUE) ++audioQueuedDrops;
    ++packet.sequence;
  }
}
#endif
