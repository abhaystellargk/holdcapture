//! Per-operation CPU / memory of the optimised release WASM (not native code), run with
//!   stellar contract build && cargo test --features wasm-budget --test wasm_budget -- --nocapture
#![cfg(feature = "wasm-budget")]
mod wasm {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/hold_capture.wasm");
}
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::StellarAssetClient,
    Address, Env,
};

const CPU_LIMIT: u64 = 2_000_000;
const MEM_LIMIT: u64 = 4 * 1024 * 1024;

#[test]
fn wasm_budget_per_op() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_000);
    let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let payer = Address::generate(&env);
    StellarAssetClient::new(&env, &sac.address()).mint(&payer, &10_000_000_000);
    let c = wasm::Client::new(&env, &env.register(wasm::WASM, ()));
    let info = wasm::PaymentInfo {
        operator: Address::generate(&env),
        payer,
        receiver: Address::generate(&env),
        token: sac.address(),
        max_amount: 1_000_000_000,
        pre_approval_expiry: 2_000,
        authorization_expiry: 3_000,
        refund_expiry: 1_000 + 30 * 86_400,
        min_fee_bps: 0,
        max_fee_bps: 100,
        fee_receiver: Some(Address::generate(&env)),
        salt: 1,
    };
    let mut info2 = info.clone();
    info2.salt = 2;
    let mut info3 = info.clone();
    info3.salt = 3;
    let measure = |name: &str, f: &dyn Fn()| {
        env.cost_estimate().budget().reset_default();
        f();
        let b = env.cost_estimate().budget();
        let (cpu, mem) = (b.cpu_instruction_cost(), b.memory_bytes_cost());
        println!("{name}: cpu_insns={cpu} mem_bytes={mem}");
        assert!(cpu < CPU_LIMIT && mem < MEM_LIMIT, "{name} over budget");
    };
    measure("authorize", &|| {
        c.authorize(&info, &1_000_000_000);
    });
    measure("capture", &|| c.capture(&info, &632_000_000, &100));
    measure("void_hold", &|| c.void_hold(&info));
    measure("refund", &|| c.refund(&info, &200_000_000, &info.receiver));
    measure("charge", &|| {
        c.charge(&info2, &100_000_000, &100);
    });
    measure("authorize#2", &|| {
        c.authorize(&info3, &100_000_000);
    });
    env.ledger().set_timestamp(3_000);
    measure("reclaim", &|| c.reclaim(&info3));
    measure("payment_id", &|| {
        c.payment_id(&info);
    });
    measure("get_state", &|| {
        c.get_state(&c.payment_id(&info));
    });
}
