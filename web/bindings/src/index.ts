import { Buffer } from "buffer";
import { Address } from "@stellar/stellar-sdk";
import {
  AssembledTransaction,
  Client as ContractClient,
  ClientOptions as ContractClientOptions,
  MethodOptions,
  Result,
  Spec as ContractSpec,
} from "@stellar/stellar-sdk/contract";
import type {
  u32,
  i32,
  u64,
  i64,
  u128,
  i128,
  u256,
  i256,
  Option,
  Timepoint,
  Duration,
} from "@stellar/stellar-sdk/contract";
export * from "@stellar/stellar-sdk";
export * as contract from "@stellar/stellar-sdk/contract";
export * as rpc from "@stellar/stellar-sdk/rpc";

if (typeof window !== "undefined") {
  //@ts-ignore Buffer exists
  window.Buffer = window.Buffer || Buffer;
}




/**
 * Contract errors. Numbers are stable and never reused; the doc line is the JS error message.
 */
export const Errors = {
  /**
   * AlreadyCollected: this payment was already authorized (one collection per payment id)
   */
  1: {message:"AlreadyCollected"},
  /**
   * NotFound: no hold exists for this payment (check every PaymentInfo field)
   */
  2: {message:"NotFound"},
  /**
   * PreApprovalExpired: authorize/charge must happen before pre_approval_expiry
   */
  3: {message:"PreApprovalExpired"},
  /**
   * AuthorizationExpired: capture must happen before authorization_expiry
   */
  4: {message:"AuthorizationExpired"},
  /**
   * NotYetExpired: the payer can reclaim only at or after authorization_expiry
   */
  5: {message:"NotYetExpired"},
  /**
   * RefundExpired: refund must happen before refund_expiry
   */
  6: {message:"RefundExpired"},
  /**
   * InvalidAmount: amounts must be greater than zero
   */
  7: {message:"InvalidAmount"},
  /**
   * ExceedsMax: amount is above the payer-signed max_amount
   */
  8: {message:"ExceedsMax"},
  /**
   * ExceedsCapturable: amount is above what is still held
   */
  9: {message:"ExceedsCapturable"},
  /**
   * ExceedsRefundable: amount is above what was captured and not yet refunded
   */
  10: {message:"ExceedsRefundable"},
  /**
   * FeeOutOfBounds: fee_bps is outside the payer-signed min_fee_bps..=max_fee_bps
   */
  11: {message:"FeeOutOfBounds"},
  /**
   * FeeReceiverMissing: max_fee_bps is above zero but no fee_receiver was given
   */
  12: {message:"FeeReceiverMissing"},
  /**
   * BadDeadlines: deadlines must satisfy pre_approval <= authorization <= refund
   */
  13: {message:"BadDeadlines"},
  /**
   * BadFeeBounds: fee bounds must satisfy min_fee_bps <= max_fee_bps <= 10000
   */
  14: {message:"BadFeeBounds"},
  /**
   * InvalidRefundSource: refunds can only come from the operator or the receiver
   */
  15: {message:"InvalidRefundSource"},
  /**
   * NothingToRelease: nothing is held for this payment
   */
  16: {message:"NothingToRelease"},
  /**
   * Overflow: arithmetic overflow
   */
  17: {message:"Overflow"},
  /**
   * ReceivedMismatch: the token moved a different amount than requested (fee-on-transfer token?)
   */
  18: {message:"ReceivedMismatch"},
  /**
   * WindowTooLong: refund_expiry is more than 120 days away
   */
  19: {message:"WindowTooLong"},
  /**
   * Reserved: never returned (number kept so it is never reused)
   */
  20: {message:"Reserved"},
  /**
   * InvalidParty: payer, receiver and fee_receiver must not be this contract
   */
  21: {message:"InvalidParty"}
}






/**
 * The payer-signed terms of one payment. Every field feeds the payment id, so changing any of
 * them after the payer signed yields a different id (and NotFound).
 */
