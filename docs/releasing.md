# Preparing an Android TV BLE Proxy release

Version 1.0.0 (Android version code 3) is the first public release. Follow the
[maintainer checklist](../MAINTAINERS.md) for device evidence, history review,
visibility and publication approval. CI stops at a draft.

## Rehearse

Push to `main`, `feature/next-*` or a tag matching `v*.*.*`, or run **APK release** manually.
Manual runs always rehearse, even from a tag. Use a reviewed workflow revision.
The rehearsal has read-only repository access, no release environment or signing
secrets. Its disposable signer produces `ble-proxy-test.apk`.
The runner tests packaging as `ble-proxy-NON-RELEASE.zip` and discards both.
Inside the ZIP the installer still expects `ble-proxy.apk`. Never distribute a
rehearsal or use it for an in-place update.

The Linux runner uses JDK 21, Node 26, Go 1.27.x, Android platform 35,
build-tools 35.0.1 and NDK 28.2.13676358. Run these lightweight checks from
the repository root with Node 26, zip, unzip and actionlint available.

```text
node ci/release.mjs check
node --test tests/release.test.mjs
node --test tests/installer.test.mjs
actionlint .github/workflows/release.yml
```

The packaging tests use synthetic APKs and installer files. The workflow needs
the real installer, its guide and its tests. It checks all three pinned ESPHome
versions with the existing protobuf fixtures. Update both workflows together
after reviewing a protocol change.

## Offline signing

Only a push to `main` uploads the unsigned, aligned APK after checks and
rehearsal succeed. The one-day artifact `unsigned-ble-<commit SHA>` contains
only `aligned.apk`. Manual runs, feature branches and tags skip that upload.
Anyone with artifact access may download it. Keep signing credentials offline.

Verify the workflow revision, source commit and artifact digest before signing.
Use the approved signing identity on a trusted machine. Verify the signed APK
and pinned certificate, then place it at `.local/out/ble-proxy.apk` in a clean
checkout of that same commit and run `node ci/package.mjs release`. Inspect the
assets and checksums as described below. Offline signing does not create a
GitHub release or change the protected tag workflow.

## Configure before tagging

1. Protect `main` and require review of workflow, build and dependency changes.
   Restrict creation of `v*` tags to release maintainers and prevent updates
   and deletion. A tag can supply workflow code, so these controls must exist
   independently of the workflow.
2. Create the GitHub environment `release`. Allow only release tags, exclude
   branches, require independent approval and disallow bypass. If these
   protections are unavailable, keep CI signing disabled and use offline signing.
3. In that environment alone, configure `RELEASE_KEYSTORE_BASE64` with the
   base64 encoding of a dedicated single-key PKCS#12 store and
   `RELEASE_PASSWORD` with its single-line store and key password. Keep a
   recoverable offline backup. Never put signing material in the checkout.
4. Set the environment variable `RELEASE_CERT_SHA256` to the independently
   verified signing certificate SHA-256 digest, 64 hex digits without separators.
   Preserve this identity for upgrades. The signing helper uses a private
   runner temporary directory, removes the files even on build failure and
   checks the APK signer before packaging.

## Prepare and inspect the draft

Verify the manifest version name and increasing version code. Check the
DeviceInfo field 9 string in Wire.java matches. Review the exact tree
and create a fresh protected tag such as `v1.0.0` at the approved tip of
`main`. Only a tag creation push can request signing. Before environment
approval, verify the run, tag, workflow revision and commit. Keep the tip
unchanged until signing starts.

The signing job builds with `tools/build.mjs --sign-dir` and stages three files
in a one-day Actions artifact. Account for artifact visibility before approval.
Only the draft job has contents write access. It checks the asset hashes and
remote tag commit before running `gh release create --verify-tag --draft`.
Inspect any partial draft after a failure before retrying. Never move a tag.

Download all three draft assets into a clean directory. Run
`sha256sum --check SHA256SUMS` to verify `ble-proxy.apk` and `ble-proxy.zip`.
Extract the ZIP into a separate empty directory and repeat the command there
to verify every payload file. Neither checksum file lists itself. Compare
the two APKs and verify the certificate independently with
`apksigner verify --print-certs ble-proxy.apk`. Review the
[device guide](../devices/strong-srt423.md), licensing and release notes.
Record candidate results and obtain separate approval before manual publication.
