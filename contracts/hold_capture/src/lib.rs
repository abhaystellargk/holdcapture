#![no_std]
// Pedantic clippy (QA_PLAN row 2) allows, each justified:
// - doc_markdown: error doc lines become JS error messages and wallet-visible text, so markdown
//   backticks would show literally; docs are kept plain everywhere for consistency.
// - missing_errors_doc: every error is documented once, on the Error enum (the contract spec).
#![allow(clippy::doc_markdown, clippy::missing_errors_doc)]
//! HoldCapture: card-style authorize / capture holds for SEP-41 tokens on Soroban.
//!
//! A payer authorises up to max_amount. The operator captures what is owed (one or more partial
//! captures, paid to the receiver minus a fee to the fee receiver) and voids the rest back to the
//! payer. The receiver or operator can refund captured funds before refund_expiry. After
//! authorization_expiry the payer can reclaim whatever is still held. Funds held by the contract
//! can only ever go to the payer, receiver or fee receiver named in the payer-signed PaymentInfo.
//!
//! The contract is immutable: no admin, no pause, no upgrade, no instance configuration.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token::TokenClient,
    xdr::ToXdr, Address, BytesN, Env, MuxedAddress,
};

/// The payer-signed terms of one payment. Every field feeds the payment id, so changing any of
/// them after the payer signed yields a different id (and NotFound).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PaymentInfo {
    pub operator: Address,
    pub payer: Address,
    pub receiver: Address,
    pub token: Address,
    pub max_amount: i128,
    /// authorize / charge must happen strictly before this ledger timestamp (seconds).
    pub pre_approval_expiry: u64,
    /// capture strictly before; payer reclaim at or after.
    pub authorization_expiry: u64,
    /// refund strictly before.
    pub refund_expiry: u64,
    pub min_fee_bps: u32,
    pub max_fee_bps: u32,
    pub fee_receiver: Option<Address>,
    pub salt: u64,
}

/// Live state of one payment.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PaymentState {
    /// Held by the contract and still capturable / releasable.
    pub capturable: i128,
    /// Captured and not yet refunded.
    pub refundable: i128,
}

/// Cumulative fee accounting for one payment: num = sum of amount * fee_bps over its captures,
/// paid = fees sent so far (= floor(num / 10 000) after each capture).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FeeAcc {
    pub num: i128,
    pub paid: i128,
}

/// Persistent storage keys (no instance data exists).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Payment(BytesN<32>),
    FeeAcc(BytesN<32>),
}

/// Contract errors. Numbers are stable and never reused; the doc line is the JS error message.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// AlreadyCollected: this payment was already authorized (one collection per payment id)
    AlreadyCollected = 1,
    /// NotFound: no hold exists for this payment (check every PaymentInfo field)
    NotFound = 2,
    /// PreApprovalExpired: authorize/charge must happen before pre_approval_expiry
    PreApprovalExpired = 3,
    /// AuthorizationExpired: capture must happen before authorization_expiry
    AuthorizationExpired = 4,
    /// NotYetExpired: the payer can reclaim only at or after authorization_expiry
    NotYetExpired = 5,
    /// RefundExpired: refund must happen before refund_expiry
    RefundExpired = 6,
    /// InvalidAmount: amounts must be greater than zero
    InvalidAmount = 7,
    /// ExceedsMax: amount is above the payer-signed max_amount
    ExceedsMax = 8,
    /// ExceedsCapturable: amount is above what is still held
    ExceedsCapturable = 9,
    /// ExceedsRefundable: amount is above what was captured and not yet refunded
    ExceedsRefundable = 10,
    /// FeeOutOfBounds: fee_bps is outside the payer-signed min_fee_bps..=max_fee_bps
    FeeOutOfBounds = 11,
    /// FeeReceiverMissing: max_fee_bps is above zero but no fee_receiver was given
    FeeReceiverMissing = 12,
    /// BadDeadlines: deadlines must satisfy pre_approval <= authorization <= refund
    BadDeadlines = 13,
    /// BadFeeBounds: fee bounds must satisfy min_fee_bps <= max_fee_bps <= 10000
    BadFeeBounds = 14,
    /// InvalidRefundSource: refunds can only come from the operator or the receiver
    InvalidRefundSource = 15,
    /// NothingToRelease: nothing is held for this payment
    NothingToRelease = 16,
    /// Overflow: arithmetic overflow
    Overflow = 17,
    /// ReceivedMismatch: the token moved a different amount than requested (fee-on-transfer token?)
    ReceivedMismatch = 18,
    /// WindowTooLong: refund_expiry is more than 120 days away
    WindowTooLong = 19,
    /// Reserved: never returned (number kept so it is never reused)
    Reserved = 20,
    /// InvalidParty: payer, receiver and fee_receiver must not be this contract
    InvalidParty = 21,
}

