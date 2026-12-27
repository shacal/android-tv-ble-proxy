# Android TV BLE proxy implementation

## Deployment contract for the installer

Use Node 26+, JDK 21, Go 1.27, Android SDK 35, build-tools 35.0.1 and NDK 28.2.13676358. Set JAVA_HOME and ANDROID_HOME. Run `node tools/build.mjs --sign-dir /absolute/private/directory`. Supply a single-key `release.p12` and a single-line `password.txt` in that directory outside the checkout. Use the same store and key password. The build reads the password via apksigner's file option. The output is `.local/out/ble-proxy.apk`. Without --sign-dir the build makes a disposable test APK only.

The installer owns all live actions. Target the verified serial explicitly on every command. This is a headless app for Android 14 ARMv7. It has no launcher activity or wake lock. Passive operation needs only the Bluetooth scan runtime permission.

1. For first installation use `adb -s SERIAL install -R APK`. Reserve `-r` for signed in-place updates. Grant only `adb -s SERIAL shell pm grant dev.bleproxy android.permission.BLUETOOTH_SCAN`.
2. **Never run the next operation in a terminal.** In the installer's private process, capture the stdout of `adb -s SERIAL exec-out content read --user 0 --uri content://dev.bleproxy.setup/provision` directly into memory. The entire response must be exactly 44 ASCII bytes of canonical base64 decoding to 32 bytes. No newline. Use a private, trusted ADB transport. The pipe prevents terminal disclosure but does not encrypt a legacy network ADB connection. Reject anything else without printing output or embedding it in an error. Save directly to approved private storage before proceeding. Never put the PSK in arguments, environment variables, logs, screenshots or the checkout. Provisioning is single-use. A repeat cannot recover any key.
3. Within 120 seconds, start with `adb -s SERIAL shell am start-foreground-service -n dev.bleproxy/.Relay`. No extras. Check `adb -s SERIAL exec-out content read --user 0 --uri content://dev.bleproxy.setup/status` for aggregate state. The proxy uses TCP 6053 on the active private LAN IPv4 address. Configure the ESPHome integration manually with the stored key. There is no multicast discovery.
4. For maintenance, the shell-only endpoint `content://dev.bleproxy.setup/disable` stops forwarding and disables boot startup without erasing keys. Read `content://dev.bleproxy.setup/enable` then repeat step 3 to resume an existing pairing. If the key is lost, recovery requires an explicitly authorized data reset and re-pairing. Do not retry provisioning to retrieve it.

## Runtime behavior

The setup provider requires Android's DUMP permission and checks the Binder caller for the shell UID before clearing identity. A fresh pairing generates a random local identifier and a 32-byte PSK, seals both with Android Keystore AES-GCM and commits them before returning the new PSK through a pipe. The existing secret is never returned. Losing that first response requires recovery. The provider does not log the key. An authorized start consumes a process-local permit. If the process dies or the permit expires between steps, use the enable endpoint again.

The service runs in the foreground with the connectedDevice type. It restarts after normal boot or package replacement if enabled, and retries binding after ten seconds when the private network disappears. An in-place update must preserve the signing identity and app data. Do not provision again after an update. A force stop, permission revocation or vendor restrictions can still prevent automatic startup. Use the status endpoint to check whether the service is listening, whether a subscription exists and whether the sent count advances. Times are milliseconds since boot including sleep. A successful socket write does not establish that the receiver processed a sample.

Only an authenticated raw subscription starts scanning. Passive mode filters legacy FE95 service data, removes zero padding and drops malformed, oversized or stale records. The scan uses balanced duty and no requested batching. Passive proxy support means advertisement forwarding without GATT operations. Android 14 controls radio scan requests and does not expose address type through the public SDK, so the proxy uses type 0 there. Android 15 supplies the random-address flag. The app does not handle remote keys. Forwarded records contain the original radio identifier and advertisement bytes inside the encrypted session. Use only a trusted receiver.

## Protocol and enrollment

The transport uses the Go flynn/noise library through JNI for Noise NNpsk0 with X25519, ChaChaPoly and SHA-256. One client is served at a time. Only the protocol marker and synthetic node identity are available before authentication. The server rejects plaintext requests and never offers insecure fallback or a provisioning PSK. It limits incoming frames to 4096 bytes, handshake and write time to five seconds each, and the outbound queue to 128 entries. Advertisement admission stops at 32 queued frames to leave room for control traffic. A server ping every 60 seconds solicits a response even if a stream of advertisements suppresses client keepalives.

