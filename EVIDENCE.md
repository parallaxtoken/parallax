# EVIDENCE

Organization: Parallax Protocol. Maintainer: warlock-netizen. Updated after every deployment and transaction. Amounts are small by design.

## Stellar Testnet: Agent Vault test orders through Circle CCTP V2 to Base Sepolia (2027-01-02)

`ParallaxAgentVault` [`CC6UNVIHRVNB6SKUWVN5JFNAIJVVSQMYKOHCUZYCZR7R5ARIFDMZAOTM`](https://stellar.expert/explorer/testnet/contract/CC6UNVIHRVNB6SKUWVN5JFNAIJVVSQMYKOHCUZYCZR7R5ARIFDMZAOTM) (Wasm `0c76374b…2c81`, deploy [`fe72466f…21ad`](https://stellar.expert/explorer/testnet/tx/fe72466fb6591ac958865d13bc3f0d362bf6fbca467c32de73a146f9532f21ad)), calling the Testnet `ParallaxCctpEntry` sandbox `CC5JH55B…BGIA`, Circle Testnet USDC and Circle's Testnet `TokenMessengerMinter`. Owner `GAUE4N72…AYANK`, agent `GDRDVM5U…RGO3X`, delivery `0x7BA4…F4B1` on Base Sepolia. Launch limits: 100 USDC per order, 500 USDC per owner per day.

| Step | Transaction | Result |
| :--- | :--- | :--- |
| Owner deposits 50 USDC | [`124662c2…6ca2`](https://stellar.expert/explorer/testnet/tx/124662c2375cb43009b31ab8441bf4d3115339a0dd0be15831f37a41b82b6ca2) | Balance 50 |
| Owner grants the agent a mandate (10 per order, 30 per day, 5 orders, approval above 8, NVDA up to 300) | [`99354f9f…ee9c`](https://stellar.expert/explorer/testnet/tx/99354f9ff2c7ff2a94f1366418641bee333d3c1a32bce39ae026baf5361cee9c) | Mandate active |
| Agent buys 5 USDC of NVDA, agent's signature only | [`16461dd2…656f`](https://stellar.expert/explorer/testnet/tx/16461dd208e335bfa260f2905ef27939a66dd77c1d017805a402570c4151656f) | Executed, order 1 |
| Agent asks for 9 USDC | [`10b851a6…f2f7`](https://stellar.expert/explorer/testnet/tx/10b851a607e9f05c5f3dab6db09d173ed2aedd1a4a41b7e3f6cb23ec4703f2f7) | Pending, order 2 |
| Owner approves order 2 | [`c6bee7da…f23a`](https://stellar.expert/explorer/testnet/tx/c6bee7dabb135d17c0c3b672f0dec7f420654cf9be04804274e4bd2de326f23a) | Executed |
| Agent asks for 11 USDC; agent asks for TSLA | simulated | Refused: order cap (`#7`), stock not allowed (`#6`) |
| Owner creates a weekly 4 USDC NVDA plan | [`c62ca1c6…6ec7`](https://stellar.expert/explorer/testnet/tx/c62ca1c69d895cd2d9e22ebc5d44a9f67547059fa738d9850ac6d325e4bf6ec7) | Plan 1 |
| Plan run by the agent key, not the owner | [`e2138d0c…1923`](https://stellar.expert/explorer/testnet/tx/e2138d0cbd487f09c5b85fbad5630313de1525db8e41fd568d083ee22dcd1923) | Executed, order 3; a second run right away is refused as not due (`#16`) |
| Owner re-grants with a 0.06 USDC forward fee | [`88b3d5a0…3b81`](https://stellar.expert/explorer/testnet/tx/88b3d5a0fb439d7fee08df0cbc395e7a77ef77e69809d77904e5c12b9c9f3b81) | Kept the day's 14 USDC spent and 2 orders |
| Agent buys 5 USDC | [`0bb3ad26…ff80`](https://stellar.expert/explorer/testnet/tx/0bb3ad26754ef889eac0c670e4153ce24d85b52488b99ebda5ea4dad640cff80) | Circle forwarded and minted on Base Sepolia: [`0x80ff8763…1cf8`](https://sepolia.basescan.org/tx/0x80ff876321bee9df04073585fb4209bfc343cc3de090706f9ce00bbaf1501cf8) |

After every order the vault's USDC equalled the owner's balance (32 USDC after orders 1–3).

**Finding:** orders 1–3 carried a 0.05 USDC forward fee. Circle attested all three, but its forwarding service refused them (`INSUFFICIENT_FEE`) because the Base Sepolia forward fee was 0.0524 USDC that day. The 18 USDC is attested and can still be minted on Base Sepolia with `receiveMessage`. Fixed below.

### Fix: each order pays Circle's live forwarding fee (2027-01-02)

The route now stores the owner's ceiling (`max_forward_fee`), and each order passes Circle's current fee from `GET /v2/burn/USDC/fees/27/6?forward=true`. New vault [`CAWFKYSMOXER5IURQH5KG25Q5CIPUVMMUH5GLRON3MJPR5JPY3U7WBSO`](https://stellar.expert/explorer/testnet/contract/CAWFKYSMOXER5IURQH5KG25Q5CIPUVMMUH5GLRON3MJPR5JPY3U7WBSO) (Wasm `baad0b8b…d5a0`, deploy [`a34dd7a2…2744`](https://stellar.expert/explorer/testnet/tx/a34dd7a24d6d23bf9009f931da7bd33fede9264f0cc5876aaa54463968162744)); the first vault's remaining 27 USDC was withdrawn ([`f7572d1e…ce43`](https://stellar.expert/explorer/testnet/tx/f7572d1edee814d4ca56ae2a5cdcea9ba69151e4be40624cdaf869dc1366ce43)).

| Step | Transaction | Result |
| :--- | :--- | :--- |
| Owner deposits 25 USDC; mandate with a 0.10 USDC fee ceiling | [`91d99c3e…71a1`](https://stellar.expert/explorer/testnet/tx/91d99c3e5a5df79abf0f1de021eece0ef0b0f256cc0e05bec5d08b3fe8c971a1), [`8571cdc5…cfec`](https://stellar.expert/explorer/testnet/tx/8571cdc5000771ce73f280602c5355757146724a80fef80b27d34edc5361cfec) | Balance 25 |
| Agent passes a fee above the ceiling | simulated | Refused (`#21`, fee above limit) |
| Agent buys 5 USDC of NVDA with Circle's fee (0.052594) | [`acd56a2f…9896`](https://stellar.expert/explorer/testnet/tx/acd56a2ff840c1ad422c7d641a0a65bf7a348519c636ca44221c1222371b9896) | Forwarded and minted on Base Sepolia: [`0x384eda58…a688`](https://sepolia.basescan.org/tx/0x384eda58fdc4c7a94e084f058665c767d7cbc0d9c81c2397a987c21f1d4ba688) |
| Weekly 4 USDC plan ([`3e24b18f…b90a`](https://stellar.expert/explorer/testnet/tx/3e24b18f6ea2b332f664913a7df7c4fc6fb8540aae94cc4c25f107c82255b90a)) run by the agent key with Circle's fee | [`71339ee3…0c3b`](https://stellar.expert/explorer/testnet/tx/71339ee32cd3792147a281885200dbe655a19538e433cfedeca5722a30bd0c3b) | Forwarded and minted on Base Sepolia: [`0xd03a7bf4…8f45`](https://sepolia.basescan.org/tx/0xd03a7bf47e53ec1a34db9dd1db52087d19f5a564e559ac80a5d0240f00e38f45) |

Circle's `feeExecuted` equalled the fee passed (`52594`, 6 decimals) on both, and the vault held exactly the owner's 16 USDC afterwards.

### Current design: USDC stays in the owner's wallet (2027-01-02)

The owner no longer deposits. They set a USDC spending limit for the vault on their own wallet, and each order pulls exactly its amount and spends it in the same transaction. Vault [`CBKHXSPCKDIHUSJ57M6JHNQQUO5UXZJ2QOFCZVEWPI2KFVXYFPQWAMUK`](https://stellar.expert/explorer/testnet/contract/CBKHXSPCKDIHUSJ57M6JHNQQUO5UXZJ2QOFCZVEWPI2KFVXYFPQWAMUK) (Wasm `c1621148…90db`, deploy [`3b209ccb…bd40d`](https://stellar.expert/explorer/testnet/tx/3b209ccb805d0f6df8d4854720dee7f4f07f2416f3348b1543284b7a871bd40d)). The deposit-model vault's remaining 16 USDC went back to the owner ([`ea9e5ba5…608b`](https://stellar.expert/explorer/testnet/tx/ea9e5ba5c35b575e890bffd9fbe3014a9c2b8073b51dcde08d0e4d638803608b)).

| Step | Transaction | Result |
| :--- | :--- | :--- |
| Owner sets a 20 USDC limit on their own wallet (no deposit) | [`641368c9…b20c`](https://stellar.expert/explorer/testnet/tx/641368c960de7bff5c38be6410e4dad31439d83df83a107ffbb8ea148c8eb20c) | Spendable 20; vault holds 0 |
| Mandate (approval above 8 USDC, fee ceiling 0.10) | [`ca21695d…abc5`](https://stellar.expert/explorer/testnet/tx/ca21695de333e851d9bead768aee06759be5032888fbe4c0f259f769bc3eabc5) | — |
| Agent buys 5 USDC of NVDA at Circle's fee (0.0526) | [`e75c9844…09d5`](https://stellar.expert/explorer/testnet/tx/e75c9844a82c3fcdfea9cd1df094a61e2d978135f1a072ab4ff15c8e1da409d5) | Minted on Base Sepolia: [`0x274e5b66…06b9`](https://sepolia.basescan.org/tx/0x274e5b664c25f4159286b185cbe6029205e6a5989f67bb1c593e93a3c38e06b9); wallet 28 → 23, vault 0 |
| Agent asks for 9 USDC: waits; owner approves | [`20fcdee3…d740`](https://stellar.expert/explorer/testnet/tx/20fcdee3a5d665c40ec8e621c4934a6988bed758425c0bfbca43ba751050d740) → [`974b1267…7729`](https://stellar.expert/explorer/testnet/tx/974b1267f604fb186bbd5b8efb0c102e1a043751d8312f324ad9466c8bb27729) | Minted on Base Sepolia: [`0xd9ef2d1e…f5d5`](https://sepolia.basescan.org/tx/0xd9ef2d1e88a4191b281061a14c1613e067e5e24fa605daa185246323dca3f5d5) |
| Weekly 4 USDC plan ([`2f01e4de…00f0`](https://stellar.expert/explorer/testnet/tx/2f01e4de6a44757547e3d187241c8fa484b478b39c31be53de8dc0aba47900f0)) run by the agent key | [`c493ac76…eda5`](https://stellar.expert/explorer/testnet/tx/c493ac767d01f4c488aba7a21aeb12f25a650cec71d341e749a650ad7b8deda5) | Minted on Base Sepolia: [`0xf2501692…0ac7`](https://sepolia.basescan.org/tx/0xf250169211a49c99753ddbbb856c2c0510aa97a477fddf837979a5666ffb0ac7) |
| Before the limit was set; fee above the ceiling; order above the limit left | simulated | Refused: `#25` limit too low, `#21` fee above limit, `#25` |

Circle's `feeExecuted` equalled the fee passed on all three. Afterwards the owner's wallet held 10 USDC (28 − 18 spent), the limit left was 2, and the vault held 0.

## Stellar Mainnet ↔ Robinhood Chain (4663): first live `AAPL` round trip (2027-01-01)

Checked against Stellar Horizon, the Base and Robinhood Chain RPCs, Circle Iris, and the LI.FI and NEAR Intents status APIs.

| Step | Time (UTC) | Transaction | Result |
|---|---|---|---|
| 1. Buy on Stellar | `19:02:56` | [`fee993ec…3ea9`](https://stellar.expert/explorer/public/tx/fee993ec307f9ba6d17f0b5bcd405b21929639c63c24cd015a42f7d4b4463ea9) (Ledger `66307727`) | `20 XLM` swapped to `2.151848 USDC` and burned through Circle CCTP V2 |
| 2. USDC on Base | | [`0xb98122…28f6`](https://basescan.org/tx/0xb98122466230417cc9e52ca3f0427772c455a2b84373afe6b430e97222d828f6) (Block `78199058`) | `2.087848 USDC` minted after Circle's `0.064 USDC` forwarding fee |
| 3. Bridge to Robinhood | | [`0xf2a1dd…50a0`](https://basescan.org/tx/0xf2a1ddaffe781059cdac3e92ba6c86c08f348b137dcf770ce2f216d6b2bc50a0) (Block `78199151`) | `2.087848 USDC` sent through LI.FI |
| 4. Stock delivered | `19:03:32` | [`0x6ae16a…70e8`](https://robinhoodchain.blockscout.com/tx/0x6ae16a7f815fb4faab5194bb702edb597ef5f3c2c080d60f91c56725e91270e8) (Block `151297405`) | **`0.00615195 AAPL`** in the buyer's wallet, `36` seconds after step 1 |
| 5. Gas top-up | `19:08:46` | [`0x94432e…c880`](https://robinhoodchain.blockscout.com/tx/0x94432ec59c994aa51c239f50d1a47e4e336d7ac89c6c5fafb9a882a4ad8ac880) (Block `151299824`) | The wallet held no ETH, so a relayer turned `0.00074086 AAPL` into `0.00014553 ETH` for gas. This is not a Parallax transaction |
| 6. Sell on Robinhood | `19:11:10` | [`0xb2480a…636f`](https://robinhoodchain.blockscout.com/tx/0xb2480a0d19df40db956e92ea8ca9626c24f20c7a44ada904cedcaed85529636f) (Block `151300986`) | The remaining `0.00541109 AAPL` sold for `1.820117 USDG` and sent to NEAR Intents in one transaction |
| 7. Paid on Stellar | `19:13:01` | [`889e496e…91e3`](https://stellar.expert/explorer/public/tx/889e496e89cdb2c24a510b8356ec8c1ebdc5c646a8e0f0c3c2b27534017f91e3) (Ledger `66307848`) | **`16.7403669 XLM`** received, `1m 51s` after step 6 |

- Nothing was left behind: steps 5 and 6 add up to the whole `0.00615195 AAPL`, and the wallet's `AAPL` and `USDG` balances are zero.
- NEAR Intents reports `SUCCESS` and names step 6 as the origin transaction and step 7 as the destination transaction.
- `20 XLM` went in and `16.7403669 XLM` came back. About `12%` of the shares went to the gas top-up, which mostly reflects the small order. The rest is the forwarding fee, swap fees and price movement.

## Stellar Hacks: Full Orbit (Dec 14–28, 2026) — 1-Signature v2 Mainnet Upgrade, Aquarius Pool & Two-Way Round-Trip

| Item | Value |
|---|---|
| Stellar `ParallaxCctpEntry` v2 (Protocol 30, `soroban-sdk 30.0.0`, `27,559` bytes) | [`CBI5TAWZE6IIVIA7IXVZBA43O6CSN7NLOGK44Y5F3NVEZPUXVM2EIZO3`](https://stellar.expert/explorer/public/contract/CBI5TAWZE6IIVIA7IXVZBA43O6CSN7NLOGK44Y5F3NVEZPUXVM2EIZO3) |
| v2 WASM Upload Tx (`2026-12-28`, hash `771438cc5af94e386ece251679013e443351a3571376da3c05f47618fdce1d45`) | [`44846e5a6eab470670874285e2aa9c3f9d4eb0efa5d06fc74bd3bc70e9fe3381`](https://stellar.expert/explorer/public/tx/44846e5a6eab470670874285e2aa9c3f9d4eb0efa5d06fc74bd3bc70e9fe3381) |
| v1 → v2 In-Place Upgrade Tx (`2026-12-28`, `params` & `seq = 3` preserved) | [`112ba8bf6adc997001a13bc17c78187ff5073118ad287b62c5e7ea1ed5061642`](https://stellar.expert/explorer/public/tx/112ba8bf6adc997001a13bc17c78187ff5073118ad287b62c5e7ea1ed5061642) |
| Pinned Mainnet Aquarius XLM/USDC Pool (`0.05%` fee) | [`CA6PUJLBYKZKUEKLZJMKBZLEKP2OTHANDEOWSFF44FTSYLKQPIICCJBE`](https://stellar.expert/explorer/public/contract/CA6PUJLBYKZKUEKLZJMKBZLEKP2OTHANDEOWSFF44FTSYLKQPIICCJBE) |
| `set_xlm_swap_pool` Tx (`2026-12-28`, `xlm_swap_config` verified `[CAS3J7…OWMA, CA6PU…CJBE]`) | [`34a58cbaad64cfe7bfac0a4660dfa55263c9968dbf903e2d59d7394ee37ef214`](https://stellar.expert/explorer/public/tx/34a58cbaad64cfe7bfac0a4660dfa55263c9968dbf903e2d59d7394ee37ef214) |
| **LIVE 1-Sig Mainnet Buy (`20 XLM → 2.1923940 USDC → 0.01528821 NVDAc`, `2026-12-28`)** | 1-Sig Burn [`b86a79c7…0d84`](https://stellar.expert/explorer/public/tx/b86a79c7b7c7cd91f898c726f23be8a7043eed26b77ba04da9db19c8727f0d84) (Ledger `66234932`, `0.00436 XLM` gas, zero SEP-53) → Base Mint [`0x200489…32d65`](https://basescan.org/tx/0x200489852559e4363de7771b8ec1924f720951240651e2a19b05de20f5d32d65) (Block `76378906`) → Stock Delivery [`0x8ca6f2…e907a`](https://basescan.org/tx/0x8ca6f2628333d366446877f81cd5f1bf1c66cf4c9e3ff48264f3939227ce907a) (Block `76378977`, **`0.01528821 NVDAc`** to `0x7BA4…F4B1`) |
| **LIVE Mainnet Reverse Return (`0.01528821 NVDAc → 2.12657 USDC → 19.3285931 XLM`, `2026-12-28`)** | Reverse Sell [`0xe11018…000b7`](https://basescan.org/tx/0xe110187be249faf5dac9909e3d15afccb10992f89c652d7136ca48228e3000b7) (Block `76379626`) → Zero-Popup Auto-Relayed Stellar `CctpForwarder` [`2b79af81…df3f1`](https://stellar.expert/explorer/public/tx/2b79af81d483415e8f3b7381caf72cbb3eed31aa2d12ae794240ef59fc5df3f1) (Ledger `66234965`) → SDEX XLM [`197030d5…72097`](https://stellar.expert/explorer/public/tx/197030d557fd400ce8c9b07a390547734df4cfa789138f49240b222c7ea72097) (Ledger `66234981`) |
| **LIVE Zero-Popup Direct-to-XLM Full Round-Trip (`2m 25s`, `2026-12-28T14:48:32Z → 14:50:57Z`)** | 1-Sig Contract-Swap Buy [`b301194d…3bdc`](https://stellar.expert/explorer/public/tx/b301194dd6913c6cee8a4c1e0042c13aa30a20d319f75e18f9a89d1234263bdc) (`2.745212 USDC` burned) → Base Mint [`0x49404a…2d5e`](https://basescan.org/tx/0x49404af1b3f36e151a8dc34274de0e5320146b12a6e6ef6cafec1f0f3cc72d5e) → Base Sell (`PXLM` signed tag) [`0xb7424e…4079`](https://basescan.org/tx/0xb7424ecdc0bc24b59df891453a4663ebd0b696202e03530bc9bb42e941364079) → Auto `CctpForwarder` [`b240d17c…3892`](https://stellar.expert/explorer/public/tx/b240d17cd86c4f59de264e420e8991d383d9ea6aef9a676678a0b657846b3892) → **Zero-Freighter-Popup Direct `24.3015306 XLM` Deposit** [`d6a1a8a5…9dab`](https://stellar.expert/explorer/public/tx/d6a1a8a535681fb20932f587549b30e47c5968efb6bee78293e644c5ff089dab) |
| Live Mainnet Read-Only 3-Path Simulation Gate (`--send=no`, `2026-12-28`) | `3/3 PASS`: Approach 2 (`useContractSwap=true`, 0-USDC-trustline `GBJ2…5AVQ`, `10 XLM` → `1.0980 USDC`, `0.09088 XLM` fee, 1 auth); Approach 1 (`useContractSwap=false`, `15 XLM` → `1.6470 USDC`, `0.00470 XLM` fee, 1 auth); 1-Sig USDC v2 (`1.50 USDC`, `0.00337 XLM` fee, 1 auth) |
| Live Testnet v2 Sandbox Audit (Real Circle Testnet CCTP V2 → Base Sepolia `CONFIRMED`) | Sandbox [`CC5JH55BDAF3ZOMUPXQE5I6ENN6DAQGGRB2MIVFGOWUBN537VRCRBGIA`](https://stellar.expert/explorer/testnet/contract/CC5JH55BDAF3ZOMUPXQE5I6ENN6DAQGGRB2MIVFGOWUBN537VRCRBGIA) · 4/4 Circle Iris `CONFIRMED` burns: v1 (`184e6108…`), 1-sig USDC v2 (`be04b8dd…`), 1-sig XLM Approach 1 (`17fe8834…`), 1-sig XLM Approach 2 on 0-trustline wallet (`3de600bd…`) |
| Base Mainnet `ParallaxBaseReverseRouter` v2 (`8453`, immutable, pinned KyberSwap) | [`0xEf6A146af6F5Dc830a9A623d46eb6B5ef7EC5cf3`](https://basescan.org/address/0xEf6A146af6F5Dc830a9A623d46eb6B5ef7EC5cf3) (Deploy Tx [`0x1bd8…cb8d`](https://basescan.org/tx/0x1bd82814b1d7938479a957283f31d0bfb7a161c53e934798783e7588dab0cb8d)) |
| Live Mainnet Round-Trip Forward (`20 XLM → 2.3939 USDC → Burn → 0.01623505 NVDAc`) | SDEX [`236c6e90…9a3a76`](https://stellar.expert/explorer/public/tx/236c6e90d91b20f22bc2e9a39c8850abe55fcb856b58b0e7d9e0349b889a3a76) → Burn [`aa4645d6…889d56`](https://stellar.expert/explorer/public/tx/aa4645d675b81736871a3d8ba1f2e4d6faf55c390eb46a6dc666122b67889d56) → Mint [`0xf3fc5a…4e276c`](https://basescan.org/tx/0xf3fc5a7597f4b5a3739166313adb613aa579c6cea17f89baeeec2ce3674e276c) → Stock [`0x08e048…e0d716`](https://basescan.org/tx/0x08e0486d631a522c3e3fcb1630bc60cb7b714132e50952cbdd98e38debe0d716) |
| Live Mainnet Round-Trip Reverse (`0.01623505 NVDAc → 2.2870 USDC → 19.0812 XLM`) | 1-Click Sell [`0x26b4d1…72ffea`](https://basescan.org/tx/0x26b4d19d040b43c63a9d206e933331d7ae518935bc636053997dfa850672ffea) → Zero-Popup Stellar `CctpForwarder` [`19fb9e26…aa743d`](https://stellar.expert/explorer/public/tx/19fb9e26606b0127a1608f94b52ae8cb4e9c9942988c7523dcbb955c77aa743d) → SDEX XLM [`9191caed…07ab73`](https://stellar.expert/explorer/public/tx/9191caedad4438ff8b420f8c051824721a5e0397586d873c5f1d9396a507ab73) |
| Stellar Testnet Protocol 30 Contracts (`ParallaxAgentPolicy`, `ParallaxBatchRouter`, `ParallaxOracle` v2, `ParallaxDepositRouter`, `ParallaxRouter`) | Agent Batch Tx [`a6e4d0…246214`](https://stellar.expert/explorer/testnet/tx/a6e4d0312350452dbd71251f540a36ff7d358a5efc149671d015ecfd2a246214) · Reverse `burn_stock_to_xlm` [`18990a…86058`](https://stellar.expert/explorer/testnet/tx/18990a640f3486ce5c7dc4998a51abb7d141910c3ea5df5dacce6347e7586058) · BatchRouter Deploy [`3c6315…3e5e`](https://stellar.expert/explorer/testnet/tx/3c6315d2e4c21a97955623f2d9023e5bcaa04139f13566609960f2578b0d3e5e) |

## Stellar Mainnet → Base Mainnet (Initial v1 Foundation · Dec 5–6, 2026)

| Item | Value |
|---|---|
| Stellar `ParallaxCctpEntry` (Soroban v27) | [`CBI5TAWZE6IIVIA7IXVZBA43O6CSN7NLOGK44Y5F3NVEZPUXVM2EIZO3`](https://stellar.expert/explorer/public/contract/CBI5TAWZE6IIVIA7IXVZBA43O6CSN7NLOGK44Y5F3NVEZPUXVM2EIZO3) |
| Stellar `ParallaxRouter` (Soroban v27) | [`CDAB7RYZNXUPLWCHVRJW6SC3EGH4NR6PSU2IZSEOUEEIFKQ5CYDUS3M6`](https://stellar.expert/explorer/public/contract/CDAB7RYZNXUPLWCHVRJW6SC3EGH4NR6PSU2IZSEOUEEIFKQ5CYDUS3M6) |
| Base `ParallaxCctpReceiver` (chain 8453, Sourcify `exact_match`) | [`0x341C73CbD8703F57394c62882F490265392d55eF`](https://basescan.org/address/0x341C73CbD8703F57394c62882F490265392d55eF) |
| Base `WrapperRegistry` (chain 8453, Sourcify `exact_match`) | [`0x10fB97e94f31659c706848e70600cfC73CcF2D89`](https://basescan.org/address/0x10fB97e94f31659c706848e70600cfC73CcF2D89) |
| First live `buy_stock_cross_chain` burn (`NVDA`, Domain 27 → Domain 6) | [`853a19740440761ebc0b05937becb9d9a3adb8f3d579cdc12c77553a8f20617b`](https://stellar.expert/explorer/public/tx/853a19740440761ebc0b05937becb9d9a3adb8f3d579cdc12c77553a8f20617b) (Ledger `65842163`, `2026-12-05T18:56:03Z`, `0.947089 USDC` burned via Circle `TokenMessengerMinter`, `0.0026705 XLM` gas) |
| Circle Iris CCTP V2 attestation & forwarding | `status: complete`, `forwardState: CONFIRMED`, nonce `0x68fddeef5d08f0d1a5358ee778ca287d1c26cd3d354fb7ed71285d1bc7cae673` (`0.052911 USDC` auto-forward fee) |
| Base Mainnet destination USDC mint | [`0x332778f922796e35f829ddcf8895894843f768b10bf051a239399fac11e07251`](https://basescan.org/tx/0x332778f922796e35f829ddcf8895894843f768b10bf051a239399fac11e07251) (Block `66532983`, `0.894178 USDC` minted to `0x7bA41Dd2041AC7eB115bBaf48184c8d35a06F4B1`) |
| **Live end-to-end stock delivery — Stellar burn (`NVDA`, SEP-53 signed intent)** | [`b3fc4710d2fd5232ca0dc508465caf33dadc08cedb9a393961545682fa39ef51`](https://stellar.expert/explorer/public/tx/b3fc4710d2fd5232ca0dc508465caf33dadc08cedb9a393961545682fa39ef51) (Ledger `65855878`, `ParallaxCctpEntry::buy_stock_cross_chain`) |
| **Live end-to-end stock delivery — Circle CCTP V2 Base mint** | [`0xc329c244b3c8f7c1008c477eb7b4f6d143f79ec16f3e931b09cd9d3706cd96be`](https://basescan.org/tx/0xc329c244b3c8f7c1008c477eb7b4f6d143f79ec16f3e931b09cd9d3706cd96be) (`0.893456 USDC` net forwarded on Base Mainnet) |
| **Live end-to-end stock delivery — Base Mainnet `USDC → NVDAc` auto-swap** | [`0x5325df23e4a8867470c9f26b1c7c3bbf84b05142a88c1401b6d05c6d009dc5e5`](https://basescan.org/tx/0x5325df23e4a8867470c9f26b1c7c3bbf84b05142a88c1401b6d05c6d009dc5e5) (Block `66875980`, **`0.00659544 NVDAc`** delivered directly to [`0x7BA4...F4B1`](https://basescan.org/token/0xb20000000000000000000078ee7ce2fE4908108C?a=0x7BA41Dd2041AC7eb115bBaF48184C8d35a06F4B1)) |
| Deployment manifest | [`.deployments/mainnet.json`](.deployments/mainnet.json) |

## Deployment (BSC mainnet, chain 56)

| Item | Value |
|---|---|
| WrapperRegistry | [0xdDf50D8e6C4283eAD3A28878AF2bb604c1F6B2ea](https://bscscan.com/address/0xdDf50D8e6C4283eAD3A28878AF2bb604c1F6B2ea#code) |
| ParallaxBook | [0xa440a217B64c01659A1c911b795371C3C2e1A13e](https://bscscan.com/address/0xa440a217B64c01659A1c911b795371C3C2e1A13e#code) |
| Deployer | 0xAc543626f964bc06883C0b58911DA308A122fa49 |
| Deploy script | `contracts/script/Deploy.s.sol`, log `evidence/mainnet/deploy_log.txt`, broadcast `contracts/broadcast/Deploy.s.sol/56/run-latest.json` |
| Registry creation tx | [0xd9d10573...](https://bscscan.com/tx/0xd9d105734078a7470224a03d5108a41542dabafad44551fdefdf54442a5fbcd5) |
| ParallaxBook creation tx | [0xf4153bb3...](https://bscscan.com/tx/0xf4153bb36435d9c9484284ed2013241727a3e00db257f2297761380620ad3967) |
| Wrappers registered | 75 across 51 tickers, 2 routers allowlisted (PancakeSwap v3 SmartRouter, v2 router) |
| Total deploy cost | about 0.00049 BNB (79 transactions, 0 failed) |
| Verification | BscScan (Etherscan v2 API): passed for both. Sourcify: attempted |

## Autonomy run (BSC mainnet)

| Step | Transaction |
|---|---|
| place buy-1 | [0xb9e3732002440184dd6e1e3dce9a698a8c6bae87a1e3df6e95a3761a4cc7fe9d](https://bscscan.com/tx/0xb9e3732002440184dd6e1e3dce9a698a8c6bae87a1e3df6e95a3761a4cc7fe9d) |
| place buy-2 | [0x609f1ea8ed86d9c0a0aeb839cdb755c6130933645fdeb1efc145390e84cd85d0](https://bscscan.com/tx/0x609f1ea8ed86d9c0a0aeb839cdb755c6130933645fdeb1efc145390e84cd85d0) |
| place sell-1 | [0x93400783b582541ab38e02c1e3d59dbe740be5442fefa946ee7f0de9a870f26e](https://bscscan.com/tx/0x93400783b582541ab38e02c1e3d59dbe740be5442fefa946ee7f0de9a870f26e) |
| fill, order 0 (CLOSED_WEEKEND) | [0x25201e459dff174275b60c9c14d91af1029915d8952f4481e5a8752f67a25e5f](https://bscscan.com/tx/0x25201e459dff174275b60c9c14d91af1029915d8952f4481e5a8752f67a25e5f) |
| fill, order 1 (CLOSED_WEEKEND) | [0x0cce0c2d122133e43ca7e760c08d233449bbc514a480c309ff1f516089384cf7](https://bscscan.com/tx/0x0cce0c2d122133e43ca7e760c08d233449bbc514a480c309ff1f516089384cf7) |
| fill, order 2 (CLOSED_WEEKEND) | [0xff0e3df3178c9d2ba38fbd3e78958e182dd70d87a470174a57a01feaaa15e073](https://bscscan.com/tx/0xff0e3df3178c9d2ba38fbd3e78958e182dd70d87a470174a57a01feaaa15e073) |
| deliberate refusal (manual fill reverted, ShareFloor), order 3 | [0x85047053106d890df200de6eba5f82e1064941d8228543234b29287f8b0483a9](https://bscscan.com/tx/0x85047053106d890df200de6eba5f82e1064941d8228543234b29287f8b0483a9) |
| place order to cancel | [0x771ed708c35ac3ec687c36cf5d6895f88a0df3cab96984ecf00b82b5938838f0](https://bscscan.com/tx/0x771ed708c35ac3ec687c36cf5d6895f88a0df3cab96984ecf00b82b5938838f0) |
| cancel, order 4 | [0x54e1ddb7e97cc38e8016524e8dcbf70bc5402787fee41cacf495da1da4cdf4c0](https://bscscan.com/tx/0x54e1ddb7e97cc38e8016524e8dcbf70bc5402787fee41cacf495da1da4cdf4c0) |

Verifier output per order: `evidence/mainnet/verify_order_0.txt`, `_1`, `_2`. Owner nonce at the fill blocks equals the nonce after placing: `data/autonomy/summary.json`.

## Agent Studio

| Item | Value |
|---|---|
| ERC-8004 agent id | 370049 |
| Registration tx | [0xbb53249d22b9979389b2694955f2c0aebcca93876672ba60bf9fb84eee7ea9b8](https://bscscan.com/tx/0xbb53249d22b9979389b2694955f2c0aebcca93876672ba60bf9fb84eee7ea9b8) |
| ERC-8183 job id | 56961 (SUBMITTED) |
| Job manifest hash | `0x2ded7e54931a907cd88aba40b2f3ee17aa32c4b8be477f632b14c680ec593460` |
| Allowlist of the aggregator router | [0xc04e7c28...](https://bscscan.com/tx/0xc04e7c280a6766f8114d420c061bc391fec8bbfb76cf86039e5ce777a36c56c3) |

## Web journey (headless Chromium, deployed app)

`apps/web/e2e/journey.spec.ts` connected the owner test wallet, bought through the web app, placed a standing buy that
the keeper filled through the aggregator route (order 5, verifier output `evidence/mainnet/verify_order_5.txt`),
placed a standing sell with an unreachable floor and cancelled it from the Orders page, then read holdings in shares.

## Paid certificate (x402 / B402)

Settlement transaction: [0xf0e44c2ea0bacd7d473292a8ad8d1fd85a544b539442b427ab59e5df7c792020](https://bscscan.com/tx/0xf0e44c2ea0bacd7d473292a8ad8d1fd85a544b539442b427ab59e5df7c792020). Record: `evidence/mainnet/paid_certificate.json`. Payer and pay-to are the owner test wallet (onboarding address).

## Agentic Wallet

Approve [0xdbc1aacbb517cae00028170504e6dcde708c7a6814ff6e642d2e4fe5a5816bc8](https://bscscan.com/tx/0xdbc1aacbb517cae00028170504e6dcde708c7a6814ff6e642d2e4fe5a5816bc8), placeBuy [0xf4e2bdf75d643db18396e740eb2354b79cd73348f1f217f4c3c8e08c2c6d4b45](https://bscscan.com/tx/0xf4e2bdf75d643db18396e740eb2354b79cd73348f1f217f4c3c8e08c2c6d4b45), keeper fill [0xca034f5a82ca44aca76508def94b30ca6827ccd4ac17d309d454ebc91b08c73d](https://bscscan.com/tx/0xca034f5a82ca44aca76508def94b30ca6827ccd4ac17d309d454ebc91b08c73d). Record: `evidence/mainnet/agentic_wallet.json`.

## Hosted keeper

Live status of the Render service, captured once: `data/keeper/hosted_status.json`. Service config: `render.yaml`. Keepalive: `.github/workflows/keepalive.yml`. Supabase tables from `services/keeper/schema.sql`: `keeper_actions`, `orders_cache`, `quotes`, `sessions`.

## Second round

| What | Evidence |
|---|---|
| Independent reference snapshot, ten core tickers | `data/reference/snapshot.json`: nine agree (largest gap 61 bps), one could not be confirmed (timeout, would fail closed) |
| `REFERENCE_DISAGREE` and fail-closed behaviour | `packages/kernel/test/kernel.test.ts`, `packages/independent/test/reference.test.ts`, `services/keeper/test/keeper.test.ts` (engine level: disagree and unavailable) |
| Keeper reference counters | `refusalsByReason.REFERENCE_DISAGREE` and `reference` in `/api/agent/keeper`; journal rows carry the source, both prices and the gap |
| Agentic Wallet pays a certificate | [0x4440411834a87b42a0631fb7354845bbb59b629f8e245e4be9ebd700db196081](https://bscscan.com/tx/0x4440411834a87b42a0631fb7354845bbb59b629f8e245e4be9ebd700db196081), Permit2 approve [0xad527fc2785b4fb847f6f94a5d8a239bef99ce9ecf67c13efc78597ba696a229](https://bscscan.com/tx/0xad527fc2785b4fb847f6f94a5d8a239bef99ce9ecf67c13efc78597ba696a229); record `evidence/mainnet/agentic_payment.json` |
| Agentic Wallet places and cancels an order (order 8) | approve [0x093617b8...](https://bscscan.com/tx/0x093617b8b814a8d869573a5ec04987e04c398b43319ed58fd005aca7c52ce5dd), placeBuy [0x7e8b9b50...](https://bscscan.com/tx/0x7e8b9b50c2e3a7fda597b1edf3887cedfaa7c9f7f0848d60e588cadb3d034681), cancel [0x32bd1fa6...](https://bscscan.com/tx/0x32bd1fa6c02131300b9d08a13aa61bc475e97a4fa999cc9dcd2d9465952ce877); record `evidence/mainnet/agentic_cancel.json` |
| Five more API endpoints answered | `data/discovery/e13_api_depth.json` (gas-limit, transaction-detail-by-txhash, top-liquidity, portfolio latest-pnl, broadcast of a contract call) |
| Broadcast accepted a contract call | [0x46cab928241fdac1d671084a6077f669688e0f4db10c22f770430f4b2b2f8169](https://bscscan.com/tx/0x46cab928241fdac1d671084a6077f669688e0f4db10c22f770430f4b2b2f8169), mined success |
| ERC-8004 record points at the Render agent card | [0xa35ebc3fe3bea5669ac6b5d40cec918f2b2dd6e88c9a3837b8caa5b9261bbe3a](https://bscscan.com/tx/0xa35ebc3fe3bea5669ac6b5d40cec918f2b2dd6e88c9a3837b8caa5b9261bbe3a); `docs/AGENT_STUDIO.md` |
| Live counters | `data/live/summary.json`, `/api/live` |
| Proposed orders (not placed) | `docs/PROPOSED_ORDERS.md` |

