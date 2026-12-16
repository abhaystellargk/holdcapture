# Independent judge-path run (QA #21, partial), 16 Dec 2026 22:40-22:44 MUT

Clean clone of commit 13fbe8b into /tmp/judge2-sxZH, PATH holding only symlinks to node, npm, npx and git, fresh empty HOME. cargo, rustc, rustup, stellar: not found. Node v24.22.3, npm 11.21.1. Steps followed only README "How to run".

| step | exit | result |
|---|---|---|
| git clone | 0 | commit 13fbe8b |
| npm ci | 0 | added 41 packages |
| DEMO_OFFLINE=1 node demo.mjs | 0 | Node tests 14/14; Rust tests skipped (cargo not found); OFFLINE RESULT: PASS |
| node demo.mjs (run 1) | 0 | RESULT: PASS, contract CDPD77D46DOSJ4BMTBN2A6FVKR4NT5TOECZCRJIBPFDMBX7VIYNHGWQZ, ~2 m 10 s (demo-run-3.txt) |
| node demo.mjs (run 2) | 0 | RESULT: PASS, contract CCRY4QVN6I6C2WRS6KHHLTJRDYVKNQKYEW5STACPHGU4IS344OUDUBEZ, ~2 m 10 s (demo-run-4.txt) |

No edits were needed. A first attempt (/tmp/judge-CTpu, PATH=/usr/local/bin:/usr/bin:/bin) still had a system cargo 1.85.1 in /usr/bin; it exposed that offline mode failed when cargo was present but crates were not cached, fixed in 13fbe8b. Not tried on Windows (no Windows machine).

## Raw transcript (harness's own date/ls/grep were absent from the stripped PATH, so those lines show errors)
~~~
# Independent judge-path run: clean clone, PATH holds only node/npm/npx/git; fresh HOME
--: line 7: date: command not found
started 
--: line 8: ls: command not found
--: line 8: tr: command not found
PATH=/tmp/judge2-sxZH/bin -> 
cargo: not found
rustc: not found
stellar: not found
rustup: not found
node v24.22.3  npm 11.21.1
$ git clone /workspace/stellar-hack holdcapture && cd holdcapture
commit 13fbe8b
$ npm ci
npm ci exit 0
--: line 14: grep: command not found
$ DEMO_OFFLINE=1 node demo.mjs
exit 0
--: line 15: grep: command not found
$ node demo.mjs   (run 1)
exit 0
--: line 18: grep: command not found
$ node demo.mjs   (run 2)
exit 0
--: line 18: grep: command not found
--: line 20: date: command not found
finished 
workdir /tmp/judge2-sxZH
~~~
## Offline output
~~~
DEMO_OFFLINE=1: no network. Running the Node tests (cargo not found, Rust tests skipped).
✔ committed WASM matches wasm/SHA256SUMS (2.526195ms)
✔ a tampered WASM is refused (2.017804ms)
✔ code ledger key is built from the hash (1.48134ms)
✔ toUnits parses decimals exactly (no floats) (1.029931ms)
✔ toUnits rejects bad input (0.317619ms)
✔ fromUnits formats with at least two decimals (0.242432ms)
✔ round trip (1.039533ms)
✔ links and table (0.431077ms)
✔ spec exposes every public function from SPEC section 5 (0.815706ms)
✔ error table maps codes 1..21 to names and the doc messages the SDK returns (0.44054ms)
✔ accepts exactly authorize -> token.transfer(payer, contract, amount) (4.064468ms)
✔ flags a different amount, recipient, token, signer or extra call (3.482253ms)
✔ signOwnEntries refuses when the required signer set differs from the offered keys (2.221355ms)
✔ signOwnEntries signs only the offered address and checks nothing is left (1.219274ms)
ℹ tests 14
ℹ suites 0
ℹ pass 14
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 477.328981
OFFLINE RESULT: PASS
~~~