The initial plaintext probe receives the encryption-required marker. Home Assistant then probes with a deliberately incorrect key to obtain the node name. For a correctly framed but rejected Noise handshake the server returns the single status byte 0x01 followed by the exact ASCII text `Handshake MAC failure`, then closes. A silent close produces SocketClosedAPIError in aioesphomeapi. The explicit error maps to InvalidEncryptionKeyAPIError and allows normal key entry. Neither response grants access. See the [Home Assistant 2026.12.3 configuration flow](https://github.com/home-assistant/core/blob/2026.12.3/homeassistant/components/esphome/config_flow.py) and [aioesphomeapi 46.30.0 Noise handler](https://github.com/esphome/aioesphomeapi/blob/v46.30.0/aioesphomeapi/_frame_helper/noise.py).

The server advertises API 1.14. DeviceInfo field 15 defaults to 33 for PASSIVE_SCAN (1) and RAW_ADVERTISEMENTS (32). Active mode adds ACTIVE_CONNECTIONS (2) and REMOTE_CACHING (4) for a total of 39. Clients supporting API 1.15 synthesize capabilities for this older version. DeviceInfo fields 19 and 26 remain unset because remote key saving and key provisioning are unsupported. The ESPHome version string `2026.12.2+compat.android` identifies the wire compatibility target. The app reports project version 1.0.0 and Android version code 3. It exposes no device entities, remote updates or remote mode controls.

## Active GATT

The [device guide](../devices/strong-srt423.md#optional-active-gatt) covers opt-in and rollback. The setup provider accepts the shell-only paths `/active` and `/passive` while forwarding is disabled. Active selection requires BLUETOOTH_CONNECT. The service checks both the saved setting and permission when constructing a receiver. A missing grant leaves the GATT factory unavailable. Neither a network request nor a permission grant alone can opt in. Status reports the saved mode and current permission separately.

An authenticated client can subscribe to raw legacy advertisements and connection capacity. Active mode adds filters for flags, UUID lists, manufacturer data and service data. The receiver tracks up to 128 recent connectable scan results in memory. Connections must match a result from the last 90 seconds and its reported address type. The proxy uses the Android BluetoothDevice obtained by scanning. Android 14 reports type 0 to clients, so some random-address peripherals may be unavailable.

The proxy checks bond state, device class and existing GATT connection state before connecting. It filters recognized remote and HID advertisements, rejects a discovered HID service, watches for bonding and refuses pairing, unpairing and cache clearing. These checks cannot identify every peripheral from its advertisements. The proxy skips attributes marked as requiring protection. Android can conceal permissions or initiate security negotiation internally. Use unbonded devices with open attributes and decline any pairing prompt. The API key authorizes writes to eligible devices without an additional confirmation or an individual device allowlist.

The single connection slot is reserved during connection and discovery. Both V3 request variants negotiate a link and discover services before reporting readiness, so cached clients can immediately use characteristic handles. Android service and characteristic instance IDs supply handles. Descriptor handles are inferred consecutively in discovery order because Android exposes no public descriptor ID. Handle collisions abort discovery. Nonconsecutive descriptors, changed service layouts and cross-adapter caches can cause incompatibilities. A service change closes the link.

One ATT operation runs at a time with up to 16 waiting. Connection and discovery share a 16-second deadline. Each submitted operation has eight seconds. Requests are limited to 512 data bytes and writes without response also respect MTU minus three. Such writes have no positive API acknowledgment. Notification setup uses the characteristic notification API and writes its client configuration descriptor, preferring notification over indication. Use the notification operation instead of direct writes to that descriptor. A timeout, peripheral disconnect or API session close releases the link and invalidates late callbacks. Notifications, errors and slot changes travel through the same encrypted session.

## Repeatable local checks

Use a private build directory ignored by Git. The Node tools use `.local/` for test dependencies, downloaded schema files and output. Do not distribute that directory. The host build needs a C compiler and JDK headers. The Android build also requires Info-ZIP. Go module versions and checksums are in native/. The build packages dependency notices in the APK and limits Go parallelism to two workers.

```text
npm install --prefix .local --ignore-scripts --no-audit --no-fund --save-exact protobufjs@8.8.1 @2colors/esphome-native-api@1.3.8
node tools/contract.mjs 2026.12.2
node tools/contract.mjs
node tools/build.mjs host
node tests/client.mjs
node tests/gatt.mjs
node --test --test-concurrency=1 tests/installer.test.mjs tests/release.test.mjs
node tools/build.mjs
```

The contract test retrieves api.proto and api_options.proto at tags 2026.12.2, 2026.11.3 and 2026.10.2, verifies pinned SHA-256 hashes and decodes the production Java encoder's synthetic output. Pass a single tag for one release. For independent checks, `node tools/fixtures.mjs` emits one base64 line per synthetic inner frame. Each frame has a two-byte big-endian message ID, two-byte big-endian payload length and protobuf payload. The response IDs are 2 (hello), 4 (legacy authentication acknowledgment inside Noise), 6 (disconnect), 8 (ping), 10 (device information), 19 (end of empty entity list), 81 (zero connection slots) and 93 (raw BLE). The fixture also tests malformed records, permission checks and single-use start expiration.

The Node integration test starts a temporary JVM server on IPv4 loopback with an ephemeral port and an in-memory random PSK. It checks the encryption marker, aborted handshake timeout, canonical key rejection, successful authentication, discovery, ping, subscription, resubscription and reconnect. It requires no Android device or Home Assistant access. To exercise the exact enrollment client, point AIOESPHOMEAPI_LOGS at the official `aioesphomeapi-logs` executable from aioesphomeapi 46.30.0 and run `node tests/client.mjs` again. The two optional probes check for the encryption-required and invalid-key errors. Only the public, deliberately invalid probe value is passed to the CLI. The valid key remains in memory.

The GATT test uses the same server with a synthetic peripheral. It checks slot allocation, both V3 variants, discovery, characteristics, descriptors, notifications, refusal of passive access, timeouts, stale callbacks and session cleanup. See [protocol coverage](compatibility.md) for the additional GATT frames decoded by the contract test.

These checks do not exercise Android permission enforcement, the device keystore, actual radio reception, boot delivery, network transitions or remote and audio behavior. Verify those independently in an authorized deployment.
