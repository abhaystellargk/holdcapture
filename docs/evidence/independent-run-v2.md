# Independent judge-path run after the FeeAcc merge (QA #21, partial), 16 Dec 2026 22:53-22:57 MUT

Clean clone of commit 60a9872 (WASM 7dbd2d5e...4624) into /tmp/judge3-7pyg. PATH held only symlinks to node, npm and git; HOME was a fresh empty directory. cargo, rustc, rustup, stellar and npx: not found. Node v24.22.3, npm 11.21.1. Steps followed only README "How to run". No edits were needed.

| step | exit | result |
|---|---|---|
| git clone | 0 | commit 60a9872 |
| npm ci | 0 | added 41 packages |
| DEMO_OFFLINE=1 node demo.mjs | 0 | Node tests 14/14; Rust tests skipped (cargo not found); OFFLINE RESULT: PASS |
| node demo.mjs (run 1) | 0 | PASS, contract CD6AVVAJLWKF27MFR3IUO4XACM63TFPT6RKAVXPHNDAPKSW42NBXK4CC, 2 m 13 s (demo-run-7.txt) |
| node demo.mjs (run 2) | 0 | PASS, contract CDV6IZVRIACVKWHM7SJKPO4B3WBPG27WHON42MBPCD5JWYSDUA3S52LH, 2 m 15 s (demo-run-8.txt) |

Not tried on Windows (no Windows machine). The earlier pre-merge run is in independent-run.md.

## Transcript
~~~
# Independent judge-path run after the FeeAcc merge: clean clone, PATH holds only node/npm/git; fresh HOME
started 2026-12-16 22:53:00 +04   workdir /tmp/judge3-7pyg
PATH=/tmp/judge3-7pyg/bin -> node npm git
cargo: not found
rustc: not found
rustup: not found
stellar: not found
npx: not found
node v24.22.3  npm 11.21.1
$ git clone /workspace/stellar-hack holdcapture && cd holdcapture
commit 60a9872
$ npm ci
npm ci exit 0
added 41 packages in 2s
$ DEMO_OFFLINE=1 node demo.mjs
exit 0
DEMO_OFFLINE=1: no network. Running the Node tests (cargo not found, Rust tests skipped).
ℹ tests 14
ℹ pass 14
ℹ fail 0
OFFLINE RESULT: PASS
$ node demo.mjs   (run 1)  start 22:53:04
exit 0  end 22:55:17
  contract CD6AVVAJLWKF27MFR3IUO4XACM63TFPT6RKAVXPHNDAPKSW42NBXK4CC  https://stellar.expert/explorer/testnet/contract/CD6AVVAJLWKF27MFR3IUO4XACM63TFPT6RKAVXPHNDAPKSW42NBXK4CC
Deploy cost (one-off, paid by the deployer; includes rent to keep code + instance live ~31 days): 0.0268912 XLM
RESULT: PASS (all balances, attacks, fee bars and invariants as expected)
$ node demo.mjs   (run 2)  start 22:55:17
exit 0  end 22:57:32
  contract CDV6IZVRIACVKWHM7SJKPO4B3WBPG27WHON42MBPCD5JWYSDUA3S52LH  https://stellar.expert/explorer/testnet/contract/CDV6IZVRIACVKWHM7SJKPO4B3WBPG27WHON42MBPCD5JWYSDUA3S52LH
Deploy cost (one-off, paid by the deployer; includes rent to keep code + instance live ~31 days): 0.0268628 XLM
RESULT: PASS (all balances, attacks, fee bars and invariants as expected)
finished 2026-12-16 22:57:32 +04
~~~
## Offline output
~~~
DEMO_OFFLINE=1: no network. Running the Node tests (cargo not found, Rust tests skipped).
✔ committed WASM matches wasm/SHA256SUMS (1.983855ms)
✔ a tampered WASM is refused (1.047014ms)
✔ code ledger key is built from the hash (0.866196ms)
✔ toUnits parses decimals exactly (no floats) (1.015343ms)
✔ toUnits rejects bad input (0.304851ms)
✔ fromUnits formats with at least two decimals (0.23202ms)
✔ round trip (1.275477ms)
✔ links and table (0.420729ms)
✔ spec exposes every public function from SPEC section 5 (1.100353ms)
✔ error table maps codes 1..21 to names and the doc messages the SDK returns (0.529918ms)
✔ accepts exactly authorize -> token.transfer(payer, contract, amount) (3.98976ms)
✔ flags a different amount, recipient, token, signer or extra call (2.81473ms)
✔ signOwnEntries refuses when the required signer set differs from the offered keys (1.948183ms)
✔ signOwnEntries signs only the offered address and checks nothing is left (0.968627ms)
ℹ tests 14
ℹ suites 0
ℹ pass 14
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 504.157194
OFFLINE RESULT: PASS
~~~
