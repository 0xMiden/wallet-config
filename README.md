# wallet-config

The wallet reads one network document from
`https://raw.githubusercontent.com/0xMiden/wallet-config/main/<network>.json`.
A changed document must have a higher `version`. The `network` must match the file name.

Testnet is fully configured. Testnet turns on the deposit-address relay; Calibur
has no code on Arc testnet, so the final command warns for that chain and the
relay cannot serve it. Devnet keeps its published disabled document.
Mainnet lists its Guardian operators, routes USDCx from Arc, Ethereum, Base, and
Arbitrum, and bridges native ETH over Agglayer from Ethereum (rollup 30, "Cedar").
Mainnet accepts Earn deposits into the Aave V3 USDC vaults on Base and Ethereum.
To pause new deposits into either vault, set its `depositsEnabled` to `false`.
Keep `features.earn` on and both vaults listed so users can still view and
withdraw their existing positions.
Epoch fast bridge transfers (`fastBridge`) carry USDC to and from USDCx on Ethereum,
Base, Arbitrum and Polygon, native ETH to and from Miden ETH on Ethereum, Base and
Arbitrum, and native POL to and from Miden POL on Polygon. The Arbitrum and Polygon
Epoch routes list no Earn vault. The Robinhood Chain route lists native ETH and USDG,
both ways; its USDC is not listed until Epoch quotes it. NEAR intents stay off. Mainnet Swap uses
`https://api.forkchoice.xyz`; the current wallet reads tokens and pairs from
the solver's `/v2/pairs` endpoint.

## Bridge configuration

