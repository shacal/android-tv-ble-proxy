# Strong SRT423 installation

This experimental proxy forwards nearby Xiaomi MiBeacon advertisements to Home Assistant over an encrypted ESPHome Native API connection. It starts in passive mode. Version 1.0.0 also offers an optional active connection for devices that require reads, writes or notifications. It runs in the background without a launcher icon. Plan a short setup session with the TV available for Android's debugging authorization prompts.

## Before you start

- Use a Strong SRT423 with product `HY4600_Strong`, Android TV 14 (API 34), primary ABI `armeabi-v7a`, the primary Android user and Bluetooth enabled. The installer checks these properties. Stop on a mismatch.
- Use macOS or Linux with a private local account. The installer refuses Windows because it cannot enforce equivalent private file permissions there. Avoid shared, synced or network-mounted directories. Do not run with sudo.
- The box needs a private IPv4 address on Wi-Fi or Ethernet. Home Assistant must be able to reach it on TCP 6053. Find the box's LAN address in its network settings or router. A DHCP reservation helps it stay consistent. Keep this port and all debugging ports off the internet.
- Obtain the complete signed release package from a trusted source. Check any independently published checksum or signature before opening it. Extract into a new directory. You should see `ble-proxy.apk`, `SHA256SUMS`, `README.md`, `LICENSE`, `DEVICES.md` and `devices/`. Keep the files together. The installer checks every listed file and requires the APK entry. A checksum distributed with a modified archive cannot establish its origin.

## 1. Prepare the computer

