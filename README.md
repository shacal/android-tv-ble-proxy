<img src="assets/logo.svg" width="96" height="96" alt="Android TV BLE Proxy logo">

# Android TV BLE Proxy

Extend Home Assistant's Bluetooth coverage with a Strong SRT423 using the encrypted ESPHome Native API. By default the proxy forwards Xiaomi MiBeacon advertisements. Version 1.0.0 includes [optional active GATT](devices/strong-srt423.md#optional-active-gatt) for devices that need a connection.

**First public release, 1.0.0.** Device support remains experimental. With version 0.2.0, Home Assistant 2026.12.3 successfully read a Xiaomi LYWSD02 and set its clock through the proxy while the box was in standby. The update preserved the existing ESPHome pairing. With HDMI disconnected, forwarding continued through short standby cycles. After a reboot, the encrypted client reconnected and Home Assistant completed a GATT read. These results are from earlier builds. The signed 1.0.0 package still needs a clean installation and device validation. Other peripherals, deep sleep, long-term reliability, physical remote operation and audio output remain unverified.

[Install on Strong SRT423](devices/strong-srt423.md) · [Build from source](docs/implementation.md) · [Release guide](docs/releasing.md)

[Device results](DEVICES.md) · [Contributing](CONTRIBUTING.md) · [Contributors](CONTRIBUTORS.md) · [Security](SECURITY.md) · [Apache 2.0](LICENSE)

This independent project is unaffiliated with Strong, ESPHome and Home Assistant.

[ESPHome compatibility tests](docs/compatibility.md) · [Support and release policy](MAINTAINERS.md)
