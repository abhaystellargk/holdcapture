// Unit tests for the explorer's pure event reducer (web/src/reducer.js). Run: node --test client/
import test from 'node:test';
import assert from 'node:assert/strict';
import { reduce, statusOf, sceneOf, sceneTitle, displayOrder, units, isContractId } from '../web/src/reducer.js';

const ev = (type, id, amount, ledger, txHash, extra = {}) => ({ type, id, amount: BigInt(amount), ledger, txHash, ...extra });

test('authorize -> capture part -> void rest gives "captured, rest voided" and zero capturable', () => {
  const [p] = reduce([
    ev('released', 'aa', 30_000_000, 12, 't3'),
    ev('authorized', 'aa', 50_000_000, 10, 't1'),
    ev('captured', 'aa', 20_000_000, 11, 't2', { fee: 200_000n }),
  ]);
  assert.equal(p.held, 50_000_000n);
  assert.equal(p.captured, 20_000_000n);
  assert.equal(p.fees, 200_000n);
  assert.equal(p.capturable, 0n);
  assert.equal(p.status, 'captured, rest voided');
  assert.deepEqual(p.txs, ['t1', 't2', 't3']);
});

test('payer reclaim after expiry is reported as reclaimed by payer', () => {
  const [p] = reduce([ev('authorized', 'bb', 10, 1, 'a'), ev('released', 'bb', 10, 2, 'b', { byPayer: true })]);
  assert.equal(p.status, 'reclaimed by payer');
});

test('partial and full refunds', () => {
  const base = [ev('authorized', 'cc', 100, 1, 'a'), ev('captured', 'cc', 100, 2, 'b', { fee: 1n })];
  assert.equal(reduce([...base, ev('refunded', 'cc', 40, 3, 'c')])[0].status, 'captured, partly refunded');
  assert.equal(reduce([...base, ev('refunded', 'cc', 100, 3, 'c')])[0].status, 'fully refunded');
  assert.equal(reduce([...base, ev('refunded', 'cc', 40, 3, 'c')])[0].refundable, 60n);
});

test('open holds and multiple payments are kept apart and ordered by first ledger', () => {
  const list = reduce([ev('authorized', 'late', 5, 20, 'x'), ev('authorized', 'early', 7, 3, 'y'), ev('captured', 'early', 2, 4, 'z', { fee: 0n })]);
  assert.deepEqual(list.map((p) => p.id), ['early', 'late']);
  assert.equal(list[0].status, 'partly captured, still held');
  assert.equal(list[0].capturable, 5n);
  assert.equal(list[1].status, 'held');
  assert.equal(statusOf({ capturable: 0n, captured: 3n, released: 0n, refunded: 0n }), 'captured');
});

test('unknown event types are ignored', () => {
  const [p] = reduce([ev('authorized', 'dd', 9, 1, 'a'), ev('transfer', 'dd', 9, 1, 'a')]);
  assert.equal(p.timeline.length, 1);
});

test('scenes: a payment touched by scenes A and B gets both names; unknown gets "Payment n"', () => {
  const p = { txs: ['h1', 'h2', 'h3'] };
  const s = sceneOf(p, [{ scene: 'A', hash: 'h1' }, { scene: 'A', hash: 'h2' }, { scene: 'B', hash: 'h3' }]);
  assert.deepEqual(s, ['A', 'B']);
  assert.equal(sceneTitle(s, 1), 'Scene A: hotel hold + Scene B: refund');
  assert.equal(sceneTitle(sceneOf(p, []), 7), 'Payment 7');
});

test('display order: own payments first, then the demo scenes, then the others, newest first', () => {
  const list = reduce([1, 2, 3, 4, 5, 6].map((n) => ev('authorized', 'p' + n, 5, n, 'h' + n)));
  const txs = [{ scene: 'A', hash: 'h1' }, { scene: 'C', hash: 'h2' }];
  const order = (mine) => displayOrder(list, txs, new Set(mine)).map((x) => x.p.id + '#' + x.n);
  assert.deepEqual(order([]), ['p1#1', 'p2#2', 'p6#6', 'p5#5', 'p4#4', 'p3#3']);
  assert.deepEqual(order(['h3', 'h5']), ['p5#5', 'p3#3', 'p1#1', 'p2#2', 'p6#6', 'p4#4']);
  assert.equal(displayOrder([], txs, new Set()).length, 0);
});

test('units formatting and contract ID check', () => {
  assert.equal(units(50_000_000n), '5.00');
  assert.equal(units(1_370_000n), '0.137');
  assert.equal(units(1n), '0.0000001');
  assert.equal(units(-25_000_000n), '-2.50');
  assert.ok(isContractId('CCXTPBCEDNYTA6LKAC7VJYFGICNNBQQFCZSZ6B5NRAU7BPMX43J7KAQB'));
  assert.ok(!isContractId('GCXTPBCEDNYTA6LKAC7VJYFGICNNBQQFCZSZ6B5NRAU7BPMX43J7KAQB'));
  assert.ok(!isContractId('C123'));
});
