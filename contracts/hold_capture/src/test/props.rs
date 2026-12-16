//! Property test (SPEC §7 #30): random operation sequences over 4 payments, including payments whose
//! receiver / fee receiver / payer is the contract itself and a second token. The Tracker asserts
//! I1-I3 and I7 after every operation and that every failed call changed nothing.
use super::*;
use proptest::prelude::*;

#[derive(Clone, Debug)]
enum Op {
    Authorize(usize, i128),
    Charge(usize, i128, u32),
    Capture(usize, i128, u32),
    Void(usize),
    Reclaim(usize),
    Refund(usize, i128, bool),
    Wait(u64),
}

fn op() -> impl Strategy<Value = Op> {
    let k = 0usize..4;
    let amt = prop_oneof![1i128..=1_500, Just(0i128), Just(-1i128), Just(1_000i128)];
    let bps = prop_oneof![
        0u32..=400,
        Just(0u32),
        Just(50u32),
        Just(300u32),
        Just(10_000u32)
    ];
    prop_oneof![
        3 => (k.clone(), amt.clone()).prop_map(|(k, a)| Op::Authorize(k, a)),
        1 => (k.clone(), amt.clone(), bps.clone()).prop_map(|(k, a, b)| Op::Charge(k, a, b)),
        4 => (k.clone(), amt.clone(), bps).prop_map(|(k, a, b)| Op::Capture(k, a, b)),
        1 => k.clone().prop_map(Op::Void),
        1 => k.clone().prop_map(Op::Reclaim),
        2 => (k, amt, any::<bool>()).prop_map(|(k, a, r)| Op::Refund(k, a, r)),
        1 => (0u64..1_500).prop_map(Op::Wait),
    ]
}

fn infos(w: &W, variant: u8) -> Vec<PaymentInfo> {
    let env = &w.env;
    let me = w.c.address.clone();
    let sac2 = env.register_stellar_asset_contract_v2(Address::generate(env));
    let p0 = w.with(|i| {
        i.max_amount = 1_000;
        i.refund_expiry = 6_000;
    });
    // self-address party (rotates between receiver, fee receiver and payer)
    let p1 = w.with(|i| {
        i.salt = 2;
        i.max_amount = 1_000;
        match variant % 3 {
            0 => i.receiver = me.clone(),
            1 => i.fee_receiver = Some(me.clone()),
            _ => i.payer = me.clone(),
        }
    });
    // second payer, same token, shared receiver, fee bounds 50..=300
    let payer2 = Address::generate(env);
    StellarAssetClient::new(env, &w.info.token).mint(&payer2, &100_000);
    let p2 = w.with(|i| {
        i.salt = 3;
        i.payer = payer2.clone();
        i.min_fee_bps = 50;
        i.max_fee_bps = 300;
        i.fee_receiver = Some(Address::generate(env));
        i.max_amount = 1_200;
    });
    // other token, payer == operator, no fee
    let payer3 = Address::generate(env);
    StellarAssetClient::new(env, &sac2.address()).mint(&payer3, &100_000);
    let p3 = w.with(|i| {
        i.salt = 4;
        i.token = sac2.address();
        i.payer = payer3.clone();
        i.operator = payer3.clone();
        i.max_fee_bps = 0;
        i.fee_receiver = None;
    });
    // operators need funds for refunds
    for i in [&p0, &p2] {
        StellarAssetClient::new(env, &i.token).mint(&i.operator, &10_000);
    }
    std::vec![p0, p1, p2, p3]
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(
        std::env::var("PROPTEST_CASES").ok().and_then(|v| v.parse().ok()).unwrap_or(256)
    ))]
    #[test]
    fn props_invariants_hold_after_every_op(variant in 0u8..3, ops in prop::collection::vec(op(), 1..40)) {
        let w = world_on(quiet_env());
        let mut t = Tracker::new(&w, infos(&w, variant));
        // receivers need balances to fund their own refunds; give them none: refunds come from captures.
        for o in ops {
            match o {
                Op::Authorize(k, a) => { t.authorize(k, a); }
                Op::Charge(k, a, b) => { t.charge(k, a, b); }
                Op::Capture(k, a, b) => { t.capture(k, a, b); }
                Op::Void(k) => { t.void(k); }
                Op::Reclaim(k) => { t.reclaim(k); }
                Op::Refund(k, a, r) => { t.refund(k, a, r); }
                Op::Wait(s) => w.env.ledger().with_mut(|l| l.timestamp += s),
            }
        }
        t.check();
    }
}