export interface PaymentInfo {
  /**
 * capture strictly before; payer reclaim at or after.
 */
authorization_expiry: u64;
  fee_receiver: Option<string>;
  max_amount: i128;
  max_fee_bps: u32;
  min_fee_bps: u32;
  operator: string;
  payer: string;
  /**
 * authorize / charge must happen strictly before this ledger timestamp (seconds).
 */
pre_approval_expiry: u64;
  receiver: string;
  /**
 * refund strictly before.
 */
refund_expiry: u64;
  salt: u64;
  token: string;
}


/**
 * Live state of one payment.
 */
export interface PaymentState {
  /**
 * Held by the contract and still capturable / releasable.
 */
capturable: i128;
  /**
 * Cumulative fee numerator: sum of amount * fee_bps over all captures of this payment.
 */
fee_num: i128;
  /**
 * Fees sent so far; equals floor(fee_num / 10 000) after each capture.
 */
fee_paid: i128;
  /**
 * Captured and not yet refunded.
 */
refundable: i128;
}

export interface Client {
  /**
   * Construct and simulate a charge transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * authorize + capture of the full amount atomically (x402 "charge" flow).
   */
  charge: ({info, amount, fee_bps}: {info: PaymentInfo, amount: i128, fee_bps: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Result<Buffer>>>

  /**
   * Construct and simulate a refund transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Refund of captured funds, paid by source (operator or receiver) directly to the payer,
   * before refund_expiry. Escrowed funds are never touched.
   */
  refund: ({info, amount, source}: {info: PaymentInfo, amount: i128, source: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a capture transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Operator captures part or all of the hold before authorization_expiry.
   */
  capture: ({info, amount, fee_bps}: {info: PaymentInfo, amount: i128, fee_bps: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a reclaim transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Payer takes back everything still held, at or after authorization_expiry.
   */
  reclaim: ({info}: {info: PaymentInfo}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a authorize transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Places a hold of amount (payer -> contract). Needs operator and payer auth; the payer's
   * auth entry covers both this call and the token transfer into escrow.
   */
  authorize: ({info, amount}: {info: PaymentInfo, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<Buffer>>>

  /**
   * Construct and simulate a get_state transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Live state of a payment, or None if it was never authorized.
   */
  get_state: ({id}: {id: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Option<PaymentState>>>

  /**
   * Construct and simulate a void_hold transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Operator returns everything still held to the payer (any time).
   */
  void_hold: ({info}: {info: PaymentInfo}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a payment_id transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Deterministic id of a payment: sha256(contract address XDR || PaymentInfo XDR).
   */
  payment_id: ({info}: {info: PaymentInfo}, options?: MethodOptions) => Promise<AssembledTransaction<Buffer>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
    /** Options for initializing a Client as well as for calling a method, with extras specific to deploying. */
    options: MethodOptions &
      Omit<ContractClientOptions, "contractId"> & {
        /** The hash of the Wasm blob, which must already be installed on-chain. */
        wasmHash: Buffer | string;
        /** Salt used to generate the contract's ID. Passed through to {@link Operation.createCustomContract}. Default: random. */
        salt?: Buffer | Uint8Array;
        /** The format used to decode `wasmHash`, if it's provided as a string. */
        format?: "hex" | "base64";
      }
  ): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(null, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAABAAAAFtDb250cmFjdCBlcnJvcnMuIE51bWJlcnMgYXJlIHN0YWJsZSBhbmQgbmV2ZXIgcmV1c2VkOyB0aGUgZG9jIGxpbmUgaXMgdGhlIEpTIGVycm9yIG1lc3NhZ2UuAAAAAAAAAAAFRXJyb3IAAAAAAAAVAAAAVUFscmVhZHlDb2xsZWN0ZWQ6IHRoaXMgcGF5bWVudCB3YXMgYWxyZWFkeSBhdXRob3JpemVkIChvbmUgY29sbGVjdGlvbiBwZXIgcGF5bWVudCBpZCkAAAAAAAAQQWxyZWFkeUNvbGxlY3RlZAAAAAEAAABJTm90Rm91bmQ6IG5vIGhvbGQgZXhpc3RzIGZvciB0aGlzIHBheW1lbnQgKGNoZWNrIGV2ZXJ5IFBheW1lbnRJbmZvIGZpZWxkKQAAAAAAAAhOb3RGb3VuZAAAAAIAAABLUHJlQXBwcm92YWxFeHBpcmVkOiBhdXRob3JpemUvY2hhcmdlIG11c3QgaGFwcGVuIGJlZm9yZSBwcmVfYXBwcm92YWxfZXhwaXJ5AAAAABJQcmVBcHByb3ZhbEV4cGlyZWQAAAAAAAMAAABFQXV0aG9yaXphdGlvbkV4cGlyZWQ6IGNhcHR1cmUgbXVzdCBoYXBwZW4gYmVmb3JlIGF1dGhvcml6YXRpb25fZXhwaXJ5AAAAAAAAFEF1dGhvcml6YXRpb25FeHBpcmVkAAAABAAAAEpOb3RZZXRFeHBpcmVkOiB0aGUgcGF5ZXIgY2FuIHJlY2xhaW0gb25seSBhdCBvciBhZnRlciBhdXRob3JpemF0aW9uX2V4cGlyeQAAAAAADU5vdFlldEV4cGlyZWQAAAAAAAAFAAAANlJlZnVuZEV4cGlyZWQ6IHJlZnVuZCBtdXN0IGhhcHBlbiBiZWZvcmUgcmVmdW5kX2V4cGlyeQAAAAAADVJlZnVuZEV4cGlyZWQAAAAAAAAGAAAAMEludmFsaWRBbW91bnQ6IGFtb3VudHMgbXVzdCBiZSBncmVhdGVyIHRoYW4gemVybwAAAA1JbnZhbGlkQW1vdW50AAAAAAAABwAAADdFeGNlZWRzTWF4OiBhbW91bnQgaXMgYWJvdmUgdGhlIHBheWVyLXNpZ25lZCBtYXhfYW1vdW50AAAAAApFeGNlZWRzTWF4AAAAAAAIAAAANUV4Y2VlZHNDYXB0dXJhYmxlOiBhbW91bnQgaXMgYWJvdmUgd2hhdCBpcyBzdGlsbCBoZWxkAAAAAAAAEUV4Y2VlZHNDYXB0dXJhYmxlAAAAAAAACQAAAElFeGNlZWRzUmVmdW5kYWJsZTogYW1vdW50IGlzIGFib3ZlIHdoYXQgd2FzIGNhcHR1cmVkIGFuZCBub3QgeWV0IHJlZnVuZGVkAAAAAAAAEUV4Y2VlZHNSZWZ1bmRhYmxlAAAAAAAACgAAAE1GZWVPdXRPZkJvdW5kczogZmVlX2JwcyBpcyBvdXRzaWRlIHRoZSBwYXllci1zaWduZWQgbWluX2ZlZV9icHMuLj1tYXhfZmVlX2JwcwAAAAAAAA5GZWVPdXRPZkJvdW5kcwAAAAAACwAAAEtGZWVSZWNlaXZlck1pc3Npbmc6IG1heF9mZWVfYnBzIGlzIGFib3ZlIHplcm8gYnV0IG5vIGZlZV9yZWNlaXZlciB3YXMgZ2l2ZW4AAAAAEkZlZVJlY2VpdmVyTWlzc2luZwAAAAAADAAAAExCYWREZWFkbGluZXM6IGRlYWRsaW5lcyBtdXN0IHNhdGlzZnkgcHJlX2FwcHJvdmFsIDw9IGF1dGhvcml6YXRpb24gPD0gcmVmdW5kAAAADEJhZERlYWRsaW5lcwAAAA0AAABJQmFkRmVlQm91bmRzOiBmZWUgYm91bmRzIG11c3Qgc2F0aXNmeSBtaW5fZmVlX2JwcyA8PSBtYXhfZmVlX2JwcyA8PSAxMDAwMAAAAAAAAAxCYWRGZWVCb3VuZHMAAAAOAAAATEludmFsaWRSZWZ1bmRTb3VyY2U6IHJlZnVuZHMgY2FuIG9ubHkgY29tZSBmcm9tIHRoZSBvcGVyYXRvciBvciB0aGUgcmVjZWl2ZXIAAAATSW52YWxpZFJlZnVuZFNvdXJjZQAAAAAPAAAAMk5vdGhpbmdUb1JlbGVhc2U6IG5vdGhpbmcgaXMgaGVsZCBmb3IgdGhpcyBwYXltZW50AAAAAAAQTm90aGluZ1RvUmVsZWFzZQAAABAAAAAdT3ZlcmZsb3c6IGFyaXRobWV0aWMgb3ZlcmZsb3cAAAAAAAAIT3ZlcmZsb3cAAAARAAAAXFJlY2VpdmVkTWlzbWF0Y2g6IHRoZSB0b2tlbiBtb3ZlZCBhIGRpZmZlcmVudCBhbW91bnQgdGhhbiByZXF1ZXN0ZWQgKGZlZS1vbi10cmFuc2ZlciB0b2tlbj8pAAAAEFJlY2VpdmVkTWlzbWF0Y2gAAAASAAAAN1dpbmRvd1Rvb0xvbmc6IHJlZnVuZF9leHBpcnkgaXMgbW9yZSB0aGFuIDEyMCBkYXlzIGF3YXkAAAAADVdpbmRvd1Rvb0xvbmcAAAAAAAATAAAAPFJlc2VydmVkOiBuZXZlciByZXR1cm5lZCAobnVtYmVyIGtlcHQgc28gaXQgaXMgbmV2ZXIgcmV1c2VkKQAAAAhSZXNlcnZlZAAAABQAAABISW52YWxpZFBhcnR5OiBwYXllciwgcmVjZWl2ZXIgYW5kIGZlZV9yZWNlaXZlciBtdXN0IG5vdCBiZSB0aGlzIGNvbnRyYWN0AAAADEludmFsaWRQYXJ0eQAAABU=",
        "AAAABQAAAFNQYXJ0IG9mIGEgaG9sZCB3YXMgY2FwdHVyZWQ6IGFtb3VudCAtIGZlZSB0byB0aGUgcmVjZWl2ZXIsIGZlZSB0byB0aGUgZmVlIHJlY2VpdmVyLgAAAAAAAAAACENhcHR1cmVkAAAAAQAAAAhjYXB0dXJlZAAAAAMAAAAAAAAAAmlkAAAAAAPuAAAAIAAAAAEAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAAAAAAA2ZlZQAAAAALAAAAAAAAAAI=",
        "AAAABQAAAENDYXB0dXJlZCBmdW5kcyB3ZXJlIHJlZnVuZGVkIGRpcmVjdGx5IGZyb20gdGhlIHNvdXJjZSB0byB0aGUgcGF5ZXIuAAAAAAAAAAAIUmVmdW5kZWQAAAABAAAACHJlZnVuZGVkAAAAAgAAAAAAAAACaWQAAAAAA+4AAAAgAAAAAQAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAA=",
        "AAAABQAAAFdUaGUgcmVzdCBvZiBhIGhvbGQgd2VudCBiYWNrIHRvIHRoZSBwYXllcjogYnlfcGF5ZXIgPSBmYWxzZSBmb3Igdm9pZCwgdHJ1ZSBmb3IgcmVjbGFpbS4AAAAAAAAAAAhSZWxlYXNlZAAAAAEAAAAIcmVsZWFzZWQAAAADAAAAAAAAAAJpZAAAAAAD7gAAACAAAAABAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAAAAAAhieV9wYXllcgAAAAEAAAAAAAAAAg==",
        "AAAABQAAADJBIGhvbGQgd2FzIHBsYWNlZCAoZnVuZHMgbW92ZWQgcGF5ZXIgLT4gY29udHJhY3QpLgAAAAAAAAAAAApBdXRob3JpemVkAAAAAAABAAAACmF1dGhvcml6ZWQAAAAAAAIAAAAAAAAAAmlkAAAAAAPuAAAAIAAAAAEAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAA",
        "AAAAAQAAAJ1UaGUgcGF5ZXItc2lnbmVkIHRlcm1zIG9mIG9uZSBwYXltZW50LiBFdmVyeSBmaWVsZCBmZWVkcyB0aGUgcGF5bWVudCBpZCwgc28gY2hhbmdpbmcgYW55IG9mCnRoZW0gYWZ0ZXIgdGhlIHBheWVyIHNpZ25lZCB5aWVsZHMgYSBkaWZmZXJlbnQgaWQgKGFuZCBOb3RGb3VuZCkuAAAAAAAAAAAAAAtQYXltZW50SW5mbwAAAAAMAAAAM2NhcHR1cmUgc3RyaWN0bHkgYmVmb3JlOyBwYXllciByZWNsYWltIGF0IG9yIGFmdGVyLgAAAAAUYXV0aG9yaXphdGlvbl9leHBpcnkAAAAGAAAAAAAAAAxmZWVfcmVjZWl2ZXIAAAPoAAAAEwAAAAAAAAAKbWF4X2Ftb3VudAAAAAAACwAAAAAAAAALbWF4X2ZlZV9icHMAAAAABAAAAAAAAAALbWluX2ZlZV9icHMAAAAABAAAAAAAAAAIb3BlcmF0b3IAAAATAAAAAAAAAAVwYXllcgAAAAAAABMAAABPYXV0aG9yaXplIC8gY2hhcmdlIG11c3QgaGFwcGVuIHN0cmljdGx5IGJlZm9yZSB0aGlzIGxlZGdlciB0aW1lc3RhbXAgKHNlY29uZHMpLgAAAAATcHJlX2FwcHJvdmFsX2V4cGlyeQAAAAAGAAAAAAAAAAhyZWNlaXZlcgAAABMAAAAXcmVmdW5kIHN0cmljdGx5IGJlZm9yZS4AAAAADXJlZnVuZF9leHBpcnkAAAAAAAAGAAAAAAAAAARzYWx0AAAABgAAAAAAAAAFdG9rZW4AAAAAAAAT",
        "AAAAAQAAABpMaXZlIHN0YXRlIG9mIG9uZSBwYXltZW50LgAAAAAAAAAAAAxQYXltZW50U3RhdGUAAAAEAAAAN0hlbGQgYnkgdGhlIGNvbnRyYWN0IGFuZCBzdGlsbCBjYXB0dXJhYmxlIC8gcmVsZWFzYWJsZS4AAAAACmNhcHR1cmFibGUAAAAAAAsAAABUQ3VtdWxhdGl2ZSBmZWUgbnVtZXJhdG9yOiBzdW0gb2YgYW1vdW50ICogZmVlX2JwcyBvdmVyIGFsbCBjYXB0dXJlcyBvZiB0aGlzIHBheW1lbnQuAAAAB2ZlZV9udW0AAAAACwAAAERGZWVzIHNlbnQgc28gZmFyOyBlcXVhbHMgZmxvb3IoZmVlX251bSAvIDEwIDAwMCkgYWZ0ZXIgZWFjaCBjYXB0dXJlLgAAAAhmZWVfcGFpZAAAAAsAAAAeQ2FwdHVyZWQgYW5kIG5vdCB5ZXQgcmVmdW5kZWQuAAAAAAAKcmVmdW5kYWJsZQAAAAAACw==",
        "AAAAAAAAAEdhdXRob3JpemUgKyBjYXB0dXJlIG9mIHRoZSBmdWxsIGFtb3VudCBhdG9taWNhbGx5ICh4NDAyICJjaGFyZ2UiIGZsb3cpLgAAAAAGY2hhcmdlAAAAAAADAAAAAAAAAARpbmZvAAAH0AAAAAtQYXltZW50SW5mbwAAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAHZmVlX2JwcwAAAAAEAAAAAQAAA+kAAAPuAAAAIAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAI5SZWZ1bmQgb2YgY2FwdHVyZWQgZnVuZHMsIHBhaWQgYnkgc291cmNlIChvcGVyYXRvciBvciByZWNlaXZlcikgZGlyZWN0bHkgdG8gdGhlIHBheWVyLApiZWZvcmUgcmVmdW5kX2V4cGlyeS4gRXNjcm93ZWQgZnVuZHMgYXJlIG5ldmVyIHRvdWNoZWQuAAAAAAAGcmVmdW5kAAAAAAADAAAAAAAAAARpbmZvAAAH0AAAAAtQYXltZW50SW5mbwAAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAGc291cmNlAAAAAAATAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAEZPcGVyYXRvciBjYXB0dXJlcyBwYXJ0IG9yIGFsbCBvZiB0aGUgaG9sZCBiZWZvcmUgYXV0aG9yaXphdGlvbl9leHBpcnkuAAAAAAAHY2FwdHVyZQAAAAADAAAAAAAAAARpbmZvAAAH0AAAAAtQYXltZW50SW5mbwAAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAHZmVlX2JwcwAAAAAEAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAElQYXllciB0YWtlcyBiYWNrIGV2ZXJ5dGhpbmcgc3RpbGwgaGVsZCwgYXQgb3IgYWZ0ZXIgYXV0aG9yaXphdGlvbl9leHBpcnkuAAAAAAAAB3JlY2xhaW0AAAAAAQAAAAAAAAAEaW5mbwAAB9AAAAALUGF5bWVudEluZm8AAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAJxQbGFjZXMgYSBob2xkIG9mIGFtb3VudCAocGF5ZXIgLT4gY29udHJhY3QpLiBOZWVkcyBvcGVyYXRvciBhbmQgcGF5ZXIgYXV0aDsgdGhlIHBheWVyJ3MKYXV0aCBlbnRyeSBjb3ZlcnMgYm90aCB0aGlzIGNhbGwgYW5kIHRoZSB0b2tlbiB0cmFuc2ZlciBpbnRvIGVzY3Jvdy4AAAAJYXV0aG9yaXplAAAAAAAAAgAAAAAAAAAEaW5mbwAAB9AAAAALUGF5bWVudEluZm8AAAAAAAAAAAZhbW91bnQAAAAAAAsAAAABAAAD6QAAA+4AAAAgAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAADxMaXZlIHN0YXRlIG9mIGEgcGF5bWVudCwgb3IgTm9uZSBpZiBpdCB3YXMgbmV2ZXIgYXV0aG9yaXplZC4AAAAJZ2V0X3N0YXRlAAAAAAAAAQAAAAAAAAACaWQAAAAAA+4AAAAgAAAAAQAAA+gAAAfQAAAADFBheW1lbnRTdGF0ZQ==",
        "AAAAAAAAAD9PcGVyYXRvciByZXR1cm5zIGV2ZXJ5dGhpbmcgc3RpbGwgaGVsZCB0byB0aGUgcGF5ZXIgKGFueSB0aW1lKS4AAAAACXZvaWRfaG9sZAAAAAAAAAEAAAAAAAAABGluZm8AAAfQAAAAC1BheW1lbnRJbmZvAAAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAE9EZXRlcm1pbmlzdGljIGlkIG9mIGEgcGF5bWVudDogc2hhMjU2KGNvbnRyYWN0IGFkZHJlc3MgWERSIHx8IFBheW1lbnRJbmZvIFhEUikuAAAAAApwYXltZW50X2lkAAAAAAABAAAAAAAAAARpbmZvAAAH0AAAAAtQYXltZW50SW5mbwAAAAABAAAD7gAAACA=" ]),
      options
    )
  }
  public readonly fromJSON = {
    charge: this.txFromJSON<Result<Buffer>>,
        refund: this.txFromJSON<Result<void>>,
        capture: this.txFromJSON<Result<void>>,
        reclaim: this.txFromJSON<Result<void>>,
        authorize: this.txFromJSON<Result<Buffer>>,
        get_state: this.txFromJSON<Option<PaymentState>>,
        void_hold: this.txFromJSON<Result<void>>,
        payment_id: this.txFromJSON<Buffer>
  }
}