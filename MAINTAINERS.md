# Maintenance and release policy

## Interoperability

Start with the latest stable ESPHome release. Target the newest patch of each of the last three stable monthly series. Skip prereleases. Track the explicit tested versions in CI. A passing schema check is one piece of evidence. Validate the Android implementation with a compatible client and record end-to-end Home Assistant results separately.

On a new upstream version, compare it with the existing matrix. Keep the existing entries while investigating failures. Record the affected message or behaviour, reproduce the problem and decide whether to fix it, defer the new version or retire an older series. Document the decision and any migration steps before editing the matrix. Require maintainer review even for a routine rotation.

## Adding a device

Use one guide per model in the devices directory. Use a lowercase manufacturer and model slug separated by hyphens. Link the guide from DEVICES.md and give it a matching installer when the model has a verified install path. Include the guide and installer in the release archive and test them from a clean extraction.

Record the exact model and firmware, Android API level, supported app ABIs and prerequisites. Give copyable commands for a new installation, status checks, pairing, upgrades and removal. Explain any screen or power changes before the relevant command. Document which results came from a real device and which remain untested. Include reproduction steps for failures without sharing device identifiers or pairing material.

## Version 1.0.0 acceptance

- [ ] Follow the Strong guide from a clean download. Verify checksums and signing identity before installation.
- [ ] Confirm an incorrect device, a missing serial and a damaged download fail before any device change.
- [ ] Pair with Home Assistant and confirm the scanner source for a real sensor reading.
- [ ] Confirm readings in standby, after waking, after a network interruption and after reboot without re-pairing.
- [ ] Verify playback, audio and remote operation with the relay enabled.
- [ ] Test an in-place update with the same signing identity. Confirm the original Home Assistant entry continues receiving data.
- [ ] Verify the release archive, standalone APK, checksums and notices against the exact approved source tree.

## First public release

- Verify the signed candidate on a real device and document app, firmware, Home Assistant and protocol test versions. Check sensor delivery, standby, resume and remote control.
- Review licensing, notices, attribution and security contacts. Audit tracked files, Git metadata, issues, pull requests, Actions logs and artifacts for private material. Never publish signing keys or private captures.
- Obtain maintainer approval for the exact release tree. Preserve a verified private backup outside the repository before rewriting history.
- Create a single root commit from the approved files. Compare tree IDs, test the exact snapshot and update the default branch with an explicit lease on the reviewed remote commit. Stop on any unexpected remote changes.
- Before changing visibility, review all remaining refs, tags, releases, forks, caches and repository metadata. Rewriting the default branch alone does not erase private history. Resolve any exposure risks first.
- Check a fresh clone for exactly one reachable commit and repeat CI. Confirm publication separately. Enable branch protection and private vulnerability reporting as available, check fork workflow permissions and publish the verified release with checksums.
