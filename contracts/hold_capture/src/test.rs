//! Contract tests. Numbering follows SPEC §7 (t01..t35); reviewer tests r1-r9 live in test/review.rs,
//! re-review tests A1-A8, T1-T2 in test/review2.rs, property tests in test/props.rs.
// Fixtures keep the reviewer's one-letter names (a..e) so re-typed tests stay comparable.
#![allow(clippy::many_single_char_names)]
extern crate std;

use super::*;
use soroban_sdk::{
    contract, contractimpl,
    testutils::{
        storage::{Instance as _, Persistent as _},
        Address as _, AuthorizedFunction, AuthorizedInvocation, EnvTestConfig, Events as _, Ledger,
        MockAuth, MockAuthInvoke,
    },
    token::{StellarAssetClient, TokenClient},
    Address, Env, Event as _, IntoVal, MuxedAddress, Symbol,
};
use std::vec::Vec;

mod props;
mod review;
mod review2;

/// One token unit at 7 decimals (USDC-like SAC).
pub(crate) const UNIT: i128 = 10_000_000;
pub(crate) const PAYER_START: i128 = 500 * UNIT;

pub(crate) struct W {
    pub env: Env,
    pub c: HoldCaptureClient<'static>,
    pub tok: TokenClient<'static>,
    pub info: PaymentInfo,
}

/// Fresh env at t = 1000 with a SAC token, a registered contract, a funded payer and a default
/// PaymentInfo (max 100 units, deadlines 2000 / 3000 / 10000, fee 0..=100 bps).
pub(crate) fn world() -> W {
    world_on(Env::default())
}

/// Env that writes no test snapshot (for loops and property tests, which would write hundreds).
pub(crate) fn quiet_env() -> Env {
    Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    })
}

pub(crate) fn world_on(env: Env) -> W {
    env.mock_all_auths();
    env.ledger().set_timestamp(1_000);
    let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let c = HoldCaptureClient::new(&env, &env.register(HoldCapture, ()));
    let info = PaymentInfo {
        operator: Address::generate(&env),
        payer: Address::generate(&env),
        receiver: Address::generate(&env),
        token: sac.address(),
        max_amount: 100 * UNIT,
        pre_approval_expiry: 2_000,
        authorization_expiry: 3_000,
        refund_expiry: 10_000,
        min_fee_bps: 0,
        max_fee_bps: 100,
        fee_receiver: Some(Address::generate(&env)),
        salt: 1,
    };
    StellarAssetClient::new(&env, &sac.address()).mint(&info.payer, &PAYER_START);
    let tok = TokenClient::new(&env, &sac.address());
    W { env, c, tok, info }
}

impl W {
    pub fn bal(&self, a: &Address) -> i128 {
        self.tok.balance(a)
    }
    pub fn fr(&self) -> Address {
        self.info.fee_receiver.clone().unwrap()
    }
    pub fn with(&self, f: impl FnOnce(&mut PaymentInfo)) -> PaymentInfo {
        let mut i = self.info.clone();
        f(&mut i);
        i
    }
    pub fn state(&self, info: &PaymentInfo) -> Option<PaymentState> {
        self.c.get_state(&self.c.payment_id(info))
    }
    pub fn ttl(&self, key: &DataKey) -> u32 {
        self.env.as_contract(&self.c.address, || {
            self.env.storage().persistent().get_ttl(key)
        })
    }
    pub fn instance_ttl(&self) -> u32 {
        self.env
            .as_contract(&self.c.address, || self.env.storage().instance().get_ttl())
    }
    pub fn realistic_ttl_settings(&self) {
        let min: u32 = std::env::var("MIN_TTL").map_or(120_960, |v| v.parse().unwrap());
        let max: u32 = std::env::var("MAX_TTL").map_or(3_110_400, |v| v.parse().unwrap());
        self.env.ledger().with_mut(|l| {
            l.min_persistent_entry_ttl = min;
            l.max_entry_ttl = max;
        });
    }
    /// Advance time and ledger sequence together at 5 s per ledger.
    pub fn advance(&self, secs: u64) {
        self.env.ledger().with_mut(|l| {
            l.timestamp += secs;
            l.sequence_number += u32::try_from(secs / 5).unwrap();
        });
    }
}

// ---------------------------------------------------------------- invariant tracker

/// Expected per-payment totals, kept by the tests independently of the contract.
#[derive(Clone, Debug, Default)]
pub(crate) struct Acc {
    pub authorized: i128,
    pub captured: i128,
    pub released: i128,
    pub refunded: i128,
    pub fees: i128,
    pub share: i128,
}

/// Runs operations through try_* calls, updates the expected totals on success, checks that a
/// failed call changed nothing, and asserts invariants I1-I3, I5, I7 after every step.
pub(crate) struct Tracker<'a> {
    pub w: &'a W,
    pub infos: Vec<PaymentInfo>,
    pub acc: Vec<Acc>,
}