/// A hold was placed (funds moved payer -> contract).
#[contractevent(topics = ["authorized"], data_format = "single-value")]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Authorized {
    #[topic]
    pub id: BytesN<32>,
    pub amount: i128,
}

/// Part of a hold was captured: amount - fee to the receiver, fee to the fee receiver.
#[contractevent(topics = ["captured"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Captured {
    #[topic]
    pub id: BytesN<32>,
    pub amount: i128,
    pub fee: i128,
}

/// The rest of a hold went back to the payer: by_payer = false for void, true for reclaim.
#[contractevent(topics = ["released"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Released {
    #[topic]
    pub id: BytesN<32>,
    pub amount: i128,
    pub by_payer: bool,
}

/// Captured funds were refunded directly from the source to the payer.
#[contractevent(topics = ["refunded"], data_format = "single-value")]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Refunded {
    #[topic]
    pub id: BytesN<32>,
    pub amount: i128,
}

/// Ledgers per day at a 5 s close (TTL extension margin and instance thresholds).
pub const DAY_LEDGERS: u32 = 17_280;
/// Longest allowed distance between now and refund_expiry.
pub const MAX_WINDOW_SECS: u64 = 120 * 86_400;
/// Conservative ledger close time for TTL maths (testnet target is 5 s; 4 s leaves a 25% margin).
pub const SECS_PER_LEDGER_FLOOR: u64 = 4;
/// Basis-point denominator.
pub const BPS: i128 = 10_000;

macro_rules! ensure {
    ($cond:expr, $err:expr) => {
        if !($cond) {
            return Err($err);
        }
    };
}

#[contract]
pub struct HoldCapture;

fn pid(env: &Env, info: &PaymentInfo) -> BytesN<32> {
    // Domain-separated per deployment: sha256(contract address XDR || PaymentInfo XDR).
    let mut buf = env.current_contract_address().to_xdr(env);
    buf.append(&info.clone().to_xdr(env));
    env.crypto().sha256(&buf).into()
}

/// TTL in ledgers that covers the rest of the refund window at the 4 s/ledger floor plus one day,
/// capped at the network's max entry TTL.
#[must_use]
pub fn wanted_ttl(env: &Env, refund_expiry: u64) -> u32 {
    let secs = refund_expiry.saturating_sub(env.ledger().timestamp());
    u32::try_from(secs / SECS_PER_LEDGER_FLOOR)
        .unwrap_or(u32::MAX)
        .saturating_add(DAY_LEDGERS)
        .min(env.storage().max_ttl())
}

fn extend_entry(env: &Env, key: &DataKey, refund_expiry: u64) {
    let want = wanted_ttl(env, refund_expiry);
    // Threshold below extend_to: extend whenever the remaining TTL is under the window itself. A new
    // entry starts at the network min_persistent_ttl, so this always runs for long windows.
    env.storage()
        .persistent()
        .extend_ttl(key, want.saturating_sub(DAY_LEDGERS), want);
}

fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(DAY_LEDGERS * 15, DAY_LEDGERS * 30);
}

fn load(env: &Env, id: &BytesN<32>) -> Result<PaymentState, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::Payment(id.clone()))
        .ok_or(Error::NotFound)
}

fn save(env: &Env, id: &BytesN<32>, info: &PaymentInfo, st: &PaymentState) {
    let key = DataKey::Payment(id.clone());
    env.storage().persistent().set(&key, st);
    extend_entry(env, &key, info.refund_expiry);
}

/// Outbound payout from the pool, balance-delta checked: the contract's balance must fall by
/// exactly amount, otherwise the token charged the sender extra and other holds would be short.
fn send(env: &Env, info: &PaymentInfo, to: &Address, amount: i128) -> Result<(), Error> {
    if amount > 0 {
        let me = env.current_contract_address();
        let token = TokenClient::new(env, &info.token);
        let before = token.balance(&me);
        token.transfer(&me, MuxedAddress::from(to.clone()), &amount);
        ensure!(
            before.checked_sub(token.balance(&me)) == Some(amount),
            Error::ReceivedMismatch
        );
    }
    Ok(())
}

