# Independent judge-path run with Scene E (QA #21, partial), 16 Dec 2026 23:48–23:53 MUT

This was a clean clone of commit 7e86df2 (WASM 7dbd2d5e…4624) into /tmp/judge4-Wtlw, made with the script /workspace/stellar-hack-prep/judge4.sh (outside the repo).
- PATH held only symlinks to node, npm and git, and HOME was a fresh empty directory.
- cargo, rustc, rustup, stellar and npx were not found.
- Node v24.22.3, npm 11.21.1.
- Only the README "How to run" steps were followed. No edits were needed.

| step | exit | result |
|---|---|---|
| git clone | 0 | commit 7e86df2 |
| npm ci | 0 | |
| DEMO_OFFLINE=1 node demo.mjs | 0 | Node tests 32/32; Rust tests skipped (cargo not found); OFFLINE RESULT: PASS (offline-v3.txt) |
| node demo.mjs (run 1) | 0 | PASS, scenes A–E, contract CA6YW2RLS6GEQRQ4IO5CL564TSQGXEIBEFMQ3MHURJL5POMFATENJ5ON, deploy cost 0.0250 XLM (code live), 23:48:10–23:50:42, 152 s (demo-run-11.txt) |
| node demo.mjs (run 2) | 0 | PASS, scenes A–E, contract CCS3SWT6G5YLVRNLKFB7I2QSOJSS4YUYGDL4VLUAJMW3D2XCNBHSGKZA, deploy cost 0.0233 XLM, 23:50:42–23:53:11, 149 s (demo-run-12.txt) |

Glitch in the wrapper: the PATH had no coreutils, so the script's own uses of grep, tail and date failed inside the sandbox. Those were cosmetic.
The start, end and wall times above come from the output files' timestamps, and the results were read from the saved logs afterwards.
The demo itself needs only node.

This was not tried on a different machine, Windows or macOS.
