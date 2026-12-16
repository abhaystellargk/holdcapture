//! Independent re-review adversarial tests A1-A8, T1-T2 (INDEPENDENT_REVIEW.md, 12 Dec 2026), re-typed
//! for this contract. Assertions are the reviewer's.
extern crate std;
use super::super::*;
use soroban_sdk::{
    contract, contractimpl, symbol_short,
    testutils::{storage::Persistent as _, Address as _, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    Address, Env, IntoVal, MuxedAddress,
};

/// Hostile token: mode 1 tries to drain the REAL token from the hold contract during a payout,
/// mode 2 tries to re-enter the hold contract mid-payout.
#[contract]
pub struct Evil;
#[contractimpl]
impl Evil {
    pub fn cfg(env: Env, real: Address, attacker: Address, hold: Address, info: PaymentInfo) {
        env.storage().instance().set(&symbol_short!("real"), &real);
        env.storage()
            .instance()
            .set(&symbol_short!("att"), &attacker);
        env.storage().instance().set(&symbol_short!("hold"), &hold);
        env.storage().instance().set(&symbol_short!("info"), &info);
    }
    pub fn arm(env: Env, mode: u32) {
        env.storage().instance().set(&symbol_short!("mode"), &mode);
    }
    pub fn mint(env: Env, to: Address, amount: i128) {
        let b: i128 = env.storage().persistent().get(&to).unwrap_or(0);
        env.storage().persistent().set(&to, &(b + amount));
    }
    pub fn balance(env: Env, id: Address) -> i128 {
        env.storage().persistent().get(&id).unwrap_or(0)
    }
    pub fn reentered(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&symbol_short!("re"))
            .unwrap_or(0)
    }
    pub fn transfer(env: Env, from: Address, to: MuxedAddress, amount: i128) {
        let to = to.address();
        let mode: u32 = env
            .storage()
            .instance()
            .get(&symbol_short!("mode"))
            .unwrap_or(0);
        let hold: Option<Address> = env.storage().instance().get(&symbol_short!("hold"));
        if mode == 1 && Some(from.clone()) == hold {
            let real: Address = env
                .storage()
                .instance()
                .get(&symbol_short!("real"))
                .unwrap();
            let att: Address = env.storage().instance().get(&symbol_short!("att")).unwrap();
            TokenClient::new(&env, &real).transfer(&from, MuxedAddress::from(att), &1_000);
        }
        if mode == 2 && Some(from.clone()) == hold {
            let info: PaymentInfo = env
                .storage()
                .instance()
                .get(&symbol_short!("info"))
                .unwrap();
            let c = HoldCaptureClient::new(&env, hold.as_ref().unwrap());
            let ok = matches!(c.try_void_hold(&info), Ok(Ok(())))
                || matches!(c.try_reclaim(&info), Ok(Ok(())));
            if ok {
                env.storage().instance().set(&symbol_short!("re"), &1u32);
            }
        }
        let fb: i128 = env.storage().persistent().get(&from).unwrap_or(0);
        env.storage().persistent().set(&from, &(fb - amount));
        let tb: i128 = env.storage().persistent().get(&to).unwrap_or(0);
        env.storage().persistent().set(&to, &(tb + amount));
    }
}