impl<'a> Tracker<'a> {
    pub fn new(w: &'a W, infos: Vec<PaymentInfo>) -> Self {
        let acc = infos.iter().map(|_| Acc::default()).collect();
        Tracker { w, infos, acc }
    }
    fn tbal(&self, token: &Address, who: &Address) -> i128 {
        TokenClient::new(&self.w.env, token).balance(who)
    }
    fn snapshot(&self) -> Vec<(Option<PaymentState>, i128)> {
        self.infos
            .iter()
            .map(|i| (self.w.state(i), self.tbal(&i.token, &self.w.c.address)))
            .collect()
    }
    fn after(&mut self, before: Vec<(Option<PaymentState>, i128)>, ok: bool) -> bool {
        if !ok {
            assert_eq!(before, self.snapshot(), "a failed call changed state");
        }
        self.check();
        ok
    }
    pub fn authorize(&mut self, k: usize, amount: i128) -> bool {
        let b = self.snapshot();
        let ok = matches!(self.w.c.try_authorize(&self.infos[k], &amount), Ok(Ok(_)));
        if ok {
            self.acc[k].authorized += amount;
        }
        self.after(b, ok)
    }
    pub fn charge(&mut self, k: usize, amount: i128, bps: u32) -> bool {
        let b = self.snapshot();
        let i = self.infos[k].clone();
        let f0 = i
            .fee_receiver
            .as_ref()
            .map_or(0, |f| self.tbal(&i.token, f));
        let ok = matches!(self.w.c.try_charge(&i, &amount, &bps), Ok(Ok(_)));
        if ok {
            let f1 = i
                .fee_receiver
                .as_ref()
                .map_or(0, |f| self.tbal(&i.token, f));
            let a = &mut self.acc[k];
            a.authorized += amount;
            a.captured += amount;
            a.fees += f1 - f0;
            a.share += amount * i128::from(bps);
        }
        self.after(b, ok)
    }
    pub fn capture(&mut self, k: usize, amount: i128, bps: u32) -> bool {
        let b = self.snapshot();
        let i = self.infos[k].clone();
        let f0 = i
            .fee_receiver
            .as_ref()
            .map_or(0, |f| self.tbal(&i.token, f));
        let ok = matches!(self.w.c.try_capture(&i, &amount, &bps), Ok(Ok(())));
        if ok {
            let f1 = i
                .fee_receiver
                .as_ref()
                .map_or(0, |f| self.tbal(&i.token, f));
            let a = &mut self.acc[k];
            a.captured += amount;
            a.fees += f1 - f0;
            a.share += amount * i128::from(bps);
        }
        self.after(b, ok)
    }
    pub fn void(&mut self, k: usize) -> bool {
        let b = self.snapshot();
        let held = self.w.state(&self.infos[k]).map_or(0, |s| s.capturable);
        let ok = matches!(self.w.c.try_void_hold(&self.infos[k]), Ok(Ok(())));
        if ok {
            self.acc[k].released += held;
        }
        self.after(b, ok)
    }
    pub fn reclaim(&mut self, k: usize) -> bool {
        let b = self.snapshot();
        let held = self.w.state(&self.infos[k]).map_or(0, |s| s.capturable);
        let ok = matches!(self.w.c.try_reclaim(&self.infos[k]), Ok(Ok(())));
        if ok {
            self.acc[k].released += held;
        }
        self.after(b, ok)
    }
    pub fn refund(&mut self, k: usize, amount: i128, from_receiver: bool) -> bool {
        let b = self.snapshot();
        let i = self.infos[k].clone();
        let src = if from_receiver {
            i.receiver.clone()
        } else {
            i.operator.clone()
        };
        let ok = matches!(self.w.c.try_refund(&i, &amount, &src), Ok(Ok(())));
        if ok {
            self.acc[k].refunded += amount;
        }
        self.after(b, ok)
    }
    pub fn check(&self) {
        let me = &self.w.c.address;
        // I1 conservation per token: contract balance == sum of capturable.
        let mut tokens: Vec<Address> = Vec::new();
        for i in &self.infos {
            if !tokens.contains(&i.token) {
                tokens.push(i.token.clone());
            }
        }
        for t in &tokens {
            let held: i128 = self
                .infos
                .iter()
                .filter(|i| &i.token == t)
                .map(|i| self.w.state(i).map_or(0, |s| s.capturable))
                .sum();
            assert_eq!(self.tbal(t, me), held, "I1 broken");
        }
        for (i, a) in self.infos.iter().zip(&self.acc) {
            let st = self.w.state(i);
            // Self-address parties are never accepted.
            let self_party =
                &i.payer == me || &i.receiver == me || i.fee_receiver.as_ref() == Some(me);
            if self_party {
                assert!(st.is_none(), "hold with the contract as a party");
            }
            let st = st.unwrap_or(PaymentState {
                capturable: 0,
                refundable: 0,
            });
            // I2
            assert_eq!(
                a.captured + st.capturable + a.released,
                a.authorized,
                "I2 broken"
            );
            assert!(a.authorized <= i.max_amount, "I2: above max");
            // I3
            assert!(a.refunded <= a.captured, "I3 broken");
            assert_eq!(st.refundable, a.captured - a.refunded, "I3 refundable");
            // I7 cumulative floor: fees are exactly floor(sum(amount*bps)/10000), within bounds.
            assert_eq!(a.fees, a.share / BPS, "I7 cumulative floor");
            assert!(
                a.fees * BPS <= a.captured * i128::from(i.max_fee_bps),
                "I7 above max"
            );
            assert!(a.fees <= a.captured, "I7 fee above amount");
        }
    }
}

fn contract_fn(
    env: &Env,
    contract: &Address,
    name: &str,
    args: soroban_sdk::Vec<soroban_sdk::Val>,
) -> AuthorizedFunction {
    AuthorizedFunction::Contract((contract.clone(), Symbol::new(env, name), args))
}

// ---------------------------------------------------------------- happy paths (1-10)

#[test]
fn t01_authorize_moves_funds_into_escrow() {
    let w = world();
    let mut t = Tracker::new(&w, std::vec![w.info.clone()]);
    assert!(t.authorize(0, 100 * UNIT));
    assert_eq!(w.bal(&w.info.payer), PAYER_START - 100 * UNIT);
    assert_eq!(w.bal(&w.c.address), 100 * UNIT);
    assert_eq!(
        w.state(&w.info),
        Some(PaymentState {
            capturable: 100 * UNIT,
            refundable: 0
        })
    );
}

#[test]
fn t02_partial_capture_hotel_example() {
    // Hold 100.00, capture 63.20 at 1%: receiver 62.568, fee receiver 0.632.
    let w = world();
    let mut t = Tracker::new(&w, std::vec![w.info.clone()]);
    assert!(t.authorize(0, 100 * UNIT));
    assert!(t.capture(0, 632_000_000, 100));
    assert_eq!(w.bal(&w.info.receiver), 625_680_000);
    assert_eq!(w.bal(&w.fr()), 6_320_000);
    assert_eq!(
        w.state(&w.info),
        Some(PaymentState {
            capturable: 368_000_000,
            refundable: 632_000_000
        })
    );
}

#[test]
fn t03_two_captures_then_void() {
    let w = world();
    let mut t = Tracker::new(&w, std::vec![w.info.clone()]);
    assert!(t.authorize(0, 100 * UNIT));
    assert!(t.capture(0, 30 * UNIT, 100));
    assert!(t.capture(0, 20 * UNIT, 50));
    assert!(t.void(0));
    assert_eq!(w.bal(&w.info.payer), PAYER_START - 50 * UNIT);
    assert_eq!(w.bal(&w.c.address), 0);
    // fees: floor((30e7*100 + 20e7*50)/1e4) = 3_000_000 + 1_000_000
    assert_eq!(w.bal(&w.fr()), 4_000_000);
    assert_eq!(w.bal(&w.info.receiver), 50 * UNIT - 4_000_000);
}

