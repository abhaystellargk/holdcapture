#!/usr/bin/env node
// Secret scan over the working tree AND every commit in history. Exit 1 if anything is found.
// Looks for valid Stellar secret seeds (S..., checksum-verified), PEM private keys, and bot/API tokens.
import { spawnSync } from 'node:child_process';
import { StrKey } from '@stellar/stellar-sdk';

const PATTERNS = [
  { name: 'stellar secret seed', re: 'S[A-Z2-7]{55}', verify: (m) => StrKey.isValidEd25519SecretSeed(m) },
  { name: 'PEM private key', re: '-----BEGIN [A-Z ]*PRIVATE KEY-----' },
  { name: 'telegram bot token', re: '[0-9]{8,10}:AA[A-Za-z0-9_-]{33}' },
  { name: 'github token', re: 'gh[pousr]_[A-Za-z0-9]{36}' },
  { name: 'aws access key', re: 'AKIA[0-9A-Z]{16}' },
];

function git(args) {
  const r = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 268435456 });
  if (r.error) throw r.error;
  return r;
}

const revs = git(['rev-list', '--all']).stdout.split('\n').filter(Boolean);
const targets = [null, ...revs]; // null = working tree (tracked + untracked, not ignored)
const hits = new Map();
for (const p of PATTERNS) {
  for (const rev of targets) {
    const args = ['grep', '-I', '-n', '-o'];
    if (!rev) args.push('--untracked');
    args.push('-E', '-e', p.re);
    if (rev) args.push(rev);
    args.push('--', '.', ':!package-lock.json', ':!web/bindings/package-lock.json');
    const res = git(args);
    if (res.status > 1) throw new Error('git grep failed: ' + res.stderr);
    const out = res.stdout;
    for (const line of out.split('\n').filter(Boolean)) {
      const m = line.match(new RegExp(p.re));
      if (!m || (p.verify && !p.verify(m[0]))) continue;
      const where = line.slice(0, line.length - m[0].length - 1);
      hits.set(p.name + ' @ ' + where, true);
    }
  }
}
console.log('secret scan: ' + PATTERNS.length + ' patterns x (working tree + ' + revs.length + ' commits)');
if (hits.size) {
  for (const h of hits.keys()) console.log('  FOUND ' + h);
  process.exit(1);
}
console.log('secret scan: clean');
