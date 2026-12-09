#pragma once

#if !defined(CRSNA_IGNORE_LOCAL_CONFIG) && __has_include("local_config.h")
#include "local_config.h"
#endif

#ifndef CRSNA_NODE_ID
#define CRSNA_NODE_ID "CRSNA-001"
#endif
#ifndef CRSNA_USB_STREAM
#define CRSNA_USB_STREAM 1
#endif
#ifndef CRSNA_WIFI_SSID
#define CRSNA_WIFI_SSID ""
#endif
#ifndef CRSNA_WIFI_PASSWORD
#define CRSNA_WIFI_PASSWORD ""
#endif
#ifndef CRSNA_MQTT_URI
#define CRSNA_MQTT_URI ""
#endif
#ifndef CRSNA_MQTT_USER
#define CRSNA_MQTT_USER ""
#endif
#ifndef CRSNA_MQTT_PASSWORD
#define CRSNA_MQTT_PASSWORD ""
#endif
#ifndef CRSNA_MQTT_CA
#define CRSNA_MQTT_CA ""
#endif

constexpr char nodeId[] = CRSNA_NODE_ID;
constexpr char firmwareVersion[] = "0.3.0";
constexpr unsigned heartbeatMs = 5000;
constexpr unsigned listenSwitchPin = 27;