#[test]
fn t04_charge_is_authorize_plus_full_capture() {
    let w = world();
    let mut t = Tracker::new(&w, std::vec![w.info.clone()]);
    assert!(t.charge(0, 40 * UNIT, 100));
    assert_eq!(w.bal(&w.info.receiver), 40 * UNIT - 4_000_000);
    assert_eq!(w.bal(&w.fr()), 4_000_000);
    assert_eq!(w.bal(&w.c.address), 0);
    assert_eq!(
        w.state(&w.info),
        Some(PaymentState {
            capturable: 0,
            refundable: 40 * UNIT
        })
    );
    assert_eq!(
        w.c.try_authorize(&w.info, &1),
        Err(Ok(Error::AlreadyCollected))
    );
}

#[test]
fn t05_refund_from_receiver() {
    let w = world();
    let mut t = Tracker::new(&w, std::vec![w.info.clone()]);
    assert!(t.authorize(0, 100 * UNIT));
    assert!(t.capture(0, 50 * UNIT, 0));
    assert!(t.refund(0, 20 * UNIT, true));
    assert_eq!(w.bal(&w.info.receiver), 30 * UNIT);
    assert_eq!(w.bal(&w.info.payer), PAYER_START - 100 * UNIT + 20 * UNIT);
    assert_eq!(
        w.bal(&w.c.address),
        50 * UNIT,
        "refund never touches escrow"
    );
}

#[test]
fn t06_refund_from_operator() {
    let w = world();
    StellarAssetClient::new(&w.env, &w.info.token).mint(&w.info.operator, &(10 * UNIT));
    let mut t = Tracker::new(&w, std::vec![w.info.clone()]);
    assert!(t.authorize(0, 100 * UNIT));
    assert!(t.capture(0, 50 * UNIT, 0));
    assert!(t.refund(0, 10 * UNIT, false));
    assert_eq!(w.bal(&w.info.operator), 0);
    assert_eq!(w.bal(&w.info.receiver), 50 * UNIT);
}

#[test]
fn t07_refunds_sum_to_refundable_then_stop() {
    let w = world();
    StellarAssetClient::new(&w.env, &w.info.token).mint(&w.info.operator, &(10 * UNIT));
    let mut t = Tracker::new(&w, std::vec![w.info.clone()]);
    assert!(t.authorize(0, 100 * UNIT));
    assert!(t.capture(0, 30 * UNIT, 0));
    assert!(t.refund(0, 25 * UNIT, true));
    assert!(t.refund(0, 5 * UNIT, false));
    assert_eq!(
        w.c.try_refund(&w.info, &1, &w.info.receiver),
        Err(Ok(Error::ExceedsRefundable))
    );
    assert_eq!(w.state(&w.info).unwrap().refundable, 0);
}

#[test]
fn t08_reclaim_at_exactly_the_deadline() {
    let w = world();
    let mut t = Tracker::new(&w, std::vec![w.info.clone()]);
    assert!(t.authorize(0, 100 * UNIT));
    assert!(t.capture(0, 10 * UNIT, 0));
    w.env.ledger().set_timestamp(2_999);
    assert_eq!(w.c.try_reclaim(&w.info), Err(Ok(Error::NotYetExpired)));
    w.env.ledger().set_timestamp(3_000);
    assert!(t.reclaim(0));
    assert_eq!(w.bal(&w.info.payer), PAYER_START - 10 * UNIT);
    assert_eq!(w.bal(&w.c.address), 0);
}

#[test]
fn t09_zero_fee_without_fee_receiver() {
    let w = world();
    let info = w.with(|i| {
        i.max_fee_bps = 0;
        i.fee_receiver = None;
    });
    let mut t = Tracker::new(&w, std::vec![info.clone()]);
    assert!(t.authorize(0, 10 * UNIT));
    assert!(t.capture(0, 10 * UNIT, 0));
    assert_eq!(w.bal(&info.receiver), 10 * UNIT);
}

#[test]
fn t10_payment_id_deterministic_and_field_sensitive() {
    let w = world();
    let id = w.c.payment_id(&w.info);
    assert_eq!(id, w.c.payment_id(&w.info.clone()));
    let variants = [
        w.with(|i| i.salt = 2),
        w.with(|i| i.receiver = Address::generate(&w.env)),
        w.with(|i| i.operator = Address::generate(&w.env)),
        w.with(|i| i.payer = Address::generate(&w.env)),
        w.with(|i| i.token = Address::generate(&w.env)),
        w.with(|i| i.max_amount += 1),
        w.with(|i| i.pre_approval_expiry += 1),
        w.with(|i| i.authorization_expiry += 1),
        w.with(|i| i.refund_expiry += 1),
        w.with(|i| i.min_fee_bps = 1),
        w.with(|i| i.max_fee_bps = 99),
        w.with(|i| i.fee_receiver = None),
    ];
    for v in &variants {
        assert_ne!(w.c.payment_id(v), id);
    }
    // Domain separation: the same info in another deployment has another id.
    let other = HoldCaptureClient::new(&w.env, &w.env.register(HoldCapture, ()));
    assert_ne!(other.payment_id(&w.info), id);
    // id returned by authorize equals payment_id
    assert_eq!(w.c.authorize(&w.info, &1), id);
}

// ---------------------------------------------------------------- one test per error

#[test]
fn e01_already_collected() {
    let w = world();
    w.c.authorize(&w.info, &10);
    assert_eq!(
        w.c.try_authorize(&w.info, &10),
        Err(Ok(Error::AlreadyCollected))
    );
    assert_eq!(
        w.c.try_charge(&w.info, &10, &0),
        Err(Ok(Error::AlreadyCollected))
    );
}

#[test]
fn e02_not_found_including_tampered_receiver() {
    let w = world();
    w.c.authorize(&w.info, &(10 * UNIT));
    let tampered = w.with(|i| i.receiver = Address::generate(&w.env));
    assert_eq!(w.c.try_capture(&tampered, &1, &0), Err(Ok(Error::NotFound)));
    assert_eq!(w.c.try_void_hold(&tampered), Err(Ok(Error::NotFound)));
    w.env.ledger().set_timestamp(3_000);
    assert_eq!(w.c.try_reclaim(&tampered), Err(Ok(Error::NotFound)));
    assert_eq!(
        w.c.try_refund(&tampered, &1, &tampered.receiver),
        Err(Ok(Error::NotFound))
    );
    let fee_swapped = w.with(|i| i.fee_receiver = Some(Address::generate(&w.env)));
    assert_eq!(
        w.c.try_capture(&fee_swapped, &1, &0),
        Err(Ok(Error::NotFound))
    );
    assert_eq!(w.bal(&w.c.address), 10 * UNIT);
}

#[test]
fn e03_pre_approval_expired() {
    let w = world();
    w.env.ledger().set_timestamp(2_000);
    assert_eq!(
        w.c.try_authorize(&w.info, &1),
        Err(Ok(Error::PreApprovalExpired))
    );
    w.env.ledger().set_timestamp(1_999);
    assert!(w.c.try_authorize(&w.info, &1).is_ok());
}

