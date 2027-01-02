# Circle Testnet USDC for the book fill test

[The buy fill](../crates/book/src/test.rs) uses `circleTestnetUsdcSac` from
[the Testnet deployment](../../../.deployments/testnet.json). The fixture
keeps the SAC instance and its issuer account from
[ledger 6,298,374](https://horizon-testnet.stellar.org/ledgers/6298374).
The book, registry, router, inventory and buyer are local. The test mocks
authorization and checks the recorded fill authorization and event.

From `contracts/soroban`, with Cargo dependencies cached, run the focused test.

```sh
cargo test --locked --offline --lib -p parallax-book test_buy_fill_with_circle_testnet_usdc
```

## Refresh the snapshot

The snapshot is an SDK ledger file. Only a refresh needs network access.
In a separate Rust binary project, add `kanatoko` version `=30.1.1` with
`default-features = false` and `features = ["capture"]`. Use the following
as `src/main.rs`. The two reads cover token metadata and the issuer's
authorization flags.

```rust
use kanatoko::soroban_sdk::{testutils::Address as _, token, Address};

const USDC: &str = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

fn main() {
    let run = kanatoko::testnet().run(|fork| {
        let env = fork.env();
        let usdc = fork.contract(USDC);
        let token = token::Client::new(env, &usdc);
        assert_eq!(token.decimals(), 7);
        let sac = token::StellarAssetClient::new(env, &usdc);
        assert!(sac.authorized(&Address::generate(env)));
    }).unwrap();
    let fixture = run.fixture();
    println!("{} {}", fixture.provenance().ledger_sequence(), fixture.provenance().ledger_hash());
    fixture.frozen_fixture().ledger_snapshot().write_file("circle-usdc.json").unwrap();
}
```

Run `cargo run` there and compare the printed sequence and hash with
Testnet Horizon. Keep only the two inputs used by the native test.
The capture also includes the admin contract and its code, which the
test does not execute.

```sh
jq '.ledger_entries |= map(select(.entry.data.account != null or .entry.data.contract_data.val.contract_instance.executable == "stellar_asset"))' circle-usdc.json > filtered.json
```

Check that the two entries match the USDC address and issuer, replace
`test_snapshots/circle-usdc.json` with `filtered.json`, update the ledger
link above and rerun the offline test.