`features` keeps the switches `earn`, `fastBridge`, `bridgeIn`, `bridgeOut`,
`nearIntents`, `arcadeGcPurchase`, `relayDeposit`, `encryptedBackup`, `perps`, `predictions`, `alertsPush`, `burnerShield`, `borrow`, and `openFullscreen`. `openFullscreen` defaults
to `true`; set it to `false` to hide the extension's “Open fullscreen” launcher
without disabling fullscreen routes. Each value must be a boolean; an omitted
`nearIntents`, `arcadeGcPurchase`, `relayDeposit`, `encryptedBackup`, `perps`, `predictions`, `alertsPush`, `burnerShield`, or `borrow` defaults to `false`. `burnerShield`
turns on Browser Burner Shield (disabled by default on every network). `arcadeGcPurchase`
turns on buying Game Coins in Arcade and requires the `arcade` section (see
[Arcade GC sale](#arcade-gc-sale)). `relayDeposit` turns on the deposit-address
relay and requires the `relay` section (see [Deposit-address relay](#deposit-address-relay)). `encryptedBackup` turns on the encrypted
multi-device backup and requires the `backup` section (see
[Encrypted backup](#encrypted-backup)). `nearIntents` turns on deposits into Miden
through NEAR Intents (1Click) on the wallet's Receive page; its pairs are the
`nearIntents` section (see [NEAR Intents deposits](#near-intents-deposits)).
Keep it false until the proxy, the pairs and the receipt configuration have been
verified. Do not enable it with placeholder production URLs, keys, or pairs. `perps`
acts as the global kill switch for new Perpetuals trading and deposits (see
[Perps (Hyperliquid)](#perps-hyperliquid)); setting it to `false` disables all new
trading while leaving `perps` endpoints active for Close-Only / Withdraw-Only Safe Mode.
`predictions` acts as the global kill switch for new Prediction Markets trading and
deposits (see [Predictions (Hyperliquid HIP-4)](#predictions-hyperliquid-hip-4));
setting it to `false` disables all new trading while leaving `predictions` endpoints
active for Close-Only / Withdraw-Only Safe Mode. `earn` controls new Earn deposits. `fastBridge` controls
Epoch transfers in both directions. `bridgeIn` and `bridgeOut` control Agglayer
deposits and withdrawals. A false global switch disables new transfers even when
a chain route is enabled. When a bridge switch is omitted, the per-chain switches apply.
The `earn` section lists the Earn markets (see [Earn vaults](#earn-vaults)).
`borrow` turns on new loans and requires the `borrow` section, and either its
`relay` or `relayDeposit` (see [Borrow markets](#borrow-markets)).

`geo` contains the `wallet`, `earn`, `swap`, `perps`, and `predictions` location rules. The schema permits
omitting `geo` for older documents, but the eligibility service requires an explicit
`geo.wallet` map before granting access. A global denial blocks the whole wallet,
including withdrawals. An Earn or Swap rule blocks new operations in that feature;
an Earn-only denial leaves withdrawals available. A Perps or Predictions rule blocks
new trading and deposits for that feature while preserving Close-Only / Withdraw-Only
Safe Mode wherever wallet access is permitted.

Each rule is `block` plus a place, with `"yes"` to block or `"no"` to leave it
unblocked. Places are `NY state`, `New York`, `UK`, `United Kingdom`,
`Great Britain`, an ISO country (`DE`, `GB`) or a subdivision (`US-NY`, `US-CA`).
Unknown features, invalid phrases and repeated places are refused.

All three published network documents block Cuba (`CU`), Iran (`IR`), North Korea
(`KP`), Russia (`RU`), Belarus (`BY`), Crimea (`UA-43`), Sevastopol (`UA-40`),
Donetsk (`UA-14`), Luhansk (`UA-09`), Kherson (`UA-65`) and Zaporizhzhia (`UA-23`)
under `geo.wallet`. The whole four oblasts are blocked. The policy does not distinguish
territorial control within an oblast. NY and UK remain separate Earn-only rules.
Under `geo.perps`, all three documents additionally block the United States (`US`)
and U.S. territories (`PR`, `VI`, `GU`, `AS`, `MP`, `UM`), the United Kingdom (`UK`),
Canada (`CA`), Belgium (`BE`), France (`FR`), Hong Kong (`HK`), Mainland China (`CN`),
Singapore (`SG`), Japan (`JP`), Syria (`SY`), and Myanmar (`MM`).
Under `geo.predictions`, all three documents block those same 17 jurisdictions plus
Australia (`AU`), Italy (`IT`), Poland (`PL`), Switzerland (`CH`), Taiwan (`TW`),
Thailand (`TH`), the Netherlands (`NL`), and Portugal (`PT`).

```json
"geo": {
  "wallet": {
    "block CU": "yes",
    "block IR": "yes",
    "block KP": "yes",
    "block RU": "yes",
    "block BY": "yes",
    "block UA-43": "yes",
    "block UA-40": "yes",
    "block UA-14": "yes",
    "block UA-09": "yes",
    "block UA-65": "yes",
    "block UA-23": "yes"
  },
  "earn": {
    "block NY state": "yes",
    "block UK": "yes"
  },
  "swap": {
    "block US-CA": "no"
  }
}
```

Older wallet versions that ignore `geo` gain the application gate only after
updating. The service returns permission decisions, not the caller's location.

`bridge-providers` holds shared services:

| Provider   | Fields                                             |
| ---------- | -------------------------------------------------- |
| `epoch`    | `allocatorUrl`, `positionsUrl`, optional `outputs` |
| `agglayer` | `indexerUrl`                                       |
| `usdcx`    | `midenDomain`, `attestationUrl`, `irisUrl`         |

Service URLs must use HTTPS, without credentials, a query, or a fragment.
Epoch `outputs` maps an output name to `{ "faucetId": "0x…" }`. The
`usdc-testnet-output` entry identifies the special testnet faucet. Mainnet Epoch
does not require this entry or any Miden faucet.

`supportedEvmChains` maps chain slugs to `{ "chainId": number, "bridges": {} }`.
The slug and id must match the wallet registry. Each bridge has `depositEnabled`
and `withdrawalEnabled` booleans. A missing bridge is unavailable.

| Bridge     | Route fields                                                                              |
| ---------- | ----------------------------------------------------------------------------------------- |
| `epoch`    | `tokens.<SYMBOL>.contractAddress`; optional `tokens.<SYMBOL>.midenSymbol`, `tokens.<SYMBOL>.outputs` |
| `agglayer` | `contractAddress`, `midenBridgeId`; optional `tokens.<SYMBOL>.contractAddress`, `tokenApiUrl` |
| `usdcx`    | `domain`, `tokens.USDC.contractAddress`, optional `deposit`, optional `executor`          |

Epoch `tokens` lists the EVM tokens a route carries, at least one, keyed by the
symbol the wallet shows (upper-case letters and digits, at most 11). No address
appears twice. The wallet takes the Miden faucet the solver settles a token into
from the [token list](https://github.com/0xMiden/token-list): the entry whose
symbol is the token's `midenSymbol`, or its key when `midenSymbol` is absent. Name
`midenSymbol` when the two symbols differ, as USDC settles into `USDCX`. A token's
`outputs` names provider outputs instead, which only the testnet USDC uses. List
the chain's native coin at the zero address
(`0x0000000000000000000000000000000000000000`), which is the address Epoch quotes
it at. Epoch quotes no route for the wrapped token (WETH, WPOL) or for the
`0xEeee…EEeE` placeholder. An Earn market must lend a route's `USDC`. The
validator reads each listed ERC-20 contract on its chain while the route is on
(the native coin has no contract to read), so stage a route
with both switches off until Epoch quotes its tokens: the switches belong to the
route, and every listed token of a route that is on is offered.

Wallets released before the Epoch token list read only `tokens.USDC` and ignore
`midenSymbol`; keep USDC listed on every route an Earn vault names.

Agglayer `tokens` lists the ERC-20 source tokens the wallet offers for a deposit,
keyed by the symbol the picker shows (upper-case letters and digits, at most 11).
Native ETH is never listed: the wallet finds it in the Miden bridge's faucet
registry. That registry is the trust source for every listed token: the wallet
offers a token only when the registry holds a faucet for its contract address,
and takes the token's decimals from the contract. A listed token the registry
does not hold is dropped, so list a token once its faucet is registered.

Agglayer `tokenApiUrl` is a Blockscout API root (`https://<host>/api/v2`) that
lists an address's ERC-20 holdings on the chain. On a test network the wallet
also offers every holding of the connected wallet above 1e-5 of a token, since
the testnet bridge registers a token's faucet on its first deposit. Mainnet
offers only `tokens` and native ETH, whatever the field says.

A USDCx `deposit` is one of these forms:

```json
{ "route": "xreserve", "xReserve": "0x…" }
```

```json
{
  "route": "executor",
  "executorChain": "arc-testnet",
  "tokenMessenger": "0x…",
  "tokenMessengerWithFees": "0x…"
}
```

The executor chain must have a USDCx xReserve deposit route and an
`executor` with `address` and `handler`. Its direction switches can be off.
A deposit route is required when deposits are enabled. EVM addresses have 20
bytes. Miden account ids have 15 bytes. Circle domains are unsigned 32-bit integers.
Source tokens belong to each bridge. There is no global EVM chain or USDC address.

Chain order sets picker order. Do not sort the chain keys. Do not repeat keys:
JSON parsing would discard the first value. Validation checks the source text.

Direction switches control new transfers only. They leave claims, reclaims, Earn
withdrawals and recovery available while the global wallet policy allows access.
Existing transfers keep the data saved when they started.

## Other settings

`swap`, `onboarding`, `mainnetCountdown`, and other unrelated sections remain in
place. Swap requires an HTTPS `etaUrl` and at least two tokens when a token list
is set. Each token needs a unique uppercase `symbol` (1-6 letters), a unique
15-byte `faucetId`, and integer `decimals` from 0 to 12. Optional `logo` values
are `MIDEN`, `ETH`, `USDC`, and `BTC`. Optional `priceSymbol` values are `ETH`,
`BTC`, and `USDC`.

`onboarding.inviteOnly` is an optional boolean. `mainnetCountdown.enabled` is a
boolean; when true, `launchAt` must be a valid UTC timestamp such as
`2026-10-26T16:00:00Z`.

`limits.bridgeInMaxBalanceUsd` is an optional number above zero: the most an
account may hold, in US dollars, once a bridge-in lands. The wallet's deposit
screen refuses a deposit that takes the receiving account's valued holdings past
it. It is a gate on that screen only: a note that arrives any other way is not
refused. A document with no `limits` section sets no ceiling.

## Arcade GC sale

`arcade.sale.seller` names the account whose public PSWAP note sells Game Coins:
a 15-byte `0x` account id. The section exists exactly while
`features.arcadeGcPurchase` is true: the switch on requires it, and an `arcade`
section while the switch is off or absent is refused. It is the one trust
decision the document makes for the Arcade purchase: the wallet finds the live
sale note on chain by the tag the PSWAP script derives from the GC and USDCx
faucets, prices a purchase from the note's own terms, and accepts only a note
whose creator is this seller. Nothing else about the sale is configured here.

## Deposit-address relay

`relay` configures the deposit-address relay. The wallet shows the account's own
EVM address as a deposit address. That address delegates to the Calibur smart
account under EIP-7702. To move a deposit on, the wallet signs a batch of calls
for Calibur, and the relay service submits the batch and pays the gas.

The section exists exactly while `features.relayDeposit` is true: the switch on
requires it, and a `relay` section while the switch is off or absent is refused,
so a stale executor or Calibur pin cannot stay in the document.

```json
"features": { "relayDeposit": true },
"relay": {
  "baseUrl": "https://relay.example",
  "executor": "0x…",
  "calibur": {
    "address": "0x000000009b1d0af20d8c6d0a44e162d11f9b8f00",
    "runtimeHash": "0x7fa1bd2edb51499cb83a324acd9d0f35b31774cf8894e26fc13ac0474f4f57a4",
    "domainName": "Calibur",
    "domainVersion": "1.0.0"
  },
  "maxFee": { "l1": "0.50", "l2": "0.05" },
  "feeRecipient": "0x…"
}
```

| Field                   | Meaning                                                                                                                                                                                                                                                                  |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `baseUrl`               | Required. The relay service's base URL: an absolute `https:` URL with a host, and no credentials, query, fragment or trailing slash. A trailing slash is refused, not dropped.                                                                                           |
| `executor`              | Required. The relayer account that executes the signed batches, the same on every chain. A 20-byte `0x` address, never the zero address.                                                                                                                                |
| `calibur.address`       | Required. The Calibur implementation the deposit address delegates to, the same on every chain. A 20-byte `0x` address, never the zero address.                                                                                                                         |
| `calibur.runtimeHash`   | Required. The keccak256 of the deployed Calibur runtime code: a 32-byte `0x` hash.                                                                                                                                                                                       |
| `calibur.domainName`    | Required. The EIP-712 domain name of the batch signature: 1 to 32 characters, no control character and no space at either end.                                                                                                                                          |
| `calibur.domainVersion` | Required. The EIP-712 domain version: 1 to 16 characters, with the same text rules.                                                                                                                                                                                      |
| `maxFee`                | Optional. The highest fee the wallet accepts for one relayed batch when the relay deducts its fee, as a USD value: `l1` for an L1 chain (Ethereum and Sepolia) and `l2` for every other chain. Each is optional; the defaults are `"0.50"` and `"0.05"`. The limit names no token: the wallet values the fee in USD with its own price of the fee token, and refuses a higher fee. |
| `maxFee.l1`, `maxFee.l2` | A USD amount above zero as a decimal string: at most 6 digits before the point and at most 6 after it, with no sign, no exponent and no leading zero (`"0.05"`, `"1"`, `"0.5"`). Any other key of `maxFee` is refused.                                                |
| `feeRecipient`          | Optional. The fee recipient the wallet pays when the relay deducts its fee from the deposit. A 20-byte `0x` address, never the zero address. Without it the wallet pays the `executor`, which is the relayer.                                                         |

Addresses and the hash are accepted in any letter case; the wallet keeps them in
lower case. A key that `relay`, `relay.calibur` or `relay.maxFee` repeats in the
source text is refused, because JSON parsing would keep only the last value. A
fee limit is a string, not a JSON number, as every other amount of the document.
The wallet ignores an unknown key of `maxFee`; this check refuses it, because it
is a typing error or the token map of the older shape.

The section has no chain list: the relay applies to every chain of
`supportedEvmChains`, and the relay service tells the wallet at run time when it
does not serve a chain. An unknown key in the section is ignored, as the wallet
ignores it; this includes `chains`, the per-chain list of an older shape.

`executor` and `calibur` are what the wallet's vault pins: the wallet signs a
batch only for that Calibur contract and that executor. Change them only together
with the relay service that uses them.

## Deposit page

`deposit` selects the form of the wallet's Deposit page. The page has two forms:
`connect-wallet` connects an external EVM wallet, and `deposit-address` shows the
account's relay deposit address.

```json
"deposit": {
  "defaultMode": "connect-wallet",
  "userSelectable": true
}
```

| Field            | Meaning                                                                                                                                                                              |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `defaultMode`    | Required. `connect-wallet` or `deposit-address`: the form of a user who did not select one.                                                                                          |
| `userSelectable` | Required. A boolean. `true` shows the row "Deposit without connecting a wallet" in Settings > Advanced, and the choice of the user then applies. `false` hides the row, and `defaultMode` applies to every user. |

The section is optional. Without it the form is `connect-wallet` and the row is
hidden. When the section is there, both fields are required. An unknown key is
ignored, as the wallet ignores it, and a key that the section repeats in the
source text is refused.

The section does not need the relay. An account with no relay deposit address
(the relay is off, or the wallet does not have the account's address) gets the
`connect-wallet` form whatever the section says. So `deposit-address` has an
effect only while `features.relayDeposit` is true.

## Encrypted backup

`backup.baseUrl` is the base URL of the wallet's encrypted multi-device backup
API, a Cloudflare Worker. The wallet encrypts every backup entry on the device
before it sends it, so the server stores ciphertext only and cannot read the
entries. Another device of the same user reads the entries back through the
same API and decrypts them on that device.

```json
"backup": {
  "baseUrl": "https://backup.example.com"
}
```

The section exists exactly while `features.encryptedBackup` is true: the switch
on requires it, and a `backup` section while the switch is off or absent is
refused, so a stale URL cannot stay in the document.

`baseUrl` is an absolute `https:` URL with a host. It can have a path, but no
credentials, no query, no fragment and no trailing slash, because the wallet
appends its routes to it. The host is lower-cased and a default port is dropped.

The backup is a mainnet feature. `mainnet.json` turns the switch on and names
the live Worker, `https://miden-wallet-api.utkarsh-s.workers.dev`. `testnet.json`
and `devnet.json` keep `features.encryptedBackup` false and have no `backup`
section.

## NEAR Intents deposits

`nearIntents` lists the deposits the wallet's Receive page offers through NEAR
Intents (1Click): the user picks an origin chain and token, the wallet shows a
1Click deposit address, and the paired Miden token arrives in the account. The
wallet reads the section on mainnet only.

```json
"nearIntents": {
  "serviceUrl": "https://<1Click proxy host>",
  "midenAssets": {
    "usdcx": {
      "assetId": "1cs_v1:miden:ft:0xe69e6ca6e39df1b10c1e5399399feb",
      "faucetId": "0xe69e6ca6e39df1b10c1e5399399feb",
      "decimals": 6
    }
  },
  "chains": {
    "sol": {
      "name": "Solana",
      "addressKind": "solana",
      "tokens": {
        "USDC": {
          "assetId": "1cs_v1:sol:spl:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
          "decimals": 6,
          "contractAddress": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
          "miden": ["usdcx"]
        }
      }
    }
  }
}
```

`midenAssets`, `chains` and each chain's `tokens` are maps. The order of their
keys is the order the wallet shows, and a repeated key is refused.

- `serviceUrl` is the wallet's 1Click proxy: HTTPS, no credentials, query or
  fragment. The 1Click partner key stays on the proxy and never appears here.
- The section names no app fees. NEAR sets them up on the partner key, and
  1Click adds them to every quote. A leftover `appFees` key is not read.
- `midenAssets` has 1 to 64 entries. The key is the short id a token refers to:
  a lower-case letter, then lower-case letters, digits and hyphens. `assetId` is
  the 1Click asset id, `faucetId` the 15-byte `0x` faucet id and `decimals` an
  integer from 0 to 38. No two entries share an asset id or a faucet.
- `chains` has 1 to 32 entries. The key is the 1Click `blockchain` name, never
  `miden`. `name` is the label the wallet shows, 1 to 64 characters.
  `addressKind` is how the wallet checks a refund address: `evm`, `solana`,
  `bitcoin` or `near`.
- `tokens` has 1 to 64 entries per chain. The key is the symbol the wallet
  shows, 1 to 32 characters, and not a whole number: JSON would move such a key
  to the front. `assetId` is the 1Click asset id, unique in the section.
  `decimals` is an integer from 0 to 38. `contractAddress` is optional. `miden`
  lists 1 to 8 distinct `midenAssets` ids: the Miden tokens this token can
  become.

These values are the wallet's trust anchor. It offers a token only while the
live 1Click token list carries the same asset id on the same chain with the same
decimals and contract address, and a Miden token only while its faucet's
on-chain decimals agree. So copy each value from the 1Click token list
(`GET /v0/tokens`) and the faucet itself; never map a token by its symbol.

The section can be staged while `features.nearIntents` is false. Mainnet
requires it while the switch is true.

## Perps (Hyperliquid)

`perps` configures the Hyperliquid perpetuals integration. `features.perps` acts
as a global kill switch on top of `geo.perps`: when `features.perps` is `false`,
all new trading and deposits are force-disabled, while the `perps` section may
remain present so existing wallets can enter Close-Only / Withdraw-Only Safe Mode
to unwind open positions, orders, or margin balances. When `features.perps` is
`true`, the `perps` section is required.

- `apiUrl` and `wsBaseUrl`: Hyperliquid REST (`https:`) and WebSocket (`wss:`) endpoints.
- `isTestnet`: optional boolean (`false` on mainnet, `true` on testnet).
- `platforms`: optional per-platform switches (`ios`, `android`, `extension`, `desktop`, defaulting to `true`).
- `maxBuilderFeeBps`: integer from `0` to `100` (default `0`). Non-zero values require a non-zero `builderAddress`.
- `maxLeverage`: integer from `1` to `100` (default `40`).
- `termsVersion`: required version string (1 to 32 characters).
- `funding`: optional funding rail settings (`nearIntents` on mainnet with optional `spotUsdcTokenId`; optional `cctp` bridge settings).

## Predictions (Hyperliquid HIP-4)

`predictions` configures the Hyperliquid HIP-4 prediction markets integration.
`features.predictions` acts as a global kill switch on top of `geo.predictions`:
when `features.predictions` is `false`, all new trading and deposits are
force-disabled, while the `predictions` section may remain present so existing
wallets can enter Close-Only / Withdraw-Only Safe Mode to unwind open positions,
orders, or Spot/Perp USDC balances. When `features.predictions` is `true`, the
`predictions` section is required.

- `venue`: prediction venue identifier (optional, defaults to `"hyperliquid-hip4"`).
- `apiUrl` and `wsBaseUrl`: Hyperliquid REST (`https:`) and WebSocket (`wss:`) endpoints.
- `isTestnet`: optional boolean (`false` on mainnet, `true` on testnet).
- `platforms`: optional per-platform switches (`ios`, `android`, `extension`, `desktop`, defaulting to `true`).
- `maxBuilderFeeBps`: integer from `0` to `100` (default `0`). Non-zero values require a non-zero `builderAddress`.
- `minOrderNotionalUsd`: optional minimum order notional in USDC (`1` to `1000`, default `10`).
- `termsVersion`: required version string (1 to 32 characters).
- `funding`: optional funding rail settings (`nearIntents` on mainnet with required 32-hex `0x` `spotUsdcTokenId`; optional `cctp` bridge settings).

## Remote push alerts

Set `features.alertsPush` to `true` to enable remote push in clients that support it.
Each device still requires the user's opt-in. An enabled document requires an
`alerts` section with the deployed HTTPS `serviceUrl`. Keep the section in place
when switching remote push off so the known service URL can be re-enabled.

`alerts.platforms` accepts boolean switches for `ios`, `android`, `extension`,
and `desktop`. Unrecognized switch names are rejected. Omitted switches default
to `true`. Set them explicitly at rollout so only qualified platforms are enabled.

Verify each network's relay health and confirm delivery on registered physical
devices before enabling it. The validator checks `GET /healthz` when the switch
is on. Verify FCM delivery on physical Android devices for the initial rollout.

## Guardian operators

`guardians` is optional. It lists the Guardian operators of the network in
picker order, and the first is the default operator. It has 1 to 16 entries.
Absent means the wallet uses the list it ships with.

| Field        | Meaning                                                                                                                                                                                                         |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`         | Unique in the list: 1 to 32 lower-case letters, digits and single hyphens. The wallet draws its bundled logo for `open-zeppelin`, `gateway`, `lambda-class` and `kodax`. `custom` and `no-guardian` are reserved. |
| `name`       | The name the wallet shows (1 to 48 characters).                                                                                                                                                                 |
| `operatedBy` | Who runs the operator (1 to 48 characters).                                                                                                                                                                     |
| `location`   | The operator's region, as the wallet shows it (1 to 48 characters).                                                                                                                                             |
| `endpoint`   | The Guardian base URL (`https:`), unique in the list. A trailing slash and a default port are dropped and the host is lower-cased.                                                                              |

Two optional fields describe the operator in English. The wallet shows them as
written, in every language:

| Field   | Meaning                                                                                                     |
| ------- | ----------------------------------------------------------------------------------------------------------- |
| `about` | One sentence on who runs the operator (1 to 160 characters). Onboarding shows it under the operator's name. |
| `kind`  | A short line on what kind of company runs it (1 to 64 characters). The Change provider sheet shows it.      |

Without them, the wallet shows its own words for the four bundled ids and
`operatedBy` for any other id.

A text has no control character and no space at either end. Each entry needs
the five fields `id`, `name`, `operatedBy`, `location` and `endpoint`.

`guardians` replaces the list the wallet ships with; it does not add to it. The
wallet uses the list in these places:

- A new wallet chooses its operator from it.
- A wallet recovered from its recovery phrase looks for its account at each
  listed operator.
- The wallet reads an account's recovered history from each listed operator.
- When an account's stored operator and its on-chain Guardian key disagree, the
  wallet asks each listed operator for its key, and it can move the account to
  the listed operator that holds the on-chain key.

An account keeps the operator it has. If you remove an operator from the list,
the accounts that use it do not move and continue to work. They lose the name
and logo of their operator, and the wallet no longer reads their recovered
history from it by default. To remove every operator, do not omit `guardians`:
the wallet then uses its own list. An empty list is refused. Older wallets
ignore the field and keep their own list.

A Guardian has no switch: list an operator only when its endpoint is live.

## Earn vaults

`earn.vaults` lists the Epoch lending markets the Earn picker shows. The section
exists exactly while `features.earn` is true: Earn on requires a non-empty list,
and an `earn` section while Earn is off or `features.earn` is absent is refused,
so a stale list cannot stay in the document.

```json
"earn": {
  "vaults": [
    {
      "id": "aave-v3-base-usdc",
      "marketUid": "AAVE_V3:8453:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
      "name": "Aave V3 USDC",
      "protocol": "1delta",
      "logo": "icons/aave.svg"
    }
  ]
}
```

| Field             | Meaning                                                                                                                                                                                                                                                         |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`              | Required. Unique in the list: a lower-case letter, then lower-case letters, digits and hyphens.                                                                                                                                                                 |
| `marketUid`       | Required. Unique in the list. Epoch's market id `LENDER_KEY:chainId:underlying`: `LENDER_KEY` is upper-case letters, digits and `_`; `chainId` is the `chainId` of a `supportedEvmChains` entry with a `bridges.epoch` route; `underlying` is the lower-case 0x address of that route's `tokens.USDC.contractAddress`. |
| `name`            | Required. The name the wallet shows (1 to 64 characters).                                                                                                                                                                                                       |
| `protocol`        | Required. `1delta` or `dummy-lending`: the string Epoch hashes into `protocolHashIdentifier` (`keccak256(toBytes(protocol))`). Mainnet vaults use `1delta`.                                                                                                     |
| `about`           | Optional. A description the wallet shows (at most 200 characters).                                                                                                                                                                                              |
| `risk`            | Optional. `low`, `medium` or `high`.                                                                                                                                                                                                                            |
| `depositsEnabled` | Optional boolean, default `true`. `false` marks a vault that takes no new deposits.                                                                                                                                                                              |
| `logo`            | Optional. The path of a logo file in this repository, relative to the document: `icons/<name>.svg` or `icons/<name>.png`, where `<name>` is lower-case letters and digits in groups joined by single hyphens. Several vaults can name one file. |

`name` and `about` are literal English text. The wallet shows them as written,
in every language, and never translates them.

### Vault logos

The wallet fetches a `logo` from the directory it fetched the document from:
`https://raw.githubusercontent.com/0xMiden/wallet-config/main/icons/aave.svg`
for the published documents. When a vault has no `logo`, or the file cannot be
fetched, the wallet draws the mark it bundles for the protocol, else the
protocol's initial. Where each file comes from is in
[`icons/README.md`](icons/README.md).

The validator reads each named file from the repository, also with
`--no-smoke`, and refuses the document when a file breaks one of these rules:

- The file exists at the path, and it is at most 64 KiB (65,536 bytes).
- A PNG starts with the PNG signature.
- An SVG is UTF-8 text that starts with `<svg`, after an optional XML
  declaration and whitespace.
- An SVG contains no `<script`, no `<foreignObject`, no event handler attribute
  (` on…=`), no `javascript:`, and no `href` or `xlink:href` whose value does
  not start with `#`.

So a logo cannot run code or load a remote resource. Give an SVG a square
`viewBox` and no fixed `width` or `height` on its root, so the wallet can size
it. Remove metadata, comments, `<title>`, `<desc>` and editor namespaces before
you add a file.

List order is the picker order. The first vault with deposits enabled is the
default market. Do not sort the list.

A market must lend the USDC of an Epoch route, so add the chain's `epoch` route
to `supportedEvmChains` before you list a market on it. A vault the Epoch
catalogue does not serve cannot be listed: for example, MetaMorpho vaults are
not in the `/pools` catalogue, which lists only raw Morpho Blue markets
(`MORPHO_BLUE_<market id>`).

## Borrow markets

`borrow.markets` lists the loans the Borrow side of the Earn tab offers. The user
locks ETH from Miden at an address made for that loan, and the borrowed USDC goes
back to Miden. List order is the order the wallet tries.

`features.borrow` controls **new** loans only. The section can stay while the
switch is `false`, and it must stay while users have open loans: the wallet reads
the contracts from here to show a loan, repay it and return the ETH. To stop new
loans in one market, set its `borrowEnabled` to `false`. Do not remove a market
that has open loans.

```json
"borrow": {
  "markets": [
    {
      "id": "aave-v3-base-eth-usdc",
      "name": "Aave V3",
      "protocol": "aave-v3",
      "chainId": 8453,
      "pool": "0xA238Dd80C259a72e81d7e4664a9801593F98d1c5",
      "collateral": {
        "symbol": "ETH",
        "contractAddress": "0x4200000000000000000000000000000000000006"
      },
      "loan": {
        "symbol": "USDC",
        "contractAddress": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"
      },
      "swapRouter": "0x2626664c2603336E57B271c5C0b26F421741e481",
      "logo": "icons/aave.svg"
    }
  ],
  "relay": { "baseUrl": "https://relay.example", "executor": "0x…", "calibur": { … } }
}
```

| Field | Meaning |
| --- | --- |
| `id` | Required. Unique in the list, with the same form as an Earn vault id. A loan keeps it, so do not change it. |
| `name` | Required. The name the wallet shows (1 to 64 characters). |
| `protocol` | Required. `aave-v3`. |
| `chainId` | Required. The `chainId` of a `supportedEvmChains` entry. |
| `pool` | Required. The Aave pool of the chain. |
| `collateral` | Required. `symbol` is the native coin of the chain's `epoch` route. `contractAddress` is its wrapped token (WETH), which Aave takes. |
| `loan` | Required. The USDC of the chain's `usdcx` route, which carries the loan to Miden. |
| `swapRouter` | Required. Uniswap `SwapRouter02` of the chain. It sells a part of the locked ETH to repay the loan when the user asks for that. |
| `borrowEnabled` | Optional boolean, default `true`. `false` stops new loans in the market. |
| `logo` | Optional. The same rules as an [Earn vault logo](#vault-logos). |

The wallet signs calls to these contracts, so the validator refuses an unknown key
and reads each contract on chain. It also asks the pool for both tokens, because
an Aave pool answers 0 for a token it does not list.

`borrow.relay` is the relay of the loans. It is optional and has the same fields
as the [deposit-address relay](#deposit-address-relay). It does not depend on
`features.relayDeposit` or `features.borrow`, so a user can repay an open loan
while both switches are `false`. Keep it while users have open loans, and change
it together with `relay` when both name the same relay service. Without it, the
loans use `relay`, and turning `features.relayDeposit` off stops all repayments.

The relay refuses a call to a contract it does not allow. Before you turn
`features.borrow` on, add `pool`, `collateral.contractAddress` and `swapRouter` of
each market to `allowedTargets` of its chain in the relay.

The loan limit, the interest rate and the price are not in this file. The wallet
reads them from the pool.

## Validation and publication

Use Node 22:

```sh
node --test scripts/validate.test.mjs
BASE_REF=origin/main node scripts/validate.mjs --no-smoke
node scripts/validate.mjs
```

The final command checks contracts on each enabled route's chain and shared
service health. Executor deposits also check the target contracts when its new
transfer switches are off. It does not check Miden faucets or Circle service
responses. Check these values before publication.

While Earn is on, the final command also asks the Epoch catalogue for the
markets of each lent token (`GET <positionsUrl>/pools?chainId=<id>&count=400&start=0&underlyings=<underlying>`)
and fails when it does not serve a listed `marketUid` (compared in lower case).
A host without the `/pools` route (testnet's) answers 404: the command then gives
a warning that it cannot verify the markets, not an error. `--no-smoke` skips this
check with the others.

While the relay is on, the final command also reads the code at
`relay.calibur.address` on every chain of `supportedEvmChains`, whatever the route
switches say, and fails when the address has no code or when the keccak256 of the
code is not `relay.calibur.runtimeHash`. It does not call `relay.baseUrl` and does
not check `relay.executor`. Check these values before publication.

The final command also asks every listed Guardian for its key
(`GET <endpoint>/pubkey?scheme=ecdsa`, the request the wallet makes). An
operator that `main` does not list yet must answer. An operator already on
`main` that does not answer gives a warning only. Two operators that serve one
key fail. The command cannot tell who operates an endpoint: confirm that with
the operator before publication.

An HTTP 502 response from a service-health or Earn catalogue request is a warning
on every network. The log and pull-request annotation retain the service and exact
URL/status. This exception does not cover other HTTP statuses, DNS or TLS errors,
invalid JSON, unhealthy successful responses, missing markets, Guardian keys, RPC
chain ids or contract reads. Their existing failure rules still apply.

On `testnet.json` every failed live check (service health, Guardian keys, RPC
chain ids and contract reads) is a warning: the command prints it with a `⚠`
and a GitHub `::warning` annotation that shows on the pull request, and the
check still passes. On `mainnet.json` and `devnet.json` they fail as described
above. Schema and URL format errors fail on every network.

Stage a route with both direction switches false. Enable it after its contracts
and services are ready. Keep route data while transfers can need recovery.

Wallets released before the new reader (1.17.3 and earlier) read only the old
root fields `evm`, `agglayer`, and `epoch`; without them every bridge and Earn
feature turns off. Newer wallets
read only `bridge-providers` and `supportedEvmChains`. Keep both shapes, with the
same values, until no supported release reads the old fields. A wallet never
accepts a version below the highest it has accepted, so a revert ships as a new
version.