#[test]
fn e04_authorization_expired() {
    let w = world();
    w.c.authorize(&w.info, &10);
    w.env.ledger().set_timestamp(2_999);
    w.c.capture(&w.info, &1, &0);
    w.env.ledger().set_timestamp(3_000);
    assert_eq!(
        w.c.try_capture(&w.info, &1, &0),
        Err(Ok(Error::AuthorizationExpired))
    );
}

#[test]
fn e05_not_yet_expired() {
    let w = world();
    w.c.authorize(&w.info, &10);
    assert_eq!(w.c.try_reclaim(&w.info), Err(Ok(Error::NotYetExpired)));
}

#[test]
fn e06_refund_expired() {
    let w = world();
    w.c.authorize(&w.info, &10);
    w.c.capture(&w.info, &10, &0);
    w.env.ledger().set_timestamp(9_999);
    w.c.refund(&w.info, &1, &w.info.receiver);
    w.env.ledger().set_timestamp(10_000);
    assert_eq!(
        w.c.try_refund(&w.info, &1, &w.info.receiver),
        Err(Ok(Error::RefundExpired))
    );
}

#[test]
fn e07_invalid_amount() {
    let w = world();
    assert_eq!(
        w.c.try_authorize(&w.info, &0),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        w.c.try_authorize(&w.info, &-1),
        Err(Ok(Error::InvalidAmount))
    );
    let zero_max = w.with(|i| i.max_amount = 0);
    assert_eq!(
        w.c.try_authorize(&zero_max, &1),
        Err(Ok(Error::InvalidAmount))
    );
    w.c.authorize(&w.info, &10);
    assert_eq!(
        w.c.try_capture(&w.info, &0, &0),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        w.c.try_capture(&w.info, &-5, &0),
        Err(Ok(Error::InvalidAmount))
    );
    w.c.capture(&w.info, &5, &0);
    assert_eq!(
        w.c.try_refund(&w.info, &0, &w.info.receiver),
        Err(Ok(Error::InvalidAmount))
    );
}

#[test]
fn e08_exceeds_max() {
    let w = world();
    assert_eq!(
        w.c.try_authorize(&w.info, &(100 * UNIT + 1)),
        Err(Ok(Error::ExceedsMax))
    );
    assert!(w.c.try_authorize(&w.info, &(100 * UNIT)).is_ok());
}

#[test]
fn e09_exceeds_capturable() {
    let w = world();
    w.c.authorize(&w.info, &100);
    assert_eq!(
        w.c.try_capture(&w.info, &101, &0),
        Err(Ok(Error::ExceedsCapturable))
    );
    w.c.capture(&w.info, &60, &0);
    assert_eq!(
        w.c.try_capture(&w.info, &41, &0),
        Err(Ok(Error::ExceedsCapturable))
    );
    w.c.capture(&w.info, &40, &0);
}

#[test]
fn e10_exceeds_refundable() {
    let w = world();
    w.c.authorize(&w.info, &100);
    assert_eq!(
        w.c.try_refund(&w.info, &1, &w.info.receiver),
        Err(Ok(Error::ExceedsRefundable))
    );
    w.c.capture(&w.info, &30, &0);
    assert_eq!(
        w.c.try_refund(&w.info, &31, &w.info.receiver),
        Err(Ok(Error::ExceedsRefundable))
    );
}

#[test]
fn e11_fee_out_of_bounds() {
    let w = world();
    let info = w.with(|i| i.min_fee_bps = 50);
    w.c.authorize(&info, &10_000);
    assert_eq!(
        w.c.try_capture(&info, &100, &49),
        Err(Ok(Error::FeeOutOfBounds))
    );
    assert_eq!(
        w.c.try_capture(&info, &100, &101),
        Err(Ok(Error::FeeOutOfBounds))
    );
    w.c.capture(&info, &100, &50);
    w.c.capture(&info, &100, &100);
}

#[test]
fn e12_fee_receiver_missing() {
    let w = world();
    let info = w.with(|i| i.fee_receiver = None);
    assert_eq!(
        w.c.try_authorize(&info, &1),
        Err(Ok(Error::FeeReceiverMissing))
    );
}

#[test]
fn e13_bad_deadlines() {
    let w = world();
    let a = w.with(|i| i.pre_approval_expiry = 3_001);
    assert_eq!(w.c.try_authorize(&a, &1), Err(Ok(Error::BadDeadlines)));
    let b = w.with(|i| i.authorization_expiry = 10_001);
    assert_eq!(w.c.try_authorize(&b, &1), Err(Ok(Error::BadDeadlines)));
    let equal = w.with(|i| {
        i.pre_approval_expiry = 5_000;
        i.authorization_expiry = 5_000;
        i.refund_expiry = 5_000;
    });
    assert!(w.c.try_authorize(&equal, &1).is_ok());
}

#[test]
fn e14_bad_fee_bounds() {
    let w = world();
    let a = w.with(|i| {
        i.min_fee_bps = 101;
        i.max_fee_bps = 100;
    });
    assert_eq!(w.c.try_authorize(&a, &1), Err(Ok(Error::BadFeeBounds)));
    let b = w.with(|i| i.max_fee_bps = 10_001);
    assert_eq!(w.c.try_authorize(&b, &1), Err(Ok(Error::BadFeeBounds)));
    let full = w.with(|i| {
        i.min_fee_bps = 10_000;
        i.max_fee_bps = 10_000;
    });
    w.c.authorize(&full, &100);
    w.c.capture(&full, &100, &10_000);
    assert_eq!(w.bal(&w.fr()), 100);
    assert_eq!(w.bal(&w.info.receiver), 0);
}

#[test]
fn e15_invalid_refund_source() {
    let w = world();
    w.c.authorize(&w.info, &100);
    w.c.capture(&w.info, &100, &0);
    let stranger = Address::generate(&w.env);
    assert_eq!(
        w.c.try_refund(&w.info, &1, &stranger),
        Err(Ok(Error::InvalidRefundSource))
    );
    assert_eq!(
        w.c.try_refund(&w.info, &1, &w.info.payer),
        Err(Ok(Error::InvalidRefundSource))
    );
}

#[test]
fn e16_nothing_to_release() {
    let w = world();
    w.c.authorize(&w.info, &100);
    w.c.capture(&w.info, &100, &0);
    assert_eq!(w.c.try_void_hold(&w.info), Err(Ok(Error::NothingToRelease)));
    w.env.ledger().set_timestamp(3_000);
    assert_eq!(w.c.try_reclaim(&w.info), Err(Ok(Error::NothingToRelease)));
}

