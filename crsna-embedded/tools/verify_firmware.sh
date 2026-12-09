#!/usr/bin/env bash
set -euo pipefail

project="$(cd "$(dirname "$0")/.." && pwd)"
ide_cli="/Applications/Arduino IDE.app/Contents/Resources/app/lib/backend/resources/arduino-cli"
if [[ -z "${ARDUINO_CLI:-}" ]]; then
  ARDUINO_CLI="$(command -v arduino-cli || true)"
  ARDUINO_CLI="${ARDUINO_CLI:-$ide_cli}"
fi

temp="$(mktemp -d)"
trap 'rm -rf -- "$temp"' EXIT
export ARDUINO_BUILD_CACHE_PATH="$temp/cache"
sketch="$temp/crsna_node"
mkdir "$sketch"
for file in "$project"/firmware/crsna_node/*.{ino,h,cpp}; do
  case "${file##*/}" in
    local_config.h|recording.h|impact_model.h) continue ;;
  esac
  cp "$file" "$sketch/"
done
for mode in 1 0; do
  cat > "$sketch/local_config.h" <<CONFIG
#pragma once
#define CRSNA_USB_STREAM $mode
#define CRSNA_WIFI_SSID "compile-only"
#define CRSNA_MQTT_URI "mqtt://192.0.2.1:1884"
CONFIG
  "$ARDUINO_CLI" compile --fqbn esp32:esp32:esp32:UploadSpeed=115200,PartitionScheme=min_spiffs \
    --build-path "$temp/build-$mode" "$sketch"
done
