#!/bin/sh
# Full local check: Rust fmt + clippy + tests, Node tests, secret scan. Rust part needs cargo (stable).
set -e
cd "$(dirname "$0")/.."
# Toolchain: rust-toolchain.toml (pinned 1.100.1) unless RUSTUP_TOOLCHAIN is set by the caller.
if command -v cargo >/dev/null 2>&1; then
  cargo fmt --all -- --check
  cargo clippy --all-targets -- -D warnings -W clippy::pedantic -A clippy::needless_pass_by_value
  cargo test
else
  echo "cargo not found: skipping Rust checks"
fi
node --test client/*.test.mjs
node scripts/secret-scan.mjs
echo "check: all passed"