#[test]
fn e19_window_too_long() {
    let w = world();
    let ok = w.with(|i| i.refund_expiry = 1_000 + MAX_WINDOW_SECS);
    assert!(w.c.try_authorize(&ok, &1).is_ok());
    let long = w.with(|i| {
        i.refund_expiry = 1_000 + MAX_WINDOW_SECS + 1;
        i.salt = 9;
    });
    assert_eq!(w.c.try_authorize(&long, &1), Err(Ok(Error::WindowTooLong)));
}

#[test]
fn e21_invalid_party_self_address() {
    let w = world();
    let me = w.c.address.clone();
    for bad in [
        w.with(|i| i.payer = me.clone()),
        w.with(|i| i.receiver = me.clone()),
        w.with(|i| i.fee_receiver = Some(me.clone())),
    ] {
        assert_eq!(w.c.try_authorize(&bad, &1), Err(Ok(Error::InvalidParty)));
        assert_eq!(w.c.try_charge(&bad, &1, &0), Err(Ok(Error::InvalidParty)));
    }
    // InvalidParty is checked first, before the amount.
    let bad = w.with(|i| i.receiver = me.clone());
    assert_eq!(w.c.try_authorize(&bad, &0), Err(Ok(Error::InvalidParty)));
}

#[test]
fn e_validation_order_matches_spec() {
    // Each step violates every later rule too; the first rule in SPEC order must win.
    let w = world();
    let me = w.c.address.clone();
    let mut i = w.info.clone();
    i.max_amount = 0;
    i.pre_approval_expiry = 900;
    i.authorization_expiry = 800;
    i.min_fee_bps = 20_000;
    i.max_fee_bps = 10_000;
    i.fee_receiver = None;
    i.refund_expiry = 1;
    let mut j = i.clone();
    j.receiver = me;
    assert_eq!(w.c.try_authorize(&j, &0), Err(Ok(Error::InvalidParty)));
    assert_eq!(w.c.try_authorize(&i, &0), Err(Ok(Error::InvalidAmount)));
    i.max_amount = 5;
    assert_eq!(w.c.try_authorize(&i, &6), Err(Ok(Error::ExceedsMax)));
    assert_eq!(w.c.try_authorize(&i, &5), Err(Ok(Error::BadDeadlines)));
    i.authorization_expiry = 1_500;
    i.refund_expiry = 1_000 + MAX_WINDOW_SECS + 10;
    assert_eq!(w.c.try_authorize(&i, &5), Err(Ok(Error::BadFeeBounds)));
    i.min_fee_bps = 0;
    assert_eq!(
        w.c.try_authorize(&i, &5),
        Err(Ok(Error::FeeReceiverMissing))
    );
    i.fee_receiver = Some(Address::generate(&w.env));
    assert_eq!(
        w.c.try_authorize(&i, &5),
        Err(Ok(Error::PreApprovalExpired))
    );
    i.pre_approval_expiry = 1_001;
    assert_eq!(w.c.try_authorize(&i, &5), Err(Ok(Error::WindowTooLong)));
    i.refund_expiry = 1_000 + MAX_WINDOW_SECS;
    assert!(w.c.try_authorize(&i, &5).is_ok());
}

// ---------------------------------------------------------------- auth (25-29)

fn transfer_invoke<'a>(w: &'a W, from: &'a Address, amount: i128) -> MockAuthInvoke<'a> {
    MockAuthInvoke {
        contract: &w.info.token,
        fn_name: "transfer",
        args: (from.clone(), w.c.address.clone(), amount).into_val(&w.env),
        sub_invokes: &[],
    }
}

#[test]
fn t25_authorize_without_payer_auth_fails() {
    let w = world();
    w.env.set_auths(&[]);
    let r =
        w.c.mock_auths(&[MockAuth {
            address: &w.info.operator,
            invoke: &MockAuthInvoke {
                contract: &w.c.address,
                fn_name: "authorize",
                args: (w.info.clone(), 100i128).into_val(&w.env),
                sub_invokes: &[],
            },
        }])
        .try_authorize(&w.info, &100);
    assert!(r.is_err());
    assert_eq!(w.bal(&w.c.address), 0);
}

#[test]
fn t26_authorize_without_operator_auth_fails() {
    let w = world();
    w.env.set_auths(&[]);
    let sub = [transfer_invoke(&w, &w.info.payer, 100)];
    let r =
        w.c.mock_auths(&[MockAuth {
            address: &w.info.payer,
            invoke: &MockAuthInvoke {
                contract: &w.c.address,
                fn_name: "authorize",
                args: (w.info.clone(), 100i128).into_val(&w.env),
                sub_invokes: &sub,
            },
        }])
        .try_authorize(&w.info, &100);
    assert!(r.is_err());
    assert_eq!(w.bal(&w.c.address), 0);
}

#[test]
fn t26b_precise_auths_succeed_and_payer_tree_must_include_transfer() {
    let w = world();
    w.env.set_auths(&[]);
    let op_auth = MockAuthInvoke {
        contract: &w.c.address,
        fn_name: "authorize",
        args: (w.info.clone(), 100i128).into_val(&w.env),
        sub_invokes: &[],
    };
    // Payer signs authorize but NOT the transfer sub-invocation: must fail.
    let r =
        w.c.mock_auths(&[
            MockAuth {
                address: &w.info.operator,
                invoke: &op_auth,
            },
            MockAuth {
                address: &w.info.payer,
                invoke: &op_auth,
            },
        ])
        .try_authorize(&w.info, &100);
    assert!(
        r.is_err(),
        "transfer must need the payer's own sub-invocation"
    );
    // With the transfer inside the payer's tree: succeeds.
    let sub = [transfer_invoke(&w, &w.info.payer, 100)];
    let payer_auth = MockAuthInvoke {
        contract: &w.c.address,
        fn_name: "authorize",
        args: (w.info.clone(), 100i128).into_val(&w.env),
        sub_invokes: &sub,
    };
    let id =
        w.c.mock_auths(&[
            MockAuth {
                address: &w.info.operator,
                invoke: &op_auth,
            },
            MockAuth {
                address: &w.info.payer,
                invoke: &payer_auth,
            },
        ])
        .authorize(&w.info, &100);
    assert_eq!(id, w.c.payment_id(&w.info));
    assert_eq!(w.bal(&w.c.address), 100);
}

