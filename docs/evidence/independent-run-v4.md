# Independent judge-path run (QA #21, partial), 19 Dec 2026 07:57–08:00 MUT

Clean clone of commit `6ff7076` (WASM `7dbd2d5e…4624`) into a fresh `/tmp/judge5-GBVWub` directory.
- `env -i` with `PATH` holding only symlinks to `node`, `npm` and `git`, and `HOME` set to a fresh empty directory.
- `cargo`, `rustc`, `rustup`, `stellar` and `npx` were not on `PATH`.
- Node v24.24.0, npm 11.21.2.
- No edits were made to the clone.

| step | exit | result |
|---|---|---|
| `git clone` | 0 | commit `6ff7076` |
| `npm ci` | 0 | 41 packages installed in 2 s |
| `DEMO_OFFLINE=1 node demo.mjs` | 0 | Node tests 36/36; Rust tests skipped (cargo not found); `OFFLINE RESULT: PASS` (`offline-v4.txt`) |
| `node demo.mjs --token usdc --check-token` | 0 | Official testnet USDC SAC `CBIELTK6…XQDAMA`, symbol `USDC`, decimals `7`; `TOKEN CHECK: PASS` |
| `node demo.mjs --fast` | 0 | `RESULT: PASS`, scenes A–E, contract `CBRI5YVSYRTCUB3VSE7V6LTCLMMFOOGWPHHJC7XWMIT335WJSN4XVINV`, deploy cost `0.0366685 XLM` (code live), wall 132 s (`demo-run-15-cleanclone.txt`) |

Not tested on a different machine, Windows or macOS.
