// Amount and link formatting. Amounts are always BigInt base units; never floats.
export const NETWORK = 'testnet';

/** Parse a decimal string ("63.20") into base units for a token with the given decimals. */
export function toUnits(text, decimals = 7) {
  const s = String(text).trim();
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error('not a non-negative decimal: ' + text);
  const [whole, frac = ''] = s.split('.');
  if (frac.length > decimals) throw new Error('too many decimals: ' + text);
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt((frac + '0'.repeat(decimals)).slice(0, decimals) || '0');
}

/** Format base units as a decimal string with at least 2 decimals ("62.568", "0.00", "-20.00"). */
export function fromUnits(units, decimals = 7) {
  const v = BigInt(units);
  const neg = v < 0n;
  const a = neg ? -v : v;
  const base = 10n ** BigInt(decimals);
  let frac = (a % base).toString().padStart(decimals, '0').replace(/0+$/, '');
  if (frac.length < 2) frac = frac.padEnd(2, '0');
  return (neg ? '-' : '') + (a / base).toString() + '.' + frac;
}

/** XLM stroops as "0.0115947 XLM". */
export function xlm(stroops) {
  return fromUnits(stroops, 7) + ' XLM';
}

export function txLink(hash, network = NETWORK) {
  return 'https://stellar.expert/explorer/' + network + '/tx/' + hash;
}

export function contractLink(id, network = NETWORK) {
  return 'https://stellar.expert/explorer/' + network + '/contract/' + id;
}

/** Fixed-width text table. rows: array of arrays of strings. */
export function table(header, rows) {
  const all = [header, ...rows].map((r) => r.map((c) => String(c)));
  const w = header.map((_, i) => Math.max(...all.map((r) => (r[i] || '').length)));
  const line = (r) => r.map((c, i) => c.padEnd(w[i])).join('  ');
  return [line(all[0]), w.map((n) => '-'.repeat(n)).join('  '), ...all.slice(1).map(line)].join('\n');
}
