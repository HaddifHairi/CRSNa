#pragma once
#define CRSNA_NODE_ID "CRSNA-001"
#define CRSNA_USB_STREAM 1  // Set to 0 to use Wi-Fi MQTT from the ESP32.
#define CRSNA_WIFI_SSID ""
#define CRSNA_WIFI_PASSWORD ""
#define CRSNA_MQTT_URI ""  // mqtt://<Mac LAN IP>:1884 for an isolated bench
#define CRSNA_MQTT_USER ""
#define CRSNA_MQTT_PASSWORD ""
// For mqtts://, supply the broker CA as a PEM string and use its certificate hostname.
#define CRSNA_MQTT_CA ""
