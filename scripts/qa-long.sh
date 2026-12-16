#!/bin/bash
# Long QA layers with their exit codes recorded: 600 s fuzz and cargo-mutants. Usage: scripts/qa-long.sh <suffix>
# Writes docs/evidence/fuzz-<suffix>.txt and docs/evidence/mutants-<suffix>.txt.
set -u
set -o pipefail
cd "$(dirname "$0")/.."
# Mutants use rust-toolchain.toml (pinned 1.100.1) unless RUSTUP_TOOLCHAIN is set; fuzz uses nightly (below).
S=$1
# dirty prints "" if the working tree is clean, else " (+ uncommitted changes)"
if [ -z "$(git status --porcelain)" ]; then dirty() { :; }; else dirty() { echo " (+ uncommitted changes)"; }; fi
E=docs/evidence
C=$(git rev-parse --short HEAD)
{
  echo "# cargo +nightly fuzz run ops -- -max_total_time=600 ; commit $C$(dirty)"
  echo "# $(rustc +nightly --version)"
  echo "start $(date '+%Y-%m-%d %H:%M:%S %Z')"
  (cd fuzz && RUSTUP_TOOLCHAIN=nightly cargo fuzz run ops -- -max_total_time=600 2>&1 | grep -vE '^#[0-9]+ +(NEW|REDUCE|pulse)' | tail -40)
  rc=$?
  echo "exit $rc"
  echo "crash artifacts: $(ls fuzz/artifacts/ops 2>/dev/null | wc -l)"
  echo "end $(date '+%Y-%m-%d %H:%M:%S %Z')"
} > "$E/fuzz-$S.txt" 2>&1
{
  echo "# cargo mutants --timeout 400 -j 3 (cargo-mutants $(cargo mutants --version | cut -d' ' -f2)); commit $C$(dirty)"
  echo "start $(date '+%Y-%m-%d %H:%M:%S %Z')"
  cargo mutants --timeout 400 -j 3 2>&1 | tail -60
  rc=$?
  echo "exit $rc   (cargo-mutants: 0 = all caught/unviable, 2 = missed mutants, 3 = timeouts)"
  echo "end $(date '+%Y-%m-%d %H:%M:%S %Z')"
} > "$E/mutants-$S.txt" 2>&1
echo "qa-long done: $E/fuzz-$S.txt $E/mutants-$S.txt"