/// authorize / charge need both roles. If payer == operator one require_auth covers both roles
/// (calling it twice for one address in one frame aborts the host).
fn auth_both(info: &PaymentInfo) {
    if info.operator != info.payer {
        info.operator.require_auth();
    }
    info.payer.require_auth();
}

fn validate(env: &Env, info: &PaymentInfo, amount: i128) -> Result<(), Error> {
    let me = env.current_contract_address();
    ensure!(
        info.payer != me && info.receiver != me && info.fee_receiver.as_ref() != Some(&me),
        Error::InvalidParty
    );
    ensure!(amount > 0 && info.max_amount > 0, Error::InvalidAmount);
    ensure!(amount <= info.max_amount, Error::ExceedsMax);
    ensure!(
        info.pre_approval_expiry <= info.authorization_expiry
            && info.authorization_expiry <= info.refund_expiry,
        Error::BadDeadlines
    );
    ensure!(
        info.min_fee_bps <= info.max_fee_bps && info.max_fee_bps <= 10_000,
        Error::BadFeeBounds
    );
    ensure!(
        info.max_fee_bps == 0 || info.fee_receiver.is_some(),
        Error::FeeReceiverMissing
    );
    let now = env.ledger().timestamp();
    ensure!(now < info.pre_approval_expiry, Error::PreApprovalExpired);
    ensure!(
        info.refund_expiry.saturating_sub(now) <= MAX_WINDOW_SECS,
        Error::WindowTooLong
    );
    Ok(())
}

/// Moves amount from the payer into escrow and records the hold.
fn hold(env: &Env, info: &PaymentInfo, amount: i128) -> Result<BytesN<32>, Error> {
    validate(env, info, amount)?;
    let id = pid(env, info);
    ensure!(
        !env.storage()
            .persistent()
            .has(&DataKey::Payment(id.clone())),
        Error::AlreadyCollected
    );
    save(
        env,
        &id,
        info,
        &PaymentState {
            capturable: amount,
            refundable: 0,
        },
    );
    bump_instance(env);
    let me = env.current_contract_address();
    let token = TokenClient::new(env, &info.token);
    let before = token.balance(&me);
    // Sub-invocation inside the payer's own auth tree: one payer signature covers it.
    token.transfer(&info.payer, MuxedAddress::from(me.clone()), &amount);
    ensure!(
        token.balance(&me).checked_sub(before) == Some(amount),
        Error::ReceivedMismatch
    );
    Authorized {
        id: id.clone(),
        amount,
    }
    .publish(env);
    Ok(id)
}

/// Captures amount of the hold: receiver gets amount - fee, fee receiver gets fee.
fn take(
    env: &Env,
    info: &PaymentInfo,
    id: &BytesN<32>,
    amount: i128,
    fee_bps: u32,
) -> Result<(), Error> {
    let mut st = load(env, id)?;
    ensure!(amount > 0, Error::InvalidAmount);
    ensure!(
        env.ledger().timestamp() < info.authorization_expiry,
        Error::AuthorizationExpired
    );
    ensure!(amount <= st.capturable, Error::ExceedsCapturable);
    ensure!(
        fee_bps >= info.min_fee_bps && fee_bps <= info.max_fee_bps,
        Error::FeeOutOfBounds
    );
    // Cumulative floor: total fees paid = floor(sum(amount * fee_bps) / 10 000). Never above the
    // chosen bps (so never above the signed max), and tiny split captures cannot evade the fee.
    let fkey = DataKey::FeeAcc(id.clone());
    let mut acc: FeeAcc = env
        .storage()
        .persistent()
        .get(&fkey)
        .unwrap_or(FeeAcc { num: 0, paid: 0 });
    let share = amount
        .checked_mul(i128::from(fee_bps))
        .ok_or(Error::Overflow)?;
    acc.num = acc.num.checked_add(share).ok_or(Error::Overflow)?;
    let target = acc.num.checked_div(BPS).ok_or(Error::Overflow)?;
    let fee = target.checked_sub(acc.paid).ok_or(Error::Overflow)?;
    ensure!(fee >= 0 && fee <= amount, Error::Overflow);
    acc.paid = target;
    env.storage().persistent().set(&fkey, &acc);
    extend_entry(env, &fkey, info.refund_expiry);
    st.capturable = st.capturable.checked_sub(amount).ok_or(Error::Overflow)?;
    st.refundable = st.refundable.checked_add(amount).ok_or(Error::Overflow)?;
    save(env, id, info, &st);
    bump_instance(env);
    let net = amount.checked_sub(fee).ok_or(Error::Overflow)?;
    send(env, info, &info.receiver, net)?;
    if let Some(fee_receiver) = &info.fee_receiver {
        send(env, info, fee_receiver, fee)?;
    }
    Captured {
        id: id.clone(),
        amount,
        fee,
    }
    .publish(env);
    Ok(())
}

