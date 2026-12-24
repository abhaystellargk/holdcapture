// A Stellar account can have one transaction in flight, so throughput is limited by the number of sending accounts.
// Each lane is a client that sends from its own account. Work runs in the least busy lane; calls with the same key
// (the same payment) stay in order whatever lane they use, because a capture and a void of one hold must not race.
export class Lanes {
  /** clients: at least one. The first is the main lane, the operator's own account. */
  constructor(clients) {
    this.lanes = clients.map((client) => ({ client, waiting: 0, tail: Promise.resolve() }));
    this.byKey = new Map();
  }

  /** Runs fn(client) in turn. key: calls that must stay in order. main: use the operator's own account. */
  run(fn, { key, main = false } = {}) {
    const start = () => {
      const lane = main ? this.lanes[0] : this.lanes.reduce((a, b) => (b.waiting < a.waiting ? b : a));
      lane.waiting++;
      const result = lane.tail.then(() => fn(lane.client));
      lane.tail = result.then(() => {}, () => {}).then(() => { lane.waiting--; });
      return result;
    };
    if (key === undefined) return start();
    const result = (this.byKey.get(key) || Promise.resolve()).then(start);
    const done = result.then(() => {}, () => {}).then(() => { if (this.byKey.get(key) === done) this.byKey.delete(key); });
    this.byKey.set(key, done);
    return result;
  }
}

/** Order key of a payment, from its PaymentInfo as JSON. The salt is compared as a number: "01" and "1" are the same payment. */
export function paymentKey(info) {
  if (!info || typeof info !== 'object') return undefined;
  try {
    return String(info.payer) + '|' + BigInt(info.salt);
  } catch {
    return undefined; // malformed: refused before anything is sent
  }
}
