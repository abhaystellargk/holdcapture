//! Fuzz target: random operation sequences over 3 payments (receiver / fee receiver may be the
//! contract itself, fee bps varied). After every operation it asserts I1 (contract balance == sum
//! of capturable), I2 (captured + capturable + released == authorized <= max) and I3 (refunded <=
//! captured), and that no hold with the contract as a party ever exists.
#![no_main]
use arbitrary::Arbitrary;
use hold_capture::{HoldCapture, HoldCaptureClient, PaymentInfo};
use libfuzzer_sys::fuzz_target;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    Address, Env,
};

#[derive(Arbitrary, Debug)]
enum Op {
    Authorize { k: u8, amount: i64 },
    Charge { k: u8, amount: i64, bps: u16 },
    Capture { k: u8, amount: i64, bps: u16 },
    Void { k: u8 },
    Reclaim { k: u8 },
    Refund { k: u8, amount: i64, from_receiver: bool },
    Wait { secs: u16 },
}

#[derive(Arbitrary, Debug)]
struct Input {
    roles: [u8; 3],
    fee_bounds: [(u16, u16); 3],
    ops: Vec<Op>,
}

#[derive(Default, Clone)]
struct Acc {
    authorized: i128,
    captured: i128,
    released: i128,
    refunded: i128,
}

fuzz_target!(|input: Input| {
    if input.ops.len() > 64 {
        return;
    }
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_000);
    let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let token = sac.address();
    let c = HoldCaptureClient::new(&env, &env.register(HoldCapture, ()));
    let me = c.address.clone();
    let tok = TokenClient::new(&env, &token);
    let mut infos = Vec::new();
    for k in 0..3 {
        let payer = Address::generate(&env);
        let operator = Address::generate(&env);
        StellarAssetClient::new(&env, &token).mint(&payer, &1_000_000);
        StellarAssetClient::new(&env, &token).mint(&operator, &1_000_000);
        let (a, b) = input.fee_bounds[k];
        let (lo, hi) = (u32::from(a.min(b)) % 10_001, u32::from(a.max(b)) % 10_001);
        let (lo, hi) = (lo.min(hi), lo.max(hi));
        let receiver = if input.roles[k] % 5 == 1 { me.clone() } else { Address::generate(&env) };
        let fee_receiver = match input.roles[k] % 5 {
            2 => Some(me.clone()),
            3 => None,
            _ => Some(Address::generate(&env)),
        };
        infos.push(PaymentInfo {
            operator,
            payer,
            receiver,
            token: token.clone(),
            max_amount: 500_000,
            pre_approval_expiry: 2_000,
            authorization_expiry: 3_000,
            refund_expiry: 5_000,
            min_fee_bps: lo,
            max_fee_bps: hi,
            fee_receiver,
            salt: k as u64,
        });
    }
    let mut acc = vec![Acc::default(); 3];
    let held = |i: &PaymentInfo| c.get_state(&c.payment_id(i)).map_or(0, |s| s.capturable);
    for op in input.ops {
        match op {
            Op::Authorize { k, amount } => {
                let k = usize::from(k % 3);
                if matches!(c.try_authorize(&infos[k], &i128::from(amount)), Ok(Ok(_))) {
                    acc[k].authorized += i128::from(amount);
                }
            }
            Op::Charge { k, amount, bps } => {
                let k = usize::from(k % 3);
                if matches!(c.try_charge(&infos[k], &i128::from(amount), &u32::from(bps)), Ok(Ok(_))) {
                    acc[k].authorized += i128::from(amount);
                    acc[k].captured += i128::from(amount);
                }
            }
            Op::Capture { k, amount, bps } => {
                let k = usize::from(k % 3);
                if matches!(c.try_capture(&infos[k], &i128::from(amount), &u32::from(bps)), Ok(Ok(()))) {
                    acc[k].captured += i128::from(amount);
                }
            }
            Op::Void { k } => {
                let k = usize::from(k % 3);
                let h = held(&infos[k]);
                if matches!(c.try_void_hold(&infos[k]), Ok(Ok(()))) {
                    acc[k].released += h;
                }
            }
            Op::Reclaim { k } => {
                let k = usize::from(k % 3);
                let h = held(&infos[k]);
                if matches!(c.try_reclaim(&infos[k]), Ok(Ok(()))) {
                    acc[k].released += h;
                }
            }
            Op::Refund { k, amount, from_receiver } => {
                let k = usize::from(k % 3);
                let src = if from_receiver { infos[k].receiver.clone() } else { infos[k].operator.clone() };
                if matches!(c.try_refund(&infos[k], &i128::from(amount), &src), Ok(Ok(()))) {
                    acc[k].refunded += i128::from(amount);
                }
            }
            Op::Wait { secs } => env.ledger().with_mut(|l| l.timestamp += u64::from(secs)),
        }
        // I1
        let total: i128 = infos.iter().map(held).sum();
        assert_eq!(tok.balance(&me), total, "I1");
        for (i, a) in infos.iter().zip(&acc) {
            let st = c.get_state(&c.payment_id(i));
            if i.receiver == me || i.fee_receiver.as_ref() == Some(&me) {
                assert!(st.is_none(), "self-address hold accepted");
            }
            let (cap, refundable) = st.map_or((0, 0), |s| (s.capturable, s.refundable));
            assert_eq!(a.captured + cap + a.released, a.authorized, "I2");
            assert!(a.authorized <= i.max_amount, "I2 max");
            assert!(a.refunded <= a.captured, "I3");
            assert_eq!(refundable, a.captured - a.refunded, "I3 refundable");
        }
    }
});
