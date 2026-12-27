# BLE compatibility

## Passive CI baseline

The CI baseline covers ESPHome **2026.12.2, 2026.11.3 and 2026.10.2**.
Each job fetches `api.proto` and `api_options.proto` from the exact
[ESPHome release tag](https://github.com/esphome/esphome/tree/2026.12.2/esphome/components/api).
The check verifies message IDs, field numbers, types and the repeated batch
field. It uses protoc to encode synthetic values to fixed bytes and decode
those bytes back to the expected values.

| Native API message | Synthetic protobuf payload |
| --- | --- |
| 66 SubscribeBluetoothLEAdvertisementsRequest | Flags set to 1 |
| 93 BluetoothLERawAdvertisementsResponse | One advertisement from C0:00:00:00:00:01, RSSI −59, address type 1, data 02 01 06 |

IDs are schema options outside the protobuf payload. CI checks upstream schemas
and the app encoder for message 93, including its type and frame length.
Encrypted transport, radio behaviour and Home Assistant delivery need separate tests.

## Active mode and client coverage

The proxy advertises Native API 1.14. In [aioesphomeapi 46.30.0](https://github.com/esphome/aioesphomeapi/blob/v46.30.0/aioesphomeapi/client.py) an uncached V3 connection requires the remote caching feature flag. Active mode advertises flags 39 and a one-slot limit. Passive mode retains flags 33 and zero slots.

The separate local command `node tools/contract.mjs` checks eight base frames and twelve GATT response frames against all three pinned schemas. It decodes the JVM implementation's output with protobufjs. Run the [local setup and encrypted client tests](implementation.md#repeatable-local-checks) from the source checkout.

| Request | Expected response |
| --- | --- |
| 80 Subscribe to connection capacity | 81 Free, limit and allocated addresses |
| 68 Connect or disconnect | 69 Connection state, MTU and error |
| 70 Discover services | 71 Service tree, then 72 Completion |
| 73 or 76 Read characteristic or descriptor | 74 Value |
| 75 or 77 Write characteristic or descriptor | 83 Acknowledgment when requested |
| 78 Subscribe or unsubscribe | 84 Acknowledgment and 79 Notification data while subscribed |
| Invalid GATT operation | 82 Address, handle and error |
| 68 Pair, unpair or clear cache | 85, 86 or 88 Refusal |

On a Strong SRT423 in standby, Home Assistant 2026.12.3 used the signed 0.2.0 build for Xiaomi LYWSD02 reads and clock writes. Existing ESPHome pairing survived the update. The synthetic tests cover additional operations. They do not establish device compatibility for other peripherals.

## Running the passive baseline locally

Use Node 26, JDK 17+ and [protoc](https://github.com/protocolbuffers/protobuf/releases/tag/v33.2)
(BSD 3-Clause) on PATH with its standard includes. CI verifies the SHA-256
of the Linux x64 archive before extraction. No npm dependencies are required.

```text
node ci/compatibility.mjs 2026.12.2
node ci/compatibility.mjs 2026.11.3
node ci/compatibility.mjs 2026.10.2
node ci/compatibility.mjs latest
```

## Reviewing releases

Pushes and pull requests run every pin independently. Monday at 06:17 UTC
and manual runs add a job that resolves the public GitHub latest release,
rejects drafts and prereleases, and tests the resolved tag even if already
pinned. A discovery failure leaves the baseline jobs running.

If a job fails, check download and compiler diagnostics before comparing
the reported tag with the baseline. For a wire change, review the impact
and decide manually whether to adapt the codec or defer support. Add approved
tags to the workflow matrix and this page. Removing a pin requires a separate
manual decision. CI never changes the list.