#[test]
fn t27_non_operator_cannot_capture_or_void() {
    let w = world();
    w.c.authorize(&w.info, &100);
    w.env.set_auths(&[]);
    for who in [
        w.info.payer.clone(),
        w.info.receiver.clone(),
        Address::generate(&w.env),
    ] {
        let cap =
            w.c.mock_auths(&[MockAuth {
                address: &who,
                invoke: &MockAuthInvoke {
                    contract: &w.c.address,
                    fn_name: "capture",
                    args: (w.info.clone(), 10i128, 0u32).into_val(&w.env),
                    sub_invokes: &[],
                },
            }])
            .try_capture(&w.info, &10, &0);
        assert!(cap.is_err());
        let void =
            w.c.mock_auths(&[MockAuth {
                address: &who,
                invoke: &MockAuthInvoke {
                    contract: &w.c.address,
                    fn_name: "void_hold",
                    args: (w.info.clone(),).into_val(&w.env),
                    sub_invokes: &[],
                },
            }])
            .try_void_hold(&w.info);
        assert!(void.is_err());
    }
    // the real operator can
    w.c.mock_auths(&[MockAuth {
        address: &w.info.operator,
        invoke: &MockAuthInvoke {
            contract: &w.c.address,
            fn_name: "capture",
            args: (w.info.clone(), 10i128, 0u32).into_val(&w.env),
            sub_invokes: &[],
        },
    }])
    .capture(&w.info, &10, &0);
    assert_eq!(w.bal(&w.info.receiver), 10);
}

#[test]
fn t28_operator_cannot_reclaim() {
    let w = world();
    w.c.authorize(&w.info, &100);
    w.env.ledger().set_timestamp(3_000);
    w.env.set_auths(&[]);
    let r =
        w.c.mock_auths(&[MockAuth {
            address: &w.info.operator,
            invoke: &MockAuthInvoke {
                contract: &w.c.address,
                fn_name: "reclaim",
                args: (w.info.clone(),).into_val(&w.env),
                sub_invokes: &[],
            },
        }])
        .try_reclaim(&w.info);
    assert!(r.is_err());
    w.c.mock_auths(&[MockAuth {
        address: &w.info.payer,
        invoke: &MockAuthInvoke {
            contract: &w.c.address,
            fn_name: "reclaim",
            args: (w.info.clone(),).into_val(&w.env),
            sub_invokes: &[],
        },
    }])
    .reclaim(&w.info);
    assert_eq!(w.bal(&w.info.payer), PAYER_START);
}

#[test]
fn t29_payer_auth_tree_is_call_args_plus_transfer() {
    let w = world();
    let amount = 7 * UNIT;
    w.c.authorize(&w.info, &amount);
    let transfer = AuthorizedInvocation {
        function: contract_fn(
            &w.env,
            &w.info.token,
            "transfer",
            (w.info.payer.clone(), w.c.address.clone(), amount).into_val(&w.env),
        ),
        sub_invocations: std::vec![],
    };
    let payer_tree = AuthorizedInvocation {
        function: contract_fn(
            &w.env,
            &w.c.address,
            "authorize",
            (w.info.clone(), amount).into_val(&w.env),
        ),
        sub_invocations: std::vec![transfer.clone()],
    };
    let operator_tree = AuthorizedInvocation {
        function: contract_fn(
            &w.env,
            &w.c.address,
            "authorize",
            (w.info.clone(), amount).into_val(&w.env),
        ),
        sub_invocations: std::vec![],
    };
    assert_eq!(
        w.env.auths(),
        std::vec![
            (w.info.operator.clone(), operator_tree),
            (w.info.payer.clone(), payer_tree)
        ]
    );
    // charge: same shape, args (info, amount, fee_bps).
    let info = w.with(|i| i.salt = 2);
    w.c.charge(&info, &amount, &100);
    let payer_charge = AuthorizedInvocation {
        function: contract_fn(
            &w.env,
            &w.c.address,
            "charge",
            (info.clone(), amount, 100u32).into_val(&w.env),
        ),
        sub_invocations: std::vec![transfer],
    };
    let auths = w.env.auths();
    assert_eq!(auths.len(), 2);
    assert_eq!(auths[1], (info.payer.clone(), payer_charge));
}

// ---------------------------------------------------------------- housekeeping (31-35)

#[test]
fn t31_ttl_covers_refund_window_1_to_120_days_and_late_capture() {
    for days in 1u64..=120 {
        for start in [1_000u64, 1_800_000_000] {
            let w = world_on(quiet_env());
            w.realistic_ttl_settings();
            w.env.ledger().set_timestamp(start);
            let max = w.env.ledger().get().max_entry_ttl;
            let auth_days = days.min(14);
            let info = w.with(|i| {
                i.pre_approval_expiry = start + 600;
                i.authorization_expiry = start + auth_days * 86_400;
                i.refund_expiry = start + days * 86_400;
                i.salt = days;
            });
            let id = w.c.authorize(&info, &(10 * UNIT));
            let key = DataKey::Payment(id.clone());
            let need = u32::try_from(days * 86_400 / 5).unwrap();
            let ttl = w.ttl(&key);
            assert!(
                ttl >= need && ttl <= max,
                "days={days} start={start} ttl={ttl} need={need}"
            );
            // late capture, just before authorization_expiry: both entries still cover the rest.
            w.advance(auth_days * 86_400 - 10);
            w.c.capture(&info, &UNIT, &100);
            let remaining = info.refund_expiry - w.env.ledger().timestamp();
            let need = u32::try_from(remaining / 5).unwrap();
            for k in [key.clone(), DataKey::FeeAcc(id.clone())] {
                let t = w.ttl(&k);
                assert!(
                    t >= need && t <= max,
                    "late days={days} ttl={t} need={need}"
                );
            }
        }
    }
}

#[test]
fn t32_events_exact_and_released_distinguishes_void_and_reclaim() {
    let w = world();
    let id = w.c.authorize(&w.info, &1_000);
    assert_eq!(
        w.env.events().all().filter_by_contract(&w.c.address),
        [Authorized {
            id: id.clone(),
            amount: 1_000
        }
        .to_xdr(&w.env, &w.c.address)]
    );
    w.c.capture(&w.info, &400, &100);
    assert_eq!(
        w.env.events().all().filter_by_contract(&w.c.address),
        [Captured {
            id: id.clone(),
            amount: 400,
            fee: 4
        }
        .to_xdr(&w.env, &w.c.address)]
    );
    w.c.void_hold(&w.info);
    assert_eq!(
        w.env.events().all().filter_by_contract(&w.c.address),
        [Released {
            id: id.clone(),
            amount: 600,
            by_payer: false
        }
        .to_xdr(&w.env, &w.c.address)]
    );
    w.c.refund(&w.info, &100, &w.info.receiver);
    assert_eq!(
        w.env.events().all().filter_by_contract(&w.c.address),
        [Refunded { id, amount: 100 }.to_xdr(&w.env, &w.c.address)]
    );
    let info = w.with(|i| i.salt = 2);
    let id2 = w.c.authorize(&info, &50);
    w.env.ledger().set_timestamp(3_000);
    w.c.reclaim(&info);
    assert_eq!(
        w.env.events().all().filter_by_contract(&w.c.address),
        [Released {
            id: id2,
            amount: 50,
            by_payer: true
        }
        .to_xdr(&w.env, &w.c.address)]
    );
}