Install [Node.js](https://nodejs.org/en/download) 26 or newer. Download [Android SDK Platform-Tools](https://developer.android.com/tools/releases/platform-tools) for your computer and extract it. The commands below assume the extracted tools directory is `$HOME/Downloads/platform-tools`. Adjust both example paths to match your files. Use the same terminal for the remaining commands.

```sh
export PATH="$HOME/Downloads/platform-tools:$PATH"
node --version
adb version
cd "$HOME/Downloads/ble-proxy"
node devices/strong-srt423.mjs --help
```

No npm packages or Android Studio are required. If a command is missing, fix the installation or PATH before continuing.

## 2. Authorize one ADB connection

On the box, open Settings and find **About** under System or Device Preferences. Select **Android TV OS build** seven times if developer options are hidden. Open **Developer options**. Menu names and available transports vary by firmware. Choose one connection method. Only authorize a computer you control.

### Wireless debugging with pairing

Use this method if the box offers **Wireless debugging** and **Pair device with pairing code**. Put both devices on the same trusted network. Read the pairing endpoint from the pairing dialog. Replace the example words in quotes. Run the first command and enter the code only at ADB's prompt.

```sh
adb pair 'BOX_IP:PAIRING_PORT'
```

Return to the main Wireless debugging page for the connection endpoint. The connection port can differ from the pairing port.

```sh
adb connect 'BOX_IP:CONNECTION_PORT'
adb devices -l
```

Some builds offer only legacy network debugging. It can expose the one-time key on the network even when later ESPHome traffic is encrypted. Use a protected, isolated transport or choose USB. Do not enable a public ADB listener.

### USB debugging

Use this method only if the firmware and a documented USB device port support ADB. Enable **USB debugging**, connect a suitable data cable and accept the authorization prompt after checking the computer's fingerprint. Never join two USB host ports with a passive cable.

```sh
adb devices -l
```

For either method, find the row for this box with state `device`. If it says `unauthorized`, approve the prompt. If it says `offline`, check the connection and reconnect. If there is no usable transport, stop. See the [Android ADB guide](https://developer.android.com/tools/adb). Keep the device list private.

## 3. Check the target

Replace the quoted text with the exact first column from that row. Keep the quotes. A wireless serial may include a port. Use the LAN address alone later in Home Assistant.

```sh
SERIAL='REPLACE_WITH_EXACT_ADB_SERIAL'
node devices/strong-srt423.mjs check --serial "$SERIAL"
```

Expect checksum verification, a Strong match and the installation state. Check makes no installation or settings changes. If the proxy is already installed, skip first installation and use the maintenance commands below. The installer never selects a default device.

## 4. Install once and save the key

The box generates one random key and returns it once. Choose a local private directory outside the package and all Git checkouts. Use a distinct directory for each box. The next commands assume a new directory. Stop if it already exists and check what is in it.

```sh
umask 077
KEY_DIR="$HOME/.strong-srt423-private"
mkdir -m 700 "$KEY_DIR"
node devices/strong-srt423.mjs install --serial "$SERIAL" --key-file "$KEY_DIR/pairing.key"
```

The installer reserves a new owner-only file, installs without replacing another copy, grants Bluetooth scanning, receives the key through a private ADB pipe, saves it and starts the foreground service. It never prints the key. It rejects symlinked directories and existing files. Use an absolute, physical path if your home directory is a link.

Look for `enabled=true state=listening`. An initial `subscribed=false` is expected. Keep a protected backup of the key in a password manager. Never paste the key into a terminal, command argument, support request or screenshot. Never run the raw provisioning command by hand.

## 5. Pair with Home Assistant

1. Open **Settings → Devices & services → Add integration** in Home Assistant and select **ESPHome**. See the [ESPHome integration guide](https://www.home-assistant.io/integrations/esphome/).
2. Enter the box's private LAN IP address as the host and `6053` as the port. Discovery is manual. The integration probes for encryption before asking for the key.
3. In a private desktop session, open `pairing.key` from the directory above with a trusted local editor. Paste its single 44-character value into the encryption key field. Preserve the final equals sign. Close the file without saving, clear the clipboard and avoid clipboard history or synchronization.
4. Finish setup and check that the integration connects. Keep the Bluetooth integration enabled. Configure the relevant Xiaomi BLE integration separately if needed. The proxy forwards advertisements and creates no sensor entities of its own.

## 6. Verify delivery

```sh
node devices/strong-srt423.mjs status --serial "$SERIAL"
```

Expect `enabled=true state=listening subscribed=true`. Run the same command again after a normal sensor broadcast interval. A rising `sent` count means the proxy wrote advertisements to its client. The counter resets with the process. The two elapsed times are milliseconds since boot. Confirm fresh values and the scanner source in Home Assistant to establish end-to-end delivery. Check standby and resume separately when convenient. A sleeping box can lose ADB connectivity independently of Bluetooth.

After setup disconnect a wireless session with `adb disconnect "$SERIAL"` or unplug USB. Disable debugging on the box when finished. The proxy does not require ADB to run. Reauthorize and set SERIAL again for maintenance.

## Keep the box on in standby

The proxy runs while the box sleeps. It stops when the box shuts down, and starts again after the next boot. An app cannot prevent a shutdown or change the standby mode. `check` and `status` read two settings and warn about them without changing them:

- **Standby mode:** the firmware property `persist.sys.standby.mode` must be `0` (sleep). With `1`, or without a value, standby shuts the box down. Look for the standby mode in the energy saver settings on the box. ADB cannot change it. Check again after a factory reset or firmware update.
- **Holding the power button:** by default this offers to shut the box down. To make it sleep instead, run the command below. To undo it, use `settings delete global power_button_long_press`.

```sh
adb -s "$SERIAL" shell settings put global power_button_long_press 0
```

Power off in Android's power menu still shuts the box down.

## Optional active GATT

Stay in passive mode if advertisements provide the readings you need. **Active mode gives the holder of the ESPHome key permission to read and write nearby eligible Bluetooth devices.** It also forwards a wider range of advertisements. Use it only with a trusted Home Assistant installation, on a private network and around peripherals you are authorized to operate. There is no per-device allowlist or read-only switch. Integrations can initiate writes automatically, including clock synchronization.

Use the 1.0.0 installer and app. If upgrading from an earlier build, follow the update instructions below first. Keep the existing ESPHome entry and key. Reconnect ADB and set the serial as in steps 2 and 3. Allow a brief interruption in sensor forwarding.

```sh
node devices/strong-srt423.mjs active --serial "$SERIAL"
node devices/strong-srt423.mjs status --serial "$SERIAL"
```

Expect `mode=active connectGranted=true`. The installer stops a running proxy, grants the additional Bluetooth connection permission, switches mode and restarts it. A disabled proxy stays disabled until you run `enable`. The setting persists across restarts. Wait for Home Assistant to reconnect and for a fresh connectable advertisement. Only one peripheral can be connected at a time. If the integration still shows no connection slots, reload the ESPHome entry and check its Bluetooth diagnostics.

Verify a supported read through the peripheral's Home Assistant integration. Check the proxy source if multiple adapters are available. The advertisement count alone cannot confirm a GATT operation. No test write is necessary. Do not approve Android pairing prompts. The proxy excludes bonded devices and does not implement peripheral pairing.

To return to advertisement-only operation and revoke the connection permission, run both commands below. Disabling the service alone retains the selected mode.

```sh
node devices/strong-srt423.mjs passive --serial "$SERIAL"
node devices/strong-srt423.mjs status --serial "$SERIAL"
```

Expect `mode=passive connectGranted=false`. If a switch fails, check status first. Restore passive mode before enabling a stopped service. Disconnect ADB and turn off debugging after maintenance.

## Maintenance and removal

Run these commands from a complete package, with the intended serial set. Use only the command you need.

**Update** from a freshly extracted, trusted release signed with the same key. This preserves application data, pairing and the enabled or disabled setting. The connection may drop briefly. Check status and sensor reception again.

```sh
node devices/strong-srt423.mjs update --serial "$SERIAL"
```

**Disable** to stop forwarding and boot startup while keeping the key.

```sh
node devices/strong-srt423.mjs disable --serial "$SERIAL"
```

**Enable** to resume a paired installation, including after a failed service start.

```sh
node devices/strong-srt423.mjs enable --serial "$SERIAL"
```

**Remove permanently** only if you intend to lose the device-side pairing. Check whether any sensors depend on this scanner. Disable it, remove only its ESPHome entry from Home Assistant and uninstall Android BLE Proxy under Android Settings → Apps. This erases the app's key. Remove the private backup when no longer needed. Reinstallation needs a new pairing. The installer has no reset or uninstall operation.

## If something goes wrong

| Symptom | Action |
| --- | --- |
| Checksum failure or missing APK | Stop and obtain a fresh, complete archive. Never replace the checksums to bypass this check. |
| Device or firmware mismatch | Verify the serial and model. Report untested firmware separately. |
| APK rejected | Check signing identity, available storage, Android version and downgrade restrictions. Keep application data intact. |
| Installation interrupted or key file empty | Preserve the file and application data. Run status. The key may have been issued even if the transfer failed. Re-running install leaves an existing installation untouched. An empty file cannot be used for pairing. Check your backup and seek help before deciding on a fresh setup. |
| Key saved but service stopped | Run enable. If the status shows a network retry, check the private IPv4 connection and allow at least ten seconds for another bind attempt. |
| Connection error or key rejected | Check host, port, firewall, the original private key and the installed build. Only one client can connect. Never clear data as a troubleshooting shortcut. |
| Subscribed but no new values | Check Bluetooth, sensor range and broadcast format. Allow time for normal sensor updates. Verify the scanner source and sensor integration in Home Assistant. |
| Active connection unavailable | Check both mode and permission, subscription, a recent connectable advertisement and the single connection slot. Close other clients of the peripheral. Bonded, already connected and recognized input devices are excluded. |
| Read, write or notification fails | Check the peripheral's supported services, permissions and range. A timeout ends the link. Wait for another advertisement. If behavior is unexpected, return to passive mode. |

## Evidence and limits

The experimental 0.1.0 app delivered sensor updates over encrypted ESPHome to Home Assistant 2026.12.3 on one Android TV 14 Strong SRT423 in standby. An in-place update to 0.2.0 preserved the encrypted pairing. With active mode enabled, the same Home Assistant version read a Xiaomi LYWSD02 and set its clock while the box remained in standby. An earlier probe observed BLE while awake. In a follow-up test with HDMI disconnected, forwarding continued through short standby cycles. After a normal reboot the service restarted, the encrypted client reconnected, the sent counter advanced and a Home Assistant GATT read succeeded. The standalone installer has mock ADB coverage. The signed 1.0.0 package, first-use setup, other firmware, deep sleep, long-term uptime, physical remote operation and audible output remain unverified.

Passive mode forwards legacy FE95 advertisements. Active mode adds other legacy advertisements and one GATT link. Nearby matching broadcasts contain radio identifiers and may include names and sensor data. The proxy requests no wake lock. Android chooses radio scan behavior and can restrict background work. The app attempts to restart on normal boot and reconnect after a network change.

To contribute a device report, include the model, public firmware version, Android version, ABI, app and Home Assistant versions, and results for awake reception, standby duration, resume, remote, audio and sensor delivery. Include failures and mark untested items. Omit keys, addresses, serial numbers, personal sensor details, logs, screenshots and packet captures. Use the project's device report form for compatibility feedback and a private channel for security issues.
