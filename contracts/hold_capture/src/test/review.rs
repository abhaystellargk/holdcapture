//! Independent-review adversarial tests r1-r9 (docs: INDEPENDENT_REVIEW.md, 12 Dec 2026), re-typed for
//! this contract (HoldCapture). Assertions are the reviewer's; only names were adapted.
extern crate std;
use super::super::*;
use soroban_sdk::{
    testutils::{storage::Persistent as _, Address as _, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    Address, Env, IntoVal,
};

struct S {
    env: Env,
    c: HoldCaptureClient<'static>,
    info: PaymentInfo,
    tok: TokenClient<'static>,
}

fn setup() -> S {
    let env = Env::default();
    env.ledger().set_timestamp(1_000);
    let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let payer = Address::generate(&env);
    let c = HoldCaptureClient::new(&env, &env.register(HoldCapture, ()));
    let info = PaymentInfo {
        operator: Address::generate(&env),
        payer: payer.clone(),
        receiver: Address::generate(&env),
        token: sac.address(),
        max_amount: 1_000_000_000,
        pre_approval_expiry: 2_000,
        authorization_expiry: 3_000,
        refund_expiry: 10_000,
        min_fee_bps: 0,
        max_fee_bps: 100,
        fee_receiver: Some(Address::generate(&env)),
        salt: 1,
    };
    env.mock_all_auths();
    StellarAssetClient::new(&env, &sac.address()).mint(&payer, &5_000_000_000);
    let tok = TokenClient::new(&env, &sac.address());
    S { env, c, info, tok }
}

/// r1: with real testnet TTL settings a 10-day refund window is covered by the entry TTL.
#[test]
fn r1_ttl_covers_10_day_window_with_network_settings() {
    let s = setup();
    s.env.ledger().with_mut(|l| {
        l.min_persistent_entry_ttl = 120_960;
        l.max_entry_ttl = 3_110_400;
    });
    let mut info = s.info.clone();
    info.refund_expiry = 1_000 + 10 * 86_400;
    info.salt = 77;
    let id = s.c.authorize(&info, &100);
    let ttl = s.env.as_contract(&s.c.address, || {
        s.env
            .storage()
            .persistent()
            .get_ttl(&DataKey::Payment(id.clone()))
    });
    let window_ledgers = u32::try_from(10 * 86_400 / 5).unwrap();
    std::println!("r1 ttl={ttl} window_ledgers={window_ledgers}");
    assert!(
        ttl >= window_ledgers,
        "entry TTL {ttl} < refund window {window_ledgers}"
    );
}

/// r2: receiver == the contract must be rejected (else funds strand and I1 breaks).
#[test]
fn r2_receiver_is_contract_rejected() {
    let s = setup();
    let mut info = s.info.clone();
    info.receiver = s.c.address.clone();
    info.salt = 2;
    let r = s.c.try_authorize(&info, &100);
    assert_eq!(r, Err(Ok(Error::InvalidParty)));
    if r.is_ok() {
        s.c.capture(&info, &100, &0);
        let st = s.c.get_state(&s.c.payment_id(&info)).unwrap();
        assert_eq!(s.tok.balance(&s.c.address), st.capturable, "I1 broken");
    }
}

/// r3: fee_receiver == the contract must be rejected.
#[test]
fn r3_fee_receiver_is_contract_rejected() {
    let s = setup();
    let mut info = s.info.clone();
    info.fee_receiver = Some(s.c.address.clone());
    info.salt = 3;
    let r = s.c.try_authorize(&info, &1_000_000);
    assert_eq!(r, Err(Ok(Error::InvalidParty)));
    if r.is_ok() {
        s.c.capture(&info, &1_000_000, &100);
        assert_eq!(s.tok.balance(&s.c.address), 0, "I1 broken: fee stranded");
    }
}

/// r4: payer == the contract never creates a hold backed by other payers' escrow.
#[test]
fn r4_payer_is_contract_cannot_hold() {
    let s = setup();
    s.c.authorize(&s.info, &500);
    let mut evil = s.info.clone();
    evil.payer = s.c.address.clone();
    evil.salt = 4;
    let r = s.c.try_authorize(&evil, &500);
    assert!(
        !matches!(r, Ok(Ok(_))),
        "hold created with the contract as payer"
    );
    assert_eq!(s.tok.balance(&s.c.address), 500);
}

/// r5: min_fee_bps is not evadable by tiny captures (10 x 99 units at 1%).
#[test]
fn r5_min_fee_not_evadable_by_tiny_captures() {
    let s = setup();
    let mut info = s.info.clone();
    info.min_fee_bps = 100;
    info.max_fee_bps = 100;
    info.salt = 5;
    s.c.authorize(&info, &10_000);
    for _ in 0..10 {
        s.c.capture(&info, &99, &100);
    }
    let fr = s.tok.balance(info.fee_receiver.as_ref().unwrap());
    std::println!("r5 fee received={fr}");
    assert!(fr > 0, "minimum fee evaded via rounding");
}

/// r6: role separation under precise auths.
#[test]
fn r6_role_separation() {
    let s = setup();
    s.c.authorize(&s.info, &500);
    s.env.ledger().set_timestamp(3_000);
    s.env.set_auths(&[]);
    let op_reclaim =
        s.c.mock_auths(&[MockAuth {
            address: &s.info.operator,
            invoke: &MockAuthInvoke {
                contract: &s.c.address,
                fn_name: "reclaim",
                args: (s.info.clone(),).into_val(&s.env),
                sub_invokes: &[],
            },
        }])
        .try_reclaim(&s.info);
    assert!(op_reclaim.is_err(), "operator reclaimed");
    s.env.ledger().set_timestamp(2_500);
    let payer_void =
        s.c.mock_auths(&[MockAuth {
            address: &s.info.payer,
            invoke: &MockAuthInvoke {
                contract: &s.c.address,
                fn_name: "void_hold",
                args: (s.info.clone(),).into_val(&s.env),
                sub_invokes: &[],
            },
        }])
        .try_void_hold(&s.info);
    assert!(payer_void.is_err(), "payer voided as operator");
    let payer_cap =
        s.c.mock_auths(&[MockAuth {
            address: &s.info.payer,
            invoke: &MockAuthInvoke {
                contract: &s.c.address,
                fn_name: "capture",
                args: (s.info.clone(), 100i128, 0u32).into_val(&s.env),
                sub_invokes: &[],
            },
        }])
        .try_capture(&s.info, &100, &0);
    assert!(payer_cap.is_err(), "payer captured as operator");
    let refund_without_source_auth =
        s.c.mock_auths(&[MockAuth {
            address: &s.info.operator,
            invoke: &MockAuthInvoke {
                contract: &s.c.address,
                fn_name: "refund",
                args: (s.info.clone(), 1i128, s.info.receiver.clone()).into_val(&s.env),
                sub_invokes: &[],
            },
        }])
        .try_refund(&s.info, &1, &s.info.receiver);
    assert!(
        refund_without_source_auth.is_err(),
        "refund pulled from receiver without its auth"
    );
}

/// r7: capture/reclaim race at the boundary, then post-reclaim state and refunds.
#[test]
fn r7_boundary_race_and_post_reclaim_state() {
    let s = setup();
    s.c.authorize(&s.info, &1_000);
    s.c.capture(&s.info, &400, &0);
    s.env.ledger().set_timestamp(2_999);
    s.c.capture(&s.info, &100, &0);
    s.env.ledger().set_timestamp(3_000);
    assert_eq!(
        s.c.try_capture(&s.info, &1, &0),
        Err(Ok(Error::AuthorizationExpired))
    );
    s.c.reclaim(&s.info);
    assert_eq!(s.c.try_reclaim(&s.info), Err(Ok(Error::NothingToRelease)));
    assert_eq!(s.c.try_void_hold(&s.info), Err(Ok(Error::NothingToRelease)));
    s.c.refund(&s.info, &500, &s.info.receiver);
    assert_eq!(
        s.c.try_refund(&s.info, &1, &s.info.operator),
        Err(Ok(Error::ExceedsRefundable))
    );
    assert_eq!(s.tok.balance(&s.info.payer), 5_000_000_000);
    assert_eq!(s.tok.balance(&s.c.address), 0);
}

/// r8: huge amounts: fee maths overflow returns Overflow, never wraps; funds stay reclaimable.
#[test]
fn r8_overflow_safe() {
    let s = setup();
    let big: i128 = i128::MAX / 2;
    StellarAssetClient::new(&s.env, &s.info.token).mint(&s.info.payer, &(big - 5_000_000_000));
    let mut info = s.info.clone();
    info.max_amount = big;
    info.salt = 8;
    s.c.authorize(&info, &big);
    assert_eq!(s.c.try_capture(&info, &big, &100), Err(Ok(Error::Overflow)));
    s.env.ledger().set_timestamp(3_000);
    s.c.reclaim(&info);
    assert_eq!(s.tok.balance(&s.c.address), 0);
}

/// r9: the fuzz harness registers the contract with (); that must work.
#[test]
fn r9_fuzz_setup_still_valid() {
    let env = Env::default();
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        env.register(HoldCapture, ());
    }));
    assert!(
        r.is_ok(),
        "env.register(HoldCapture, ()) panics: fuzz harness would be stale"
    );
}