/// Returns everything still held to the payer (void by the operator, or reclaim by the payer).
fn release(env: &Env, info: &PaymentInfo, by_payer: bool) -> Result<(), Error> {
    let id = pid(env, info);
    let mut st = load(env, &id)?;
    if by_payer {
        ensure!(
            env.ledger().timestamp() >= info.authorization_expiry,
            Error::NotYetExpired
        );
    }
    ensure!(st.capturable > 0, Error::NothingToRelease);
    let amount = st.capturable;
    st.capturable = 0;
    save(env, &id, info, &st);
    bump_instance(env);
    send(env, info, &info.payer, amount)?;
    Released {
        id,
        amount,
        by_payer,
    }
    .publish(env);
    Ok(())
}

#[contractimpl]
impl HoldCapture {
    /// Deterministic id of a payment: sha256(contract address XDR || PaymentInfo XDR).
    #[must_use]
    pub fn payment_id(env: Env, info: PaymentInfo) -> BytesN<32> {
        pid(&env, &info)
    }

    /// Places a hold of amount (payer -> contract). Needs operator and payer auth; the payer's
    /// auth entry covers both this call and the token transfer into escrow.
    pub fn authorize(env: Env, info: PaymentInfo, amount: i128) -> Result<BytesN<32>, Error> {
        auth_both(&info);
        hold(&env, &info, amount)
    }

    /// authorize + capture of the full amount atomically (x402 "charge" flow).
    pub fn charge(
        env: Env,
        info: PaymentInfo,
        amount: i128,
        fee_bps: u32,
    ) -> Result<BytesN<32>, Error> {
        auth_both(&info);
        let id = hold(&env, &info, amount)?;
        take(&env, &info, &id, amount, fee_bps)?;
        Ok(id)
    }

    /// Operator captures part or all of the hold before authorization_expiry.
    pub fn capture(env: Env, info: PaymentInfo, amount: i128, fee_bps: u32) -> Result<(), Error> {
        info.operator.require_auth();
        let id = pid(&env, &info);
        take(&env, &info, &id, amount, fee_bps)
    }

    /// Operator returns everything still held to the payer (any time).
    pub fn void_hold(env: Env, info: PaymentInfo) -> Result<(), Error> {
        info.operator.require_auth();
        release(&env, &info, false)
    }

    /// Payer takes back everything still held, at or after authorization_expiry.
    pub fn reclaim(env: Env, info: PaymentInfo) -> Result<(), Error> {
        info.payer.require_auth();
        release(&env, &info, true)
    }

    /// Refund of captured funds, paid by source (operator or receiver) directly to the payer,
    /// before refund_expiry. Escrowed funds are never touched.
    pub fn refund(env: Env, info: PaymentInfo, amount: i128, source: Address) -> Result<(), Error> {
        ensure!(
            source == info.operator || source == info.receiver,
            Error::InvalidRefundSource
        );
        source.require_auth();
        let id = pid(&env, &info);
        let mut st = load(&env, &id)?;
        ensure!(amount > 0, Error::InvalidAmount);
        ensure!(
            env.ledger().timestamp() < info.refund_expiry,
            Error::RefundExpired
        );
        ensure!(amount <= st.refundable, Error::ExceedsRefundable);
        st.refundable = st.refundable.checked_sub(amount).ok_or(Error::Overflow)?;
        save(&env, &id, &info, &st);
        bump_instance(&env);
        TokenClient::new(&env, &info.token).transfer(
            &source,
            MuxedAddress::from(info.payer.clone()),
            &amount,
        );
        Refunded { id, amount }.publish(&env);
        Ok(())
    }

    /// Live state of a payment, or None if it was never authorized.
    #[must_use]
    pub fn get_state(env: Env, id: BytesN<32>) -> Option<PaymentState> {
        env.storage().persistent().get(&DataKey::Payment(id))
    }
}

#[cfg(test)]
mod test;
