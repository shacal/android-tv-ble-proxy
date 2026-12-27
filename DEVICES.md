# Device compatibility

Choose the guide for the exact model and firmware family. Each row links to one self-contained guide and a standalone installer. Run the installer from an extracted release package. The source checkout alone lacks the signed APK and release checksums.

| Device and guide | Installer | Tested build | Awake | Standby | Resume | Home Assistant | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [Strong SRT423](devices/strong-srt423.md) | [Node.js](devices/strong-srt423.mjs) | 0.1.0 and 0.2.0, Android TV 14, ARMv7 | Active forwarding observed | Passive delivery and active GATT verified | Subscription and forwarding resumed after standby and reboot | 2026.12.3, encrypted | Experimental |

The 0.1.0 test verified passive delivery. The 0.2.0 test verified Xiaomi LYWSD02 reads and clock writes in standby. The in-place update retained the encrypted Home Assistant pairing. These results cover one device configuration. The 1.0.0 release has no separate hardware verification yet.

**Experimental** means some end-to-end evidence exists and important checks remain open. **Supported** requires a named app and firmware version, encrypted Home Assistant pairing, sensor delivery awake and in standby, reconnection on resume, and checks for remote and audio interference. Compatibility can vary by firmware. Unlisted devices are untested.

## Add a device

Use the project's device report form for successes and failures. Give the model, public firmware version, Android API and ABI, proxy and Home Assistant versions, test durations and observations. Separate reception from confirmed delivery. Mark unknown results as untested. Omit keys, addresses, identifiers, packet data and identifiable logs.

For a new model, add its own `devices/<model>.md` with prerequisites, complete installation steps, verification, limitations, recovery and evidence. Keep its installer in one matching `devices/<model>.mjs` with model-specific checks and mock ADB tests. Add a row here when evidence is available. Do not relax another model's checks to make it fit.