#[test]
fn t33_cumulative_floor_fee() {
    let w = world();
    // exact when divisible
    let a = w.with(|i| i.salt = 10);
    w.c.authorize(&a, &10_000);
    w.c.capture(&a, &10_000, &100);
    assert_eq!(w.bal(&w.fr()), 100);
    // split captures never exceed the cap and do not evade the fee: 10 x 99 at 1% -> 9
    let fr2 = Address::generate(&w.env);
    let b = w.with(|i| {
        i.salt = 11;
        i.min_fee_bps = 100;
        i.fee_receiver = Some(fr2.clone());
    });
    w.c.authorize(&b, &10_000);
    let mut expected = 0;
    for n in 1..=10i128 {
        w.c.capture(&b, &99, &100);
        expected = n * 99 * 100 / 10_000;
        assert_eq!(w.bal(&fr2), expected);
    }
    assert_eq!(expected, 9);
    // 50 x 1 unit at 1%: cumulative fee 0 (cap 0.5 units), never 50.
    let fr3 = Address::generate(&w.env);
    let c = w.with(|i| {
        i.salt = 12;
        i.fee_receiver = Some(fr3.clone());
    });
    w.c.authorize(&c, &1_000);
    for _ in 0..50 {
        w.c.capture(&c, &1, &100);
    }
    assert_eq!(w.bal(&fr3), 0);
    // remainders carry across different bps choices
    let fr4 = Address::generate(&w.env);
    let d = w.with(|i| {
        i.salt = 13;
        i.fee_receiver = Some(fr4.clone());
    });
    w.c.authorize(&d, &1_000);
    w.c.capture(&d, &150, &50); // 7500 -> 0
    w.c.capture(&d, &150, &100); // 22500 -> 2
    w.c.capture(&d, &101, &99); // 32499 -> 3
    assert_eq!(w.bal(&fr4), 3);
    let did = w.c.payment_id(&d);
    let fee_acc: FeeAcc = w.env.as_contract(&w.c.address, || {
        w.env
            .storage()
            .persistent()
            .get(&DataKey::FeeAcc(did.clone()))
            .unwrap()
    });
    assert_eq!(
        fee_acc,
        FeeAcc {
            num: 32_499,
            paid: 3
        }
    );
}

// ---- hostile tokens (34)

/// Delivers 1% less than requested to the recipient (fee on receipt).
#[contract]
pub struct FeeOnReceipt;
#[contractimpl]
impl FeeOnReceipt {
    pub fn mint(env: Env, to: Address, amount: i128) {
        let b: i128 = env.storage().persistent().get(&to).unwrap_or(0);
        env.storage().persistent().set(&to, &(b + amount));
    }
    pub fn balance(env: Env, id: Address) -> i128 {
        env.storage().persistent().get(&id).unwrap_or(0)
    }
    pub fn transfer(env: Env, from: Address, to: MuxedAddress, amount: i128) {
        from.require_auth();
        let to = to.address();
        let fb: i128 = env.storage().persistent().get(&from).unwrap_or(0);
        env.storage().persistent().set(&from, &(fb - amount));
        let tb: i128 = env.storage().persistent().get(&to).unwrap_or(0);
        env.storage()
            .persistent()
            .set(&to, &(tb + amount - amount / 100));
    }
}

/// Charges the sender an extra 1% on every transfer (outbound fee).
#[contract]
pub struct SenderFee;
#[contractimpl]
impl SenderFee {
    pub fn mint(env: Env, to: Address, amount: i128) {
        let b: i128 = env.storage().persistent().get(&to).unwrap_or(0);
        env.storage().persistent().set(&to, &(b + amount));
    }
    pub fn balance(env: Env, id: Address) -> i128 {
        env.storage().persistent().get(&id).unwrap_or(0)
    }
    pub fn transfer(env: Env, from: Address, to: MuxedAddress, amount: i128) {
        from.require_auth();
        let to = to.address();
        let fb: i128 = env.storage().persistent().get(&from).unwrap_or(0);
        env.storage()
            .persistent()
            .set(&from, &(fb - amount - amount / 100));
        let tb: i128 = env.storage().persistent().get(&to).unwrap_or(0);
        env.storage().persistent().set(&to, &(tb + amount));
    }
}

#[test]
fn t34a_fee_on_receipt_token_rejected() {
    let w = world();
    let tk = w.env.register(FeeOnReceipt, ());
    FeeOnReceiptClient::new(&w.env, &tk).mint(&w.info.payer, &1_000);
    let info = w.with(|i| i.token = tk.clone());
    assert_eq!(
        w.c.try_authorize(&info, &1_000),
        Err(Ok(Error::ReceivedMismatch))
    );
    assert!(w.state(&info).is_none());
    assert_eq!(
        FeeOnReceiptClient::new(&w.env, &tk).balance(&w.info.payer),
        1_000
    );
}

#[test]
fn t34b_sender_fee_token_rejected_on_every_payout() {
    let w = world();
    let tk = w.env.register(SenderFee, ());
    let tc = SenderFeeClient::new(&w.env, &tk);
    tc.mint(&w.info.payer, &10_000);
    let info = w.with(|i| {
        i.token = tk.clone();
        i.max_fee_bps = 0;
        i.fee_receiver = None;
    });
    // Inbound is exact, so the hold is accepted ...
    w.c.authorize(&info, &1_000);
    // ... but no payout may take more from the pool than the state subtracts.
    assert_eq!(
        w.c.try_capture(&info, &500, &0),
        Err(Ok(Error::ReceivedMismatch))
    );
    assert_eq!(w.c.try_void_hold(&info), Err(Ok(Error::ReceivedMismatch)));
    w.env.ledger().set_timestamp(3_000);
    assert_eq!(w.c.try_reclaim(&info), Err(Ok(Error::ReceivedMismatch)));
    assert_eq!(tc.balance(&w.c.address), 1_000);
    assert_eq!(w.state(&info).unwrap().capturable, 1_000);
}

