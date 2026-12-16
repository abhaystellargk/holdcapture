// x402 auth-capture on Stellar (draft): header names, base64-JSON codec and PaymentInfo <-> JSON.
export const HEADERS = {
  required: 'PAYMENT-REQUIRED', // 402 response from the resource server
  signature: 'PAYMENT-SIGNATURE', // client retry carrying the payment payload
  response: 'PAYMENT-RESPONSE', // settlement result on the successful response
};
export const X402_VERSION = 2;
export const SCHEME = 'auth-capture';
export const NETWORK = 'stellar:testnet';

export function encodeHeader(obj) {
  return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64');
}
export function decodeHeader(text) {
  if (typeof text !== 'string' || !text) throw new Error('missing header');
  return JSON.parse(Buffer.from(text, 'base64').toString('utf8'));
}

const BIG = ['max_amount', 'pre_approval_expiry', 'authorization_expiry', 'refund_expiry', 'salt'];
const NUM = ['min_fee_bps', 'max_fee_bps'];

/** PaymentInfo (bigints) -> JSON-safe object (decimal strings). */
export function infoToJson(info) {
  const o = { ...info };
  for (const k of BIG) o[k] = String(info[k]);
  o.fee_receiver = info.fee_receiver ?? null;
  return o;
}
/** JSON -> PaymentInfo with the exact field set the contract expects. Throws on unknown or missing fields. */
export function infoFromJson(j) {
  const keys = ['operator', 'payer', 'receiver', 'token', ...BIG, ...NUM, 'fee_receiver'];
  for (const k of Object.keys(j)) if (!keys.includes(k)) throw new Error('unknown PaymentInfo field ' + k);
  const o = {};
  for (const k of ['operator', 'payer', 'receiver', 'token']) {
    if (typeof j[k] !== 'string') throw new Error('PaymentInfo.' + k + ' must be an address string');
    o[k] = j[k];
  }
  for (const k of BIG) {
    if (!/^\d+$/.test(String(j[k]))) throw new Error('PaymentInfo.' + k + ' must be a non-negative integer string');
    o[k] = BigInt(j[k]);
  }
  for (const k of NUM) {
    if (!Number.isInteger(j[k])) throw new Error('PaymentInfo.' + k + ' must be an integer');
    o[k] = j[k];
  }
  o.fee_receiver = j.fee_receiver ?? undefined;
  return o;
}

/** JSON.stringify that writes bigints as strings. */
export function jsonSafe(v) {
  return JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x)));
}