/// Token that charges the SENDER an extra 1% on every transfer.
#[contract]
pub struct SenderPays;
#[contractimpl]
impl SenderPays {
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

struct W2 {
    env: Env,
    c: HoldCaptureClient<'static>,
    real: Address,
    info: PaymentInfo,
}

fn world2() -> W2 {
    world2_on(Env::default())
}

fn world2_on(env: Env) -> W2 {
    env.mock_all_auths();
    env.ledger().set_timestamp(1_000);
    let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let c = HoldCaptureClient::new(&env, &env.register(HoldCapture, ()));
    let victim = Address::generate(&env);
    StellarAssetClient::new(&env, &sac.address()).mint(&victim, &10_000);
    let info = PaymentInfo {
        operator: Address::generate(&env),
        payer: victim,
        receiver: Address::generate(&env),
        token: sac.address(),
        max_amount: 10_000,
        pre_approval_expiry: 2_000,
        authorization_expiry: 3_000,
        refund_expiry: 10_000,
        min_fee_bps: 0,
        max_fee_bps: 100,
        fee_receiver: Some(Address::generate(&env)),
        salt: 1,
    };
    W2 {
        env,
        c,
        real: sac.address(),
        info,
    }
}

fn evil_info(w: &W2, evil: &Address, att: &Address, op: &Address, salt: u64) -> PaymentInfo {
    let mut ei = w.info.clone();
    ei.token = evil.clone();
    ei.payer = att.clone();
    ei.operator = op.clone();
    ei.receiver = att.clone();
    ei.max_amount = 10_000;
    ei.salt = salt;
    ei.max_fee_bps = 0;
    ei.fee_receiver = None;
    ei
}

/// A1: a malicious token cannot pull the real token out of the pool during its own payout.
#[test]
fn a1_evil_token_cannot_drain_real_token_pool() {
    let w = world2();
    let env = &w.env;
    w.c.authorize(&w.info, &1_000);
    let real = TokenClient::new(env, &w.real);
    assert_eq!(real.balance(&w.c.address), 1_000);
    let evil = env.register(Evil, ());
    let att = Address::generate(env);
    let op = Address::generate(env);
    let ei = evil_info(&w, &evil, &att, &op, 66);
    EvilClient::new(env, &evil).cfg(&w.real, &att, &w.c.address, &ei);
    EvilClient::new(env, &evil).mint(&att, &5_000);
    w.c.authorize(&ei, &5_000);
    EvilClient::new(env, &evil).arm(&1);
    env.set_auths(&[]);
    let r =
        w.c.mock_auths(&[MockAuth {
            address: &op,
            invoke: &MockAuthInvoke {
                contract: &w.c.address,
                fn_name: "capture",
                args: (ei.clone(), 100i128, 0u32).into_val(env),
                sub_invokes: &[],
            },
        }])
        .try_capture(&ei, &100, &0);
    std::println!("A1 drain attempt result ok={}", matches!(r, Ok(Ok(()))));
    assert_eq!(real.balance(&w.c.address), 1_000, "real token pool drained");
    assert_eq!(real.balance(&att), 0);
}

/// A1-control: the same attack with all auths mocked (documents that only auth rules stop it).
#[test]
fn a1_control_with_all_auths_mocked() {
    let w = world2();
    let env = &w.env;
    w.c.authorize(&w.info, &1_000);
    let evil = env.register(Evil, ());
    let att = Address::generate(env);
    let op = Address::generate(env);
    let ei = evil_info(&w, &evil, &att, &op, 66);
    let ec = EvilClient::new(env, &evil);
    ec.cfg(&w.real, &att, &w.c.address, &ei);
    ec.mint(&att, &5_000);
    w.c.authorize(&ei, &5_000);
    ec.arm(&1);
    let r = w.c.try_capture(&ei, &100, &0);
    std::println!(
        "A1-control result ok={} real pool now {}",
        matches!(r, Ok(Ok(()))),
        TokenClient::new(env, &w.real).balance(&w.c.address)
    );
    assert_eq!(TokenClient::new(env, &w.real).balance(&w.c.address), 1_000);
}

/// A2: re-entry into the hold contract from inside a token transfer fails.
#[test]
fn a2_evil_token_reentry_is_blocked() {
    let w = world2();
    let env = &w.env;
    let evil = env.register(Evil, ());
    let att = Address::generate(env);
    let mut ei = w.info.clone();
    ei.token = evil.clone();
    ei.payer = att.clone();
    ei.salt = 67;
    ei.max_fee_bps = 0;
    ei.fee_receiver = None;
    let ec = EvilClient::new(env, &evil);
    ec.cfg(&w.real, &att, &w.c.address, &ei);
    ec.mint(&att, &1_000);
    w.c.authorize(&ei, &1_000);
    ec.arm(&2);
    let _ = w.c.try_capture(&ei, &400, &0);
    assert_eq!(ec.reentered(), 0, "re-entry succeeded mid-transfer");
    std::println!("A2 final state {:?}", w.c.get_state(&w.c.payment_id(&ei)));
}

/// A3: a lying token only affects holds in that token; real-token holds settle exactly.
#[test]
fn a3_lying_token_isolated_from_real_pool() {
    let w = world2();
    let env = &w.env;
    w.c.authorize(&w.info, &1_000);
    let evil = env.register(Evil, ());
    let att = Address::generate(env);
    let mut ei = w.info.clone();
    ei.token = evil.clone();
    ei.payer = att.clone();
    ei.salt = 68;
    ei.max_amount = 10_000_000;
    ei.max_fee_bps = 0;
    ei.fee_receiver = None;
    let ec = EvilClient::new(env, &evil);
    ec.cfg(&w.real, &att, &w.c.address, &ei);
    ec.mint(&att, &9_999_999);
    w.c.authorize(&ei, &9_999_999);
    w.c.capture(&ei, &9_999_999, &0);
    w.c.capture(&w.info, &1_000, &0);
    let real = TokenClient::new(env, &w.real);
    assert_eq!(real.balance(&w.c.address), 0);
    assert_eq!(real.balance(&w.info.receiver), 1_000);
}

/// A4: a sender-fee token cannot make one hold's payout eat another hold's backing.
#[test]
fn a4_outbound_fee_token_breaks_conservation_between_holds() {
    let w = world2();
    let env = &w.env;
    let tk = env.register(SenderPays, ());
    let tc = SenderPaysClient::new(env, &tk);
    let p1 = Address::generate(env);
    let p2 = Address::generate(env);
    tc.mint(&p1, &1_000);
    tc.mint(&p2, &1_000);
    let mut i1 = w.info.clone();
    i1.token = tk.clone();
    i1.payer = p1;
    i1.salt = 90;
    i1.max_fee_bps = 0;
    i1.fee_receiver = None;
    let mut i2 = i1.clone();
    i2.payer = p2;
    i2.salt = 91;
    w.c.authorize(&i1, &1_000);
    w.c.authorize(&i2, &1_000);
    let _ = w.c.try_capture(&i1, &1_000, &0);
    let pool = tc.balance(&w.c.address);
    let owed = w.c.get_state(&w.c.payment_id(&i2)).unwrap().capturable;
    std::println!("A4 pool={pool} owed_to_hold2={owed}");
    assert!(
        pool >= owed,
        "pool {pool} cannot cover the remaining hold {owed}"
    );
}

/// A5: splitting a capture into 1-unit pieces never exceeds the signed max_fee_bps.
#[test]
fn a5_fee_cap_not_exceeded_by_splitting() {
    let w = world2();
    let mut info = w.info.clone();
    info.salt = 5;
    w.c.authorize(&info, &1_000);
    for _ in 0..50 {
        w.c.capture(&info, &1, &100);
    }
    let fee = TokenClient::new(&w.env, &w.real).balance(info.fee_receiver.as_ref().unwrap());
    std::println!("A5 fee paid on 50 units at max 1% = {fee}");
    assert!(fee * 10_000 <= 50 * 100 + 9_999, "fee {fee} far exceeds 1%");
}

/// A6: every self-address role is rejected on charge as well as authorize.
#[test]
fn a6_self_address_all_paths() {
    let w = world2();
    let me = w.c.address.clone();
    let mut a = w.info.clone();
    a.payer = me.clone();
    assert_eq!(w.c.try_charge(&a, &1, &0), Err(Ok(Error::InvalidParty)));
    let mut b = w.info.clone();
    b.receiver = me.clone();
    assert_eq!(w.c.try_charge(&b, &1, &0), Err(Ok(Error::InvalidParty)));
    let mut c = w.info.clone();
    c.fee_receiver = Some(me.clone());
    assert_eq!(w.c.try_charge(&c, &1, &0), Err(Ok(Error::InvalidParty)));
    let mut d = w.info.clone();
    d.max_fee_bps = 0;
    d.fee_receiver = Some(me.clone());
    assert_eq!(w.c.try_authorize(&d, &1), Err(Ok(Error::InvalidParty)));
    let mut e = w.info.clone();
    e.token = me.clone();
    assert!(!matches!(w.c.try_authorize(&e, &1), Ok(Ok(_))));
}

/// A7: charge is atomic: a failing capture half leaves no hold and moves no funds.
#[test]
fn a7_charge_is_atomic() {
    let w = world2();
    let before = TokenClient::new(&w.env, &w.real).balance(&w.info.payer);
    assert_eq!(
        w.c.try_charge(&w.info, &100, &101),
        Err(Ok(Error::FeeOutOfBounds))
    );
    assert_eq!(
        TokenClient::new(&w.env, &w.real).balance(&w.info.payer),
        before
    );
    assert!(w.c.get_state(&w.c.payment_id(&w.info)).is_none());
    w.env.ledger().set_timestamp(2_000);
    assert_eq!(
        w.c.try_charge(&w.info, &100, &0),
        Err(Ok(Error::PreApprovalExpired))
    );
}

/// A8: payer == operator can authorize (single require_auth).
#[test]
fn a8_payer_equals_operator_supported() {
    let w = world2();
    let mut i = w.info.clone();
    i.operator = i.payer.clone();
    i.salt = 123;
    let r = w.c.try_authorize(&i, &10);
    assert!(matches!(r, Ok(Ok(_))), "payer==operator cannot authorize");
}

fn live_settings() -> (u32, u32) {
    let min: u32 = std::env::var("MIN_TTL").expect("MIN_TTL").parse().unwrap();
    let max: u32 = std::env::var("MAX_TTL").expect("MAX_TTL").parse().unwrap();
    (min, max)
}

/// T1: TTL sweep over every refund window 1..=120 days at two start times, live settings.
#[test]
fn t1_ttl_sweep_1_to_120_days_live_settings() {
    let (min, max) = live_settings();
    let mut worst = i64::MAX;
    let mut bad = std::vec::Vec::new();
    for days in 1u64..=120 {
        for start in [1_000u64, 1_800_000_000] {
            let w = world2_on(super::quiet_env());
            let env = &w.env;
            env.ledger().with_mut(|l| {
                l.min_persistent_entry_ttl = min;
                l.max_entry_ttl = max;
                l.timestamp = start;
            });
            let mut info = w.info.clone();
            info.pre_approval_expiry = start + 1_000;
            info.authorization_expiry = start + 2_000;
            info.refund_expiry = start + days * 86_400;
            info.salt = days;
            let id = w.c.authorize(&info, &100);
            let ttl = env.as_contract(&w.c.address, || {
                env.storage()
                    .persistent()
                    .get_ttl(&DataKey::Payment(id.clone()))
            });
            let need5 = i64::try_from(days * 86_400 / 5).unwrap();
            worst = worst.min(i64::from(ttl) - need5);
            if i64::from(ttl) < need5 || ttl > max {
                bad.push((days, start, ttl));
            }
        }
    }
    std::println!(
        "T1 min={min} max={max} worst margin over 5 s/ledger = {worst} ledgers; violations={bad:?}"
    );
    assert_eq!(bad.len(), 0, "violations: {bad:?}");
}

/// T2: entry alive at refund_expiry around the extension boundaries.
#[test]
fn t2_entry_alive_at_refund_expiry_boundaries() {
    let (min, max) = live_settings();
    for secs in [
        86_400u64,
        5 * 86_400,
        5 * 86_400 + 60_000,
        6 * 86_400,
        7 * 86_400 - 5,
        7 * 86_400,
        7 * 86_400 + 5,
        8 * 86_400,
        13 * 86_400,
        120 * 86_400,
    ] {
        let w = world2_on(super::quiet_env());
        let env = &w.env;
        env.ledger().with_mut(|l| {
            l.min_persistent_entry_ttl = min;
            l.max_entry_ttl = max;
        });
        let mut info = w.info.clone();
        info.refund_expiry = 1_000 + secs;
        info.salt = secs;
        let id = w.c.authorize(&info, &100);
        let ttl = env.as_contract(&w.c.address, || {
            env.storage()
                .persistent()
                .get_ttl(&DataKey::Payment(id.clone()))
        });
        let need = u32::try_from(secs / 5).unwrap();
        std::println!("T2 window={secs}s ttl={ttl} needed(5s)={need}");
        assert!(ttl >= need, "window {secs}s");
    }
}