#[test]
fn t34c_capture_extends_instance_ttl_after_17_idle_days() {
    let w = world();
    w.realistic_ttl_settings();
    let info = w.with(|i| {
        i.authorization_expiry = 1_000 + 20 * 86_400;
        i.refund_expiry = 1_000 + 30 * 86_400;
    });
    w.c.authorize(&info, &1_000);
    assert_eq!(w.instance_ttl(), DAY_LEDGERS * 30);
    w.advance(17 * 86_400);
    assert_eq!(w.instance_ttl(), DAY_LEDGERS * 13);
    w.c.capture(&info, &100, &0);
    assert_eq!(w.instance_ttl(), DAY_LEDGERS * 30);
}

#[test]
fn t34d_every_state_change_extends_instance_ttl() {
    let w = world();
    w.realistic_ttl_settings();
    let info = w.with(|i| {
        i.authorization_expiry = 1_000 + 60 * 86_400;
        i.refund_expiry = 1_000 + 100 * 86_400;
    });
    w.c.authorize(&info, &1_000);
    w.advance(16 * 86_400);
    w.c.capture(&info, &100, &0);
    assert_eq!(w.instance_ttl(), DAY_LEDGERS * 30, "capture");
    w.advance(16 * 86_400);
    w.c.refund(&info, &10, &info.receiver);
    assert_eq!(w.instance_ttl(), DAY_LEDGERS * 30, "refund");
    w.advance(16 * 86_400);
    w.c.void_hold(&info);
    assert_eq!(w.instance_ttl(), DAY_LEDGERS * 30, "void");
    let info2 = w.with(|i| {
        i.pre_approval_expiry = w.env.ledger().timestamp() + 100;
        i.authorization_expiry = w.env.ledger().timestamp() + 200;
        i.refund_expiry = w.env.ledger().timestamp() + 300;
        i.salt = 2;
    });
    w.c.authorize(&info2, &10);
    w.advance(16 * 86_400);
    w.c.reclaim(&info2);
    assert_eq!(w.instance_ttl(), DAY_LEDGERS * 30, "reclaim");
    let info3 = w.with(|i| {
        i.pre_approval_expiry = w.env.ledger().timestamp() + 100;
        i.authorization_expiry = w.env.ledger().timestamp() + 200;
        i.refund_expiry = w.env.ledger().timestamp() + 300;
        i.salt = 3;
    });
    w.advance(16 * 86_400 - 1_000);
    let info3 = PaymentInfo {
        pre_approval_expiry: w.env.ledger().timestamp() + 100,
        authorization_expiry: w.env.ledger().timestamp() + 200,
        refund_expiry: w.env.ledger().timestamp() + 300,
        ..info3
    };
    w.c.charge(&info3, &10, &0);
    assert_eq!(w.instance_ttl(), DAY_LEDGERS * 30, "charge");
}

#[test]
fn t34e_payer_equals_operator_with_one_auth() {
    let w = world();
    let info = w.with(|i| i.operator = i.payer.clone());
    let id = w.c.authorize(&info, &100);
    // exactly one auth entry recorded for the shared address
    let auths = w.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, info.payer);
    w.c.capture(&info, &40, &0);
    w.c.void_hold(&info);
    assert_eq!(
        w.c.get_state(&id).unwrap(),
        PaymentState {
            capturable: 0,
            refundable: 40
        }
    );
    let info2 = w.with(|i| {
        i.operator = i.payer.clone();
        i.salt = 2;
    });
    w.c.charge(&info2, &10, &0);
    assert_eq!(w.env.auths().len(), 1);
}

#[test]
fn t34f_fuzz_harness_registers_contract_with_unit_args() {
    // Guards against a stale fuzz harness (review N2). Skipped when the fuzz crate is absent
    // (e.g. inside cargo-mutants' copy of this crate).
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../fuzz/fuzz_targets/ops.rs"
    );
    match std::fs::read_to_string(path) {
        Ok(src) => assert!(
            src.contains("register(HoldCapture, ())"),
            "fuzz harness does not register HoldCapture with ()"
        ),
        Err(_) => std::println!("fuzz harness not found at {path}; skipped"),
    }
}

#[test]
fn t35_zero_fee_capture_makes_no_zero_value_transfer() {
    let w = world();
    w.c.authorize(&w.info, &1_000);
    w.c.capture(&w.info, &500, &0);
    let transfers = w
        .env
        .events()
        .all()
        .filter_by_contract(&w.info.token)
        .events()
        .len();
    assert_eq!(transfers, 1, "only the receiver transfer");
    // a fee below one unit is also skipped
    w.c.capture(&w.info, &99, &100);
    let transfers = w
        .env
        .events()
        .all()
        .filter_by_contract(&w.info.token)
        .events()
        .len();
    assert_eq!(transfers, 1);
    assert_eq!(w.bal(&w.fr()), 0);
    // and a positive fee makes exactly two
    // the carried remainder (9 900) plus 101 x 100 = 20 000 -> fee 2, net 99: two transfers
    w.c.capture(&w.info, &101, &100);
    let transfers = w
        .env
        .events()
        .all()
        .filter_by_contract(&w.info.token)
        .events()
        .len();
    assert_eq!(transfers, 2);
    assert_eq!(w.bal(&w.fr()), 2);
    // a capture whose whole amount is fee makes only the fee transfer (no zero-value net transfer)
    let info = w.with(|i| {
        i.salt = 2;
        i.min_fee_bps = 10_000;
        i.max_fee_bps = 10_000;
    });
    w.c.authorize(&info, &10);
    w.c.capture(&info, &10, &10_000);
    let transfers = w
        .env
        .events()
        .all()
        .filter_by_contract(&w.info.token)
        .events()
        .len();
    assert_eq!(transfers, 1);
    assert_eq!(w.bal(&w.fr()), 12);
}

#[test]
fn t36_get_state_unknown_is_none_and_wanted_ttl_caps() {
    let w = world();
    assert!(w.c.get_state(&w.c.payment_id(&w.info)).is_none());
    w.realistic_ttl_settings();
    w.env.as_contract(&w.c.address, || {
        assert_eq!(wanted_ttl(&w.env, 0), DAY_LEDGERS);
        assert_eq!(wanted_ttl(&w.env, 1_000 + 4 * 1_000), 1_000 + DAY_LEDGERS);
        assert_eq!(wanted_ttl(&w.env, u64::MAX), w.env.storage().max_ttl());
        assert!(w.env.storage().max_ttl() < 3_110_400);
    });
}
