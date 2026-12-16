#!/bin/sh
# Optional: rebuild the contract with stellar CLI 30.0.1 and compare with the committed wasm/SHA256SUMS.
# Reproducibility is best effort and is reported, not assumed.
set -e
cd "$(dirname "$0")/.."
# Toolchain: rust-toolchain.toml (pinned 1.100.1) unless RUSTUP_TOOLCHAIN is set by the caller.
stellar contract build
built=$(sha256sum target/wasm32v1-none/release/hold_capture.wasm | cut -d' ' -f1)
want=$(cut -d' ' -f1 wasm/SHA256SUMS)
echo "built     $built"
echo "committed $want"
if [ "$built" = "$want" ]; then echo "wasm-check: identical"; else echo "wasm-check: DIFFERENT (report it; the demo always uses the committed file)"; exit 1; fi
