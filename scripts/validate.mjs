#!/usr/bin/env node
/**
 * Validate network documents, version changes, and enabled routes with Node 22, and ask every
 * listed Guardian operator for its key. A testnet live check that fails is a warning: testnet
 * services go down often, and an outage must not block an unrelated publication.
 */
import { execFileSync } from "node:child_process";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const BRIDGE_SWITCHES = ["earn"];
export const CHAIN_IDS = {
  sepolia: 11155111,
  "arc-testnet": 5042002,
  "base-sepolia": 84532,
  "arbitrum-sepolia": 421614,
  ethereum: 1,
  base: 8453,
  arbitrum: 42161,
  optimism: 10,
  arc: 5042,
  polygon: 137,
  robinhood: 4663,
};
export const SUPPORTED_EVM_CHAIN_IDS = Object.values(CHAIN_IDS);
/** The marks the wallet ships for a swap token's logo (components/TokenLogo). */
export const SUPPORTED_SWAP_TOKEN_LOGOS = ["MIDEN", "ETH", "USDC", "BTC"];
/** The assets the wallet's price feed quotes (lib/prices/constant.ts KNOWN_SYMBOLS). */
export const SUPPORTED_PRICE_SYMBOLS = ["ETH", "BTC", "USDC"];
/** A fungible faucet's decimals: the protocol allows up to 12 (miden-objects BasicFungibleFaucet::MAX_DECIMALS). */
export const MAX_SWAP_TOKEN_DECIMALS = 12;
/** The swap form opens on the first two tokens, so a list needs at least two. */
export const MIN_SWAP_TOKENS = 2;
/** The wallet pings every listed Guardian operator on the picker, so the list is bounded. */
export const MAX_GUARDIANS = 16;
/** The longest operator id, and the longest name, operator or location the wallet shows. */
export const MAX_GUARDIAN_ID_LENGTH = 32;
export const MAX_GUARDIAN_LABEL_LENGTH = 48;
/** The longest `about` sentence and `kind` line the wallet shows. */
export const MAX_GUARDIAN_ABOUT_LENGTH = 160;
export const MAX_GUARDIAN_KIND_LENGTH = 64;
/** Ids the wallet gives its own entries: the developer's custom endpoint and the no-Guardian choice. */
export const RESERVED_GUARDIAN_IDS = ["custom", "no-guardian"];
/** The protocol strings Epoch hashes into `protocolHashIdentifier` (`keccak256(toBytes(protocol))`). */
export const EARN_PROTOCOLS = ["1delta", "dummy-lending"];
/** The risk labels the Earn picker can show. */
export const EARN_RISKS = ["low", "medium", "high"];
/** The lending protocols the wallet can borrow from. */
export const BORROW_PROTOCOLS = ["aave-v3"];
const BORROW_MARKET_KEYS = [
  "id",
  "name",
  "protocol",
  "chainId",
  "pool",
  "collateral",
  "loan",
  "swapRouter",
  "borrowEnabled",
  "logo",
];
/** The longest vault name and `about` text the wallet shows. */
export const MAX_EARN_VAULT_NAME_LENGTH = 64;
export const MAX_EARN_VAULT_ABOUT_LENGTH = 200;
/** The page size of the `/pools` request that checks the listed markets. */
export const EARN_POOLS_PAGE_SIZE = 400;
/** The largest vault logo file the repository serves. */
export const MAX_EARN_VAULT_LOGO_BYTES = 64 * 1024;
/** The longest EIP-712 domain name and version of the relay's Calibur contract (schema.ts MAX_RELAY_DOMAIN_*). */
export const MAX_RELAY_DOMAIN_NAME_LENGTH = 32;
export const MAX_RELAY_DOMAIN_VERSION_LENGTH = 16;
/** The address that names no account: the relay refuses it for an address that gets authority or funds. */
export const ZERO_EVM_ADDRESS = "0x0000000000000000000000000000000000000000";
/** The forms of the wallet's Deposit page (schema.ts DEPOSIT_MODES). */
export const DEPOSIT_MODES = ["connect-wallet", "deposit-address"];
/** The networks whose failed live checks are warnings; on the others they fail the document. */
export const WARN_ONLY_LIVE_CHECK_NETWORKS = ["testnet"];

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const USD_AMOUNT = /^(?:0|[1-9][0-9]{0,5})(?:\.[0-9]{1,6})?$/;
export const PERPS_PLATFORMS = ["ios", "android", "extension", "desktop"];
export const PREDICTION_VENUES = ["hyperliquid-hip4"];
const SPOT_USDC_TOKEN_ID = /^0x[0-9a-fA-F]{32}$/;
// The address an Epoch route names the chain's native coin with, as the Epoch allocator quotes it.
export const EPOCH_NATIVE_TOKEN = "0x0000000000000000000000000000000000000000";
const MIDEN_ACCOUNT_ID = /^0x[0-9a-fA-F]{30}$/;
const UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
// A token symbol as the protocol's TokenSymbol allows it: 1 to 6 upper-case ASCII letters.
const TOKEN_SYMBOL = /^[A-Z]{1,6}$/;
// An ERC-20 symbol as an AggLayer or Epoch route keys it: 1 to 11 upper-case ASCII letters or digits.
const BRIDGE_TOKEN_SYMBOL = /^[A-Z0-9]{1,11}$/;
// A Guardian operator id: lower-case letters and digits in groups joined by single hyphens.
const GUARDIAN_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
// A Guardian's key commitment as `GET /pubkey` serves it: a 32-byte 0x word.
const GUARDIAN_COMMITMENT = /^0x[0-9a-fA-F]{64}$/;
// A keccak256 hash, such as the Calibur runtime code hash: a 32-byte 0x word.
const BYTES32 = /^0x[0-9a-fA-F]{64}$/;
// The relay fee limits of a document that gives none, in micro-dollars: 0.50 USD on an L1 chain (Ethereum
// and Sepolia) and 0.05 USD on every other chain. The same values as the wallet's DEFAULT_RELAY_MAX_FEE.
const DEFAULT_RELAY_MAX_FEE = { l1: 500_000, l2: 50_000 };
const RELAY_MAX_FEE_KEYS = ["l1", "l2"];
// C0 controls, DEL and C1 controls: none belongs in a line of text the wallet shows.
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f-\u009f]/;
// An Earn vault id: a lower-case letter, then lower-case letters, digits and hyphens.
const EARN_VAULT_ID = /^[a-z][a-z0-9-]*$/;
// An Epoch market: `LENDER_KEY:chainId:underlying`, with a lower-case 0x underlying address.
const EARN_MARKET_UID = /^([A-Z0-9_]+):([1-9][0-9]*):(0x[0-9a-f]{40})$/;
// An Earn vault logo: a file under `icons/`, relative to the directory the document is fetched from.
const EARN_VAULT_LOGO = /^icons\/[a-z0-9]+(-[a-z0-9]+)*\.(svg|png)$/;
// A NEAR Intents Miden asset id: a lower-case letter, then lower-case letters, digits and hyphens.
const NEAR_INTENTS_MIDEN_ASSET_KEY = /^[a-z][a-z0-9-]*$/;
// A NEAR Intents chain id: the 1Click `blockchain` name.
const NEAR_INTENTS_CHAIN_KEY = /^[a-z][a-z0-9-]{0,31}$/;
// A key that JSON.parse moves in front of the other keys, so it cannot keep its place in the document.
const INTEGER_KEY = /^(0|[1-9][0-9]*)$/;
/** How the wallet checks a refund address on a NEAR Intents origin chain. */
export const NEAR_INTENTS_ADDRESS_KINDS = ["evm", "solana", "bitcoin", "near"];
export const MAX_NEAR_INTENTS_MIDEN_ASSETS = 64;
export const MAX_NEAR_INTENTS_CHAINS = 32;
export const MAX_NEAR_INTENTS_TOKENS_PER_CHAIN = 64;
export const MAX_NEAR_INTENTS_TOKEN_OUTPUTS = 8;
// The eight bytes every PNG file starts with.
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
// An SVG starts with its root element, after an optional XML declaration and whitespace.
const SVG_START = /^\s*(<\?xml[^>]*\?>\s*)?<svg[\s>/]/;
// Content that can run code or load a remote resource. An `href` may only point inside the file (`#id`).
const SVG_FORBIDDEN = [
  [/<script/i, "a <script> element"],
  [/<foreignObject/i, "a <foreignObject> element"],
  [/\son[a-z]+\s*=/i, "an event handler attribute (on…)"],
  [/javascript:/i, "a javascript: URL"],
  [
    /[\s:]href\s*=\s*(?:"(?!#)|'(?!#)|[^\s"'])/i,
    "an href or xlink:href that does not start with #",
  ],
];

/** Public RPCs per supported EVM chain, tried in order: one failing provider must not fail a deploy. */
export const EVM_RPCS = {
  5042002: ["https://rpc.testnet.arc.io"],
  84532: ["https://sepolia.base.org"],
  421614: ["https://sepolia-rollup.arbitrum.io/rpc"],
  1: ["https://ethereum-rpc.publicnode.com"],
  8453: ["https://mainnet.base.org"],
  42161: ["https://arb1.arbitrum.io/rpc"],
  10: ["https://mainnet.optimism.io"],
  137: ["https://polygon-bor-rpc.publicnode.com", "https://polygon-rpc.com"],
  4663: ["https://rpc.mainnet.chain.robinhood.com"],
  5042: ["https://rpc.mainnet.arc.io", "https://arc.drpc.org"],
  11155111: [
    "https://ethereum-sepolia-rpc.publicnode.com",
    "https://1rpc.io/sepolia",
    "https://11155111.rpc.thirdweb.com",
  ],
};

const REQUEST_TIMEOUT_MS = 15_000;

const isRecord = (value) =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function utcTimestamp(value) {
  if (typeof value !== "string" || !UTC_TIMESTAMP.test(value)) return undefined;
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return undefined;
  return new Date(parsed).toISOString().slice(0, 19) === value.slice(0, 19)
    ? parsed
    : undefined;
}

function readCountdown(value) {
  if (!isRecord(value)) return { enabled: false };
  const { enabled, launchAt } = value;
  if (enabled !== undefined && typeof enabled !== "boolean")
    return { enabled: false };
  const moment = launchAt === undefined ? undefined : utcTimestamp(launchAt);
  if (launchAt !== undefined && moment === undefined) return { enabled: false };
  return {
    enabled: enabled === true,
    ...(moment === undefined ? {} : { launchAt: moment }),
  };
}

function readSection(body, name, errors) {
  const value = body[name];
  if (value === undefined) return {};
  if (!isRecord(value)) {
    errors.push(`${name} must be an object`);
    return {};
  }
  return value;
}

function readPattern(section, label, field, pattern, kind, errors) {
  const value = section[field];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !pattern.test(value)) {
    errors.push(`${label}.${field} must be ${kind}`);
    return undefined;
  }
  return value.toLowerCase();
}

function readUrl(section, label, field, allowLocalHttp, errors) {
  const value = section[field];
  if (value === undefined) return undefined;
  const name = `${label}.${field}`;
  if (typeof value !== "string") {
    errors.push(`${name} must be a URL string`);
    return undefined;
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    errors.push(`${name} is not a URL`);
    return undefined;
  }
  const local =
    url.protocol === "http:" &&
    (url.hostname === "127.0.0.1" || url.hostname === "localhost");
  if (url.protocol !== "https:" && !(allowLocalHttp && local)) {
    errors.push(`${name} must use https:`);
    return undefined;
  }
  // The wallet appends routes to these (`${allocatorUrl}/health`), which a query or fragment would break.
  if (
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    errors.push(`${name} must not carry credentials, a query or a fragment`);
    return undefined;
  }
  // The wallet's form exactly (schema.ts baseUrl): lowercase host, no default port, no trailing slash.
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

function readWsUrl(section, label, field, allowLocalHttp, errors) {
  const value = section[field];
  if (value === undefined) return undefined;
  const name = `${label}.${field}`;
  if (typeof value !== "string") {
    errors.push(`${name} must be a URL string`);
    return undefined;
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    errors.push(`${name} is not a URL`);
    return undefined;
  }
  const local =
    url.protocol === "ws:" &&
    (url.hostname === "127.0.0.1" || url.hostname === "localhost");
  if (url.protocol !== "wss:" && !(allowLocalHttp && local)) {
    errors.push(`${name} must use wss:`);
    return undefined;
  }
  if (
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    errors.push(`${name} must not carry credentials, a query or a fragment`);
    return undefined;
  }
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, "")}`;
}

/**
 * Place rules. Unknown phrases and features are errors here; the wallet skips a phrase or feature
 * it does not know yet. Same phrases as `src/lib/remote-config/geo.ts` in the wallet.
 */
const GEO_FEATURES = ["wallet", "earn", "swap", "perps", "predictions"];
const GEO_ALIASES = {
  "ny state": "US-NY",
  "new york": "US-NY",
  uk: "GB",
  "united kingdom": "GB",
  "great britain": "GB",
};

function geoPlace(phrase) {
  const text = phrase.trim().replace(/\s+/g, " ").toLowerCase();
  if (!text.startsWith("block ")) return undefined;
  const place = text.slice("block ".length);
  if (Object.hasOwn(GEO_ALIASES, place)) return GEO_ALIASES[place];
  if (/^[a-z]{2}$/.test(place)) return place.toUpperCase();
  const subdivision = /^([a-z]{2})-([a-z0-9]{1,3})$/.exec(place);
  if (!subdivision) return undefined;
  return `${subdivision[1].toUpperCase()}-${subdivision[2].toUpperCase()}`;
}

function geoErrors(body, errors) {
  if (body.geo === undefined) return;
  if (!isRecord(body.geo)) {
    errors.push("geo must be an object");
    return;
  }
  for (const [feature, rules] of Object.entries(body.geo)) {
    const label = `geo.${feature}`;
    if (!GEO_FEATURES.includes(feature)) {
      errors.push(`${label} is not a feature`);
      continue;
    }
    if (!isRecord(rules)) {
      errors.push(`${label} must be an object`);
      continue;
    }
    const seen = new Set();
    for (const [phrase, answer] of Object.entries(rules)) {
      const rule = `${label}.${JSON.stringify(phrase)}`;
      if (answer !== "yes" && answer !== "no") {
        errors.push(`${rule} must be "yes" or "no"`);
        continue;
      }
      const place = geoPlace(phrase);
      if (place === undefined) {
        errors.push(`${rule} is not a place`);
        continue;
      }
      if (seen.has(place)) errors.push(`${label} names ${place} twice`);
      seen.add(place);
    }
  }
}

/**
 * The wallet's `parseBridgeConfig`, with the reasons it rejects and the values it drops.
 * `config` is null exactly when the wallet would ignore the document.
 */
export function parseBridgeConfigDetailed(body, network, options = {}) {
  const errors = [];
  const dropped = [];
  if (!isRecord(body))
    return {
      config: null,
      errors: ["the document must be an object"],
      dropped,
    };
  if (body.network !== network) errors.push(`network must be "${network}"`);
  if (!Number.isSafeInteger(body.version) || body.version < 1)
    errors.push("version must be a positive safe integer");
  const featuresIn = readSection(body, "features", errors);
  const featureNames = [
    "earn",
    "fastBridge",
    "bridgeIn",
    "bridgeOut",
    "nearIntents",
    "arcadeGcPurchase",
    "relayDeposit",
    "openFullscreen",
    "encryptedBackup",
    "perps",
    "predictions",
    "alertsPush",
    "burnerShield",
    "borrow",
  ];
  for (const name of featureNames) {
    if (featuresIn[name] !== undefined && typeof featuresIn[name] !== "boolean")
      errors.push(`features.${name} must be boolean`);
  }
  const providers = readSection(body, "bridge-providers", errors);
  const chains = readSection(body, "supportedEvmChains", errors);
  const required = (object, key, label, pattern) => {
    if (typeof object[key] !== "string" || !pattern.test(object[key]))
      errors.push(`${label}.${key} is missing or invalid`);
  };
  const url = (object, key, label) => {
    if (object[key] === undefined) errors.push(`${label}.${key} is required`);
    readUrl(object, label, key, options.allowLocalHttp === true, errors);
  };
  for (const [name, provider] of Object.entries(providers)) {
    if (!isRecord(provider)) {
      errors.push(`bridge-providers.${name} must be an object`);
      continue;
    }
    switch (name) {
      case "epoch":
        url(provider, "allocatorUrl", name);
        url(provider, "positionsUrl", name);
        if (provider.outputs !== undefined && !isRecord(provider.outputs))
          errors.push("epoch.outputs must be an object");
        for (const [key, output] of Object.entries(
          isRecord(provider.outputs) ? provider.outputs : {},
        )) {
          if (network !== "testnet" || key !== "usdc-testnet-output")
            errors.push(
              `epoch.outputs.${key} is not a supported output on this network`,
            );
          if (!isRecord(output))
            errors.push(`epoch.outputs.${key} must be an object`);
          else
            required(
              output,
              "faucetId",
              `epoch.outputs.${key}`,
              MIDEN_ACCOUNT_ID,
            );
        }
        break;
      case "agglayer":
        url(provider, "indexerUrl", name);
        break;
      case "usdcx":
        if (
          !Number.isInteger(provider.midenDomain) ||
          provider.midenDomain < 0 ||
          provider.midenDomain > 0xffffffff
        )
          errors.push("usdcx.midenDomain must be uint32");
        url(provider, "attestationUrl", name);
        url(provider, "irisUrl", name);
        break;
    }
  }
  const seenIds = new Set();
  for (const [name, chain] of Object.entries(chains)) {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) || !isRecord(chain)) {
      errors.push(`invalid chain ${name}`);
      continue;
    }
    if (CHAIN_IDS[name] !== chain.chainId)
      errors.push(`${name}.chainId does not match the wallet registry`);
    if (seenIds.has(chain.chainId))
      errors.push(`duplicate chain id ${chain.chainId}`);
    seenIds.add(chain.chainId);
    if (!isRecord(chain.bridges)) {
      errors.push(`${name}.bridges must be an object`);
      continue;
    }
    for (const [kind, bridge] of Object.entries(chain.bridges)) {
      const label = `${name}.bridges.${kind}`;
      if (!isRecord(bridge)) {
        errors.push(`${label} must be an object`);
        continue;
      }
      if (!isRecord(providers[kind]))
        errors.push(`${label} requires bridge-providers.${kind}`);
      for (const direction of ["depositEnabled", "withdrawalEnabled"])
        if (typeof bridge[direction] !== "boolean")
          errors.push(`${label}.${direction} must be boolean`);
      switch (kind) {
        case "epoch": {
          // The EVM tokens the route carries, keyed by symbol. The wallet takes the Miden faucet the
          // solver settles a token into from the token-list's entry for its `midenSymbol` (its key
          // when absent); testnet's USDC names its output instead.
          if (!isRecord(bridge.tokens) || Object.keys(bridge.tokens).length === 0) {
            errors.push(`${label}.tokens must list at least one token`);
            break;
          }
          const addresses = new Set();
          for (const [symbol, token] of Object.entries(bridge.tokens)) {
            const tokenLabel = `${label}.tokens.${symbol}`;
            if (!BRIDGE_TOKEN_SYMBOL.test(symbol))
              errors.push(`${tokenLabel} is not a token symbol`);
            if (!isRecord(token)) {
              errors.push(`${tokenLabel} must be an object`);
              continue;
            }
            required(token, "contractAddress", tokenLabel, EVM_ADDRESS);
            const address = String(token.contractAddress).toLowerCase();
            if (addresses.has(address))
              errors.push(`${label}.tokens names ${address} twice`);
            addresses.add(address);
            if (
              token.midenSymbol !== undefined &&
              (typeof token.midenSymbol !== "string" ||
                !BRIDGE_TOKEN_SYMBOL.test(token.midenSymbol))
            )
              errors.push(`${tokenLabel}.midenSymbol is not a token symbol`);
            if (
              token.outputs !== undefined &&
              (!Array.isArray(token.outputs) ||
                new Set(token.outputs).size !== token.outputs.length ||
                token.outputs.some(
                  (key) =>
                    typeof key !== "string" ||
                    !isRecord(providers.epoch?.outputs?.[key]),
                ))
            )
              errors.push(`${tokenLabel} has an invalid output reference`);
          }
          break;
        }
        case "usdcx": {
          const token = bridge.tokens?.USDC;
          if (!isRecord(token)) {
            errors.push(`${label}.tokens.USDC is required`);
            break;
          }
          required(token, "contractAddress", label, EVM_ADDRESS);
          if (
            !Number.isInteger(bridge.domain) ||
            bridge.domain < 0 ||
            bridge.domain > 0xffffffff
          )
            errors.push(`${label}.domain must be uint32`);
          if (bridge.executor !== undefined) {
            if (!isRecord(bridge.executor))
              errors.push(`${label}.executor must be an object`);
            else
              for (const field of ["address", "handler"])
                required(bridge.executor, field, label, EVM_ADDRESS);
          }
          const deposit = bridge.deposit;
          if (bridge.depositEnabled && deposit === undefined)
            errors.push(`${label}.deposit is required while enabled`);
          if (deposit === undefined) break;
          if (!isRecord(deposit)) {
            errors.push(`${label}.deposit must be an object`);
            break;
          }
          switch (deposit.route) {
            case "xreserve":
              required(deposit, "xReserve", label, EVM_ADDRESS);
              break;
            case "executor": {
              for (const field of ["tokenMessenger", "tokenMessengerWithFees"])
                required(deposit, field, label, EVM_ADDRESS);
              const target = chains[deposit.executorChain]?.bridges?.usdcx;
              if (!target?.executor || target.deposit?.route !== "xreserve")
                errors.push(
                  `${label}.executorChain must name an xreserve chain with an executor`,
                );
              break;
            }
            default:
              errors.push(`${label}.deposit.route is invalid`);
          }
          if (bridge.executor && deposit.route !== "xreserve")
            errors.push(`${label}.executor requires xreserve`);
          break;
        }
        case "agglayer":
          required(bridge, "contractAddress", label, EVM_ADDRESS);
          required(bridge, "midenBridgeId", label, MIDEN_ACCOUNT_ID);
          // A Blockscout API root that lists an address's ERC-20 holdings: on a test network the
          // wallet offers the connected wallet's holdings through it, on top of `tokens`.
          readUrl(bridge, label, "tokenApiUrl", options.allowLocalHttp === true, errors);
          // The ERC-20 source tokens the wallet offers for a deposit, keyed by symbol. Native ETH is
          // never listed: the wallet finds it in the Miden bridge's faucet registry, which also must
          // list each token here before the wallet offers it.
          if (bridge.tokens !== undefined) {
            if (!isRecord(bridge.tokens)) {
              errors.push(`${label}.tokens must be an object`);
              break;
            }
            const addresses = new Set();
            for (const [symbol, token] of Object.entries(bridge.tokens)) {
              const tokenLabel = `${label}.tokens.${symbol}`;
              if (!BRIDGE_TOKEN_SYMBOL.test(symbol))
                errors.push(`${tokenLabel} is not a token symbol`);
              if (!isRecord(token)) {
                errors.push(`${tokenLabel} must be an object`);
                continue;
              }
              required(token, "contractAddress", tokenLabel, EVM_ADDRESS);
              const address = String(token.contractAddress).toLowerCase();
              if (addresses.has(address))
                errors.push(`${label}.tokens names ${address} twice`);
              addresses.add(address);
            }
          }
          break;
        default:
          errors.push(`${label} is not a supported bridge`);
      }
    }
  }
  if (featuresIn.earn && !providers.epoch)
    errors.push("Earn requires the Epoch provider");
  const earn = readEarn(
    body.earn,
    featuresIn.earn === true,
    chains,
    options.root ?? REPO_ROOT,
    errors,
  );
  const borrow = readBorrow(
    body.borrow,
    featuresIn.borrow === true,
    chains,
    options.root ?? REPO_ROOT,
    errors,
  );
  if (
    featuresIn.borrow === true &&
    featuresIn.relayDeposit !== true &&
    body.borrow?.relay === undefined
  )
    errors.push(
      "features.borrow requires borrow.relay or features.relayDeposit",
    );
  const swapIn = readSection(body, "swap", errors);
  const swap = {
    tokens: readSwapTokens(swapIn.tokens, errors, dropped),
    etaUrl: readUrl(
      swapIn,
      "swap",
      "etaUrl",
      options.allowLocalHttp === true,
      errors,
    ),
  };
  const guardians = readGuardians(
    body.guardians,
    options.allowLocalHttp === true,
    errors,
  );
  const arcade = readArcade(
    body.arcade,
    featuresIn.arcadeGcPurchase === true,
    errors,
  );
  const relay = readRelay(
    body.relay,
    featuresIn.relayDeposit === true,
    errors,
  );
  const deposit = readDeposit(body.deposit, errors);
  const backup = readBackup(
    body.backup,
    featuresIn.encryptedBackup === true,
    errors,
  );
  const nearIntents = readNearIntents(
    body.nearIntents,
    featuresIn.nearIntents === true,
    network,
    options.allowLocalHttp === true,
    errors,
  );
  const perps = readPerps(
    body.perps,
    featuresIn.perps === true,
    network,
    options.allowLocalHttp === true,
    errors,
  );
  const predictions = readPredictions(
    body.predictions,
    featuresIn.predictions === true,
    network,
    options.allowLocalHttp === true,
    errors,
  );
  const alerts = readAlerts(
    body.alerts,
    featuresIn.alertsPush === true,
    options.allowLocalHttp === true,
    errors,
  );
  const onboarding = readSection(body, "onboarding", errors);
  if (
    onboarding.inviteOnly !== undefined &&
    typeof onboarding.inviteOnly !== "boolean"
  )
    errors.push("onboarding.inviteOnly must be boolean");
  geoErrors(body, errors);
  const limits = readSection(body, "limits", errors);
  if (
    limits.bridgeInMaxBalanceUsd !== undefined &&
    (typeof limits.bridgeInMaxBalanceUsd !== "number" ||
      !Number.isFinite(limits.bridgeInMaxBalanceUsd) ||
      limits.bridgeInMaxBalanceUsd <= 0)
  )
    errors.push("limits.bridgeInMaxBalanceUsd must be a number above zero");
  return {
    config: errors.length
      ? null
      : {
          ...body,
          features: {
            ...featuresIn,
            earn: featuresIn.earn === true,
            nearIntents: featuresIn.nearIntents === true,
            arcadeGcPurchase: featuresIn.arcadeGcPurchase === true,
            openFullscreen: featuresIn.openFullscreen !== false,
            encryptedBackup: featuresIn.encryptedBackup === true,
            perps: featuresIn.perps === true,
            predictions: featuresIn.predictions === true,
            alertsPush: featuresIn.alertsPush === true,
            burnerShield: featuresIn.burnerShield === true,
            borrow: featuresIn.borrow === true,
          },
          "bridge-providers": providers,
          supportedEvmChains: chains,
          swap,
          mainnetCountdown: readCountdown(body.mainnetCountdown),
          onboarding,
          limits,
          ...(guardians === undefined ? {} : { guardians }),
          ...(earn === undefined ? {} : { earn }),
          ...(borrow === undefined ? {} : { borrow }),
          ...(arcade === undefined ? {} : { arcade }),
          ...(relay === undefined ? {} : { relay }),
          ...(deposit === undefined ? {} : { deposit }),
          ...(backup === undefined ? {} : { backup }),
          ...(nearIntents === undefined ? {} : { nearIntents }),
          ...(perps === undefined ? {} : { perps }),
          ...(predictions === undefined ? {} : { predictions }),
          ...(alerts === undefined ? {} : { alerts }),
        },
    errors,
    dropped,
  };
}

/**
 * The wallet's Earn vaults (schema.ts readEarn): the markets the Earn picker shows, in order, with
 * the first vault that takes deposits as the default market. The section exists exactly while
 * `features.earn` is on, so a stale list cannot linger behind a switched-off feature. A bad entry
 * rejects the document. Each market lives on a chain with an Epoch route and lends that route's USDC.
 * A vault's optional logo is a file in the repository at `root`, which the check reads.
 */
function readEarn(value, earnOn, chains, root, errors) {
  if (value === undefined) {
    if (earnOn)
      errors.push("earn.vaults is required while features.earn is on");
    return undefined;
  }
  if (!earnOn) errors.push("earn must be omitted while features.earn is off");
  if (!isRecord(value)) {
    errors.push("earn must be an object");
    return undefined;
  }
  if (!Array.isArray(value.vaults)) {
    errors.push("earn.vaults must be an array");
    return undefined;
  }
  if (earnOn && value.vaults.length === 0)
    errors.push("earn.vaults must name at least one vault while features.earn is on");
  const vaults = [];
  value.vaults.forEach((entry, index) => {
    const label = `earn.vaults[${index}]`;
    if (!isRecord(entry)) {
      errors.push(`${label} must be an object`);
      return;
    }
    const {
      id,
      marketUid,
      name,
      protocol,
      about,
      risk,
      depositsEnabled,
      logo,
    } = entry;
    if (typeof id !== "string" || !EARN_VAULT_ID.test(id))
      errors.push(
        `${label}.id must start with a lower-case letter and hold only lower-case letters, digits and hyphens`,
      );
    readEarnMarket(marketUid, label, chains, errors);
    if (
      typeof name !== "string" ||
      name.length === 0 ||
      name.length > MAX_EARN_VAULT_NAME_LENGTH
    )
      errors.push(
        `${label}.name must be 1 to ${MAX_EARN_VAULT_NAME_LENGTH} characters`,
      );
    if (!EARN_PROTOCOLS.includes(protocol))
      errors.push(`${label}.protocol must be one of ${EARN_PROTOCOLS.join(", ")}`);
    if (
      about !== undefined &&
      (typeof about !== "string" || about.length > MAX_EARN_VAULT_ABOUT_LENGTH)
    )
      errors.push(
        `${label}.about must be a string of at most ${MAX_EARN_VAULT_ABOUT_LENGTH} characters`,
      );
    if (risk !== undefined && !EARN_RISKS.includes(risk))
      errors.push(`${label}.risk must be one of ${EARN_RISKS.join(", ")}`);
    if (depositsEnabled !== undefined && typeof depositsEnabled !== "boolean")
      errors.push(`${label}.depositsEnabled must be boolean`);
    if (logo !== undefined) readEarnLogo(logo, label, root, errors);
    vaults.push({
      id,
      marketUid,
      name,
      protocol,
      depositsEnabled: depositsEnabled !== false,
      ...(about === undefined ? {} : { about }),
      ...(risk === undefined ? {} : { risk }),
      ...(logo === undefined ? {} : { logo }),
    });
  });
  const ids = new Set();
  const marketUids = new Set();
  for (const vault of vaults) {
    if (typeof vault.id === "string" && ids.has(vault.id))
      errors.push(`earn.vaults names id ${vault.id} twice`);
    ids.add(vault.id);
    if (typeof vault.marketUid !== "string") continue;
    const uid = vault.marketUid.toLowerCase();
    if (marketUids.has(uid))
      errors.push(`earn.vaults names market ${vault.marketUid} twice`);
    marketUids.add(uid);
  }
  return { vaults };
}

/**
 * The wallet's Borrow markets (schema.ts readBorrow): the loans the Borrow side of the Earn tab offers,
 * in order. Unlike `earn`, the section may stay while `features.borrow` is off: the switch stops new
 * loans only, and the owner of an open loan must always be able to repay it and take the ETH back.
 * The wallet signs calls to `pool`, `swapRouter` and the two token contracts, so a bad entry rejects
 * the document. `relay` is the relay of the loans: it does not depend on `features.relayDeposit`, so an
 * open loan stays repayable while that switch is off.
 */
function readBorrow(value, borrowOn, chains, root, errors) {
  if (value === undefined) {
    if (borrowOn)
      errors.push("borrow.markets is required while features.borrow is on");
    return undefined;
  }
  if (!isRecord(value)) {
    errors.push("borrow must be an object");
    return undefined;
  }
  if (!Array.isArray(value.markets) || value.markets.length === 0) {
    errors.push("borrow.markets must be a non-empty array");
    return undefined;
  }
  const markets = value.markets.map((entry, index) =>
    readBorrowMarket(entry, `borrow.markets[${index}]`, chains, root, errors),
  );
  const ids = new Set();
  const uids = new Set();
  for (const market of markets) {
    if (market === undefined) continue;
    if (ids.has(market.id))
      errors.push(`borrow.markets names id ${market.id} twice`);
    ids.add(market.id);
    const uid = [
      market.chainId,
      market.pool,
      market.collateral.contractAddress,
      market.loan.contractAddress,
    ].join(":");
    if (uids.has(uid))
      errors.push(`borrow.markets names the market of ${market.id} twice`);
    uids.add(uid);
  }
  const relay =
    value.relay === undefined
      ? undefined
      : readPerpsRelay(value.relay, "borrow.relay", errors);
  return {
    markets: markets.filter((market) => market !== undefined),
    ...(relay === undefined ? {} : { relay }),
  };
}

function readBorrowMarket(entry, label, chains, root, errors) {
  if (!isRecord(entry)) {
    errors.push(`${label} must be an object`);
    return undefined;
  }
  const before = errors.length;
  for (const key of Object.keys(entry))
    if (!BORROW_MARKET_KEYS.includes(key))
      errors.push(`${label}.${key} is not a known key`);
  const { id, name, protocol, chainId, borrowEnabled, logo } = entry;
  if (typeof id !== "string" || !EARN_VAULT_ID.test(id))
    errors.push(
      `${label}.id must start with a lower-case letter and hold only lower-case letters, digits and hyphens`,
    );
  if (
    typeof name !== "string" ||
    name.length === 0 ||
    name.length > MAX_EARN_VAULT_NAME_LENGTH
  )
    errors.push(
      `${label}.name must be 1 to ${MAX_EARN_VAULT_NAME_LENGTH} characters`,
    );
  if (!BORROW_PROTOCOLS.includes(protocol))
    errors.push(
      `${label}.protocol must be one of ${BORROW_PROTOCOLS.join(", ")}`,
    );
  if (borrowEnabled !== undefined && typeof borrowEnabled !== "boolean")
    errors.push(`${label}.borrowEnabled must be boolean`);
  if (logo !== undefined) readEarnLogo(logo, label, root, errors);
  const pool = readBorrowAddress(entry.pool, `${label}.pool`, errors);
  const swapRouter = readBorrowAddress(
    entry.swapRouter,
    `${label}.swapRouter`,
    errors,
  );
  const collateral = readBorrowToken(
    entry.collateral,
    `${label}.collateral`,
    errors,
  );
  const loan = readBorrowToken(entry.loan, `${label}.loan`, errors);
  const chain = Object.values(chains).find(
    (candidate) => isRecord(candidate) && candidate.chainId === chainId,
  );
  if (!chain)
    errors.push(`${label}.chainId names no chain of supportedEvmChains`);
  else if (collateral && loan)
    readBorrowRoutes(chain, collateral, loan, label, errors);
  if (errors.length !== before) return undefined;
  return {
    id,
    name,
    protocol,
    chainId,
    pool,
    collateral,
    loan,
    swapRouter,
    borrowEnabled: borrowEnabled !== false,
    ...(logo === undefined ? {} : { logo }),
  };
}

function readBorrowAddress(value, label, errors) {
  if (
    typeof value !== "string" ||
    !EVM_ADDRESS.test(value) ||
    /^0x0{40}$/.test(value)
  ) {
    errors.push(`${label} must be an EVM address that is not zero`);
    return undefined;
  }
  return value.toLowerCase();
}

function readBorrowToken(value, label, errors) {
  if (!isRecord(value)) {
    errors.push(`${label} must be an object`);
    return undefined;
  }
  if (
    typeof value.symbol !== "string" ||
    !BRIDGE_TOKEN_SYMBOL.test(value.symbol)
  ) {
    errors.push(`${label}.symbol is not a token symbol`);
    return undefined;
  }
  const contractAddress = readBorrowAddress(
    value.contractAddress,
    `${label}.contractAddress`,
    errors,
  );
  return contractAddress === undefined
    ? undefined
    : { symbol: value.symbol, contractAddress };
}

/**
 * A loan needs two routes on its chain: Epoch carries the collateral out of Miden and back, and Circle
 * (`usdcx`) carries the borrowed USDC to Miden. The route switches are not read: they can change while
 * a loan is open.
 */
function readBorrowRoutes(chain, collateral, loan, label, errors) {
  const bridges = isRecord(chain.bridges) ? chain.bridges : {};
  const native = bridges.epoch?.tokens?.[collateral.symbol]?.contractAddress;
  if (native !== EPOCH_NATIVE_TOKEN)
    errors.push(
      `${label}.collateral must be the native coin of an Epoch route on its chain`,
    );
  const usdc = bridges.usdcx?.tokens?.[loan.symbol]?.contractAddress;
  if (String(usdc).toLowerCase() !== loan.contractAddress)
    errors.push(`${label}.loan must be the USDC of the usdcx route on its chain`);
}

/**
 * A vault logo is a file this repository serves under `icons/`; the wallet fetches it at
 * `<base>/<logo>`. The file must exist, stay within the size cap and be a PNG, or an SVG that can
 * neither run code nor load a remote resource. Several vaults may name one file.
 */
function readEarnLogo(logo, label, root, errors) {
  const name = `${label}.logo`;
  if (typeof logo !== "string" || !EARN_VAULT_LOGO.test(logo)) {
    errors.push(
      `${name} must be a path icons/<name>.svg or icons/<name>.png, with a name of lower-case letters and digits in groups joined by single hyphens`,
    );
    return;
  }
  const file = path.join(root, logo);
  let stat;
  try {
    stat = lstatSync(file);
  } catch {
    stat = undefined;
  }
  if (stat === undefined || !stat.isFile()) {
    errors.push(`${name} names ${logo}, which is not a file in the repository`);
    return;
  }
  if (stat.size > MAX_EARN_VAULT_LOGO_BYTES) {
    errors.push(
      `${name} names ${logo}, which is ${stat.size} bytes, more than ${MAX_EARN_VAULT_LOGO_BYTES}`,
    );
    return;
  }
  for (const reason of earnLogoErrors(readFileSync(file), logo))
    errors.push(`${name} names ${logo}, which ${reason}`);
}

/** The reasons a logo file's bytes are refused; `logo` gives the file type by its extension. */
export function earnLogoErrors(bytes, logo) {
  if (bytes.length > MAX_EARN_VAULT_LOGO_BYTES)
    return [`is more than ${MAX_EARN_VAULT_LOGO_BYTES} bytes`];
  switch (path.extname(logo)) {
    case ".png":
      return PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)
        ? []
        : ["does not start with the PNG signature"];
    case ".svg": {
      let text;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        return ["is not UTF-8 text"];
      }
      const reasons = [];
      if (!SVG_START.test(text))
        reasons.push(
          "does not start with <svg after an optional XML declaration",
        );
      for (const [pattern, what] of SVG_FORBIDDEN)
        if (pattern.test(text)) reasons.push(`contains ${what}`);
      return reasons;
    }
    default:
      return ["is neither an SVG nor a PNG file"];
  }
}

/** A market lends the USDC of a chain's Epoch route, on that chain. */
function readEarnMarket(marketUid, label, chains, errors) {
  const match =
    typeof marketUid === "string" ? EARN_MARKET_UID.exec(marketUid) : null;
  if (match === null) {
    errors.push(
      `${label}.marketUid must be LENDER_KEY:chainId:underlying with an upper-case lender key and a lower-case 0x address`,
    );
    return;
  }
  const chainId = Number(match[2]);
  const underlying = match[3];
  const chain = Object.values(chains).find(
    (candidate) =>
      isRecord(candidate) &&
      candidate.chainId === chainId &&
      isRecord(candidate.bridges) &&
      isRecord(candidate.bridges.epoch),
  );
  if (chain === undefined) {
    errors.push(
      `${label}.marketUid names chain ${match[2]}, which has no Epoch route in supportedEvmChains`,
    );
    return;
  }
  const usdc = chain.bridges.epoch.tokens?.USDC?.contractAddress;
  if (typeof usdc !== "string" || usdc.toLowerCase() !== underlying)
    errors.push(
      `${label}.marketUid lends ${underlying}, not the Epoch USDC of chain ${match[2]}`,
    );
}

function readGuardianLabel(
  entry,
  label,
  field,
  errors,
  maxLength = MAX_GUARDIAN_LABEL_LENGTH,
) {
  const value = entry[field];
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > maxLength ||
    value !== value.trim() ||
    CONTROL_CHARACTER.test(value)
  ) {
    errors.push(
      `${label}.${field} must be 1 to ${maxLength} characters with no control character and no space at either end`,
    );
    return undefined;
  }
  return value;
}

// Optional English text the wallet shows as written; absent means the wallet's own words for the id.
function readGuardianText(entry, label, field, maxLength, errors) {
  if (entry[field] === undefined) return {};
  const value = readGuardianLabel(entry, label, field, errors, maxLength);
  return value === undefined ? {} : { [field]: value };
}

/**
 * The wallet's Arcade GC sale (schema.ts readArcade): the account whose public PSWAP note sells Game
 * Coins, which the wallet finds on chain by the note's tag. The section exists exactly while
 * `features.arcadeGcPurchase` is on, so a stale seller cannot linger behind a switched-off feature.
 * The seller is the one trust decision the document makes here: the GC faucet, the price and the
 * live note all come from the chain.
 */
function readArcade(value, purchaseOn, errors) {
  if (value === undefined) {
    if (purchaseOn)
      errors.push("arcade.sale is required while features.arcadeGcPurchase is on");
    return undefined;
  }
  if (!purchaseOn)
    errors.push("arcade must be omitted while features.arcadeGcPurchase is off");
  if (!isRecord(value)) {
    errors.push("arcade must be an object");
    return undefined;
  }
  if (!isRecord(value.sale)) {
    errors.push("arcade.sale must be an object");
    return undefined;
  }
  const seller = readPattern(
    value.sale,
    "arcade.sale",
    "seller",
    MIDEN_ACCOUNT_ID,
    "a 15-byte 0x account id",
    errors,
  );
  if (seller === undefined && value.sale.seller === undefined)
    errors.push("arcade.sale.seller is required");
  return seller === undefined ? undefined : { sale: { seller } };
}

/**
 * The deposit-address relay (schema.ts readRelay): the wallet shows the account's own EVM address as a
 * deposit address, that address delegates to Calibur under EIP-7702, the wallet signs a batch of calls
 * and the relay service submits it and pays the gas. The section exists exactly while
 * `features.relayDeposit` is on, so a stale executor or Calibur pin cannot linger behind a
 * switched-off feature. One set of values applies to every chain of `supportedEvmChains`. A bad field
 * rejects the document; an unknown key is ignored, as the wallet ignores it (an older `chains` list too).
 * Addresses and the hash are accepted in any letter case and kept in lower case.
 */
function readRelay(value, relayOn, errors) {
  if (value === undefined) {
    if (relayOn)
      errors.push("relay is required while features.relayDeposit is on");
    return undefined;
  }
  if (!relayOn)
    errors.push("relay must be omitted while features.relayDeposit is off");
  if (!isRecord(value)) {
    errors.push("relay must be an object");
    return undefined;
  }
  const baseUrl = readRelayBaseUrl(value.baseUrl, errors);
  const executor = readNonZeroAddress(value, "relay", "executor", errors);
  if (value.executor === undefined) errors.push("relay.executor is required");
  const calibur = isRecord(value.calibur) ? value.calibur : {};
  if (!isRecord(value.calibur)) errors.push("relay.calibur must be an object");
  const address = readNonZeroAddress(calibur, "relay.calibur", "address", errors);
  if (isRecord(value.calibur) && calibur.address === undefined)
    errors.push("relay.calibur.address is required");
  const runtimeHash = readPattern(
    calibur,
    "relay.calibur",
    "runtimeHash",
    BYTES32,
    "a 32-byte 0x hash",
    errors,
  );
  if (isRecord(value.calibur) && calibur.runtimeHash === undefined)
    errors.push("relay.calibur.runtimeHash is required");
  const domainName = isRecord(value.calibur)
    ? readGuardianLabel(
        calibur,
        "relay.calibur",
        "domainName",
        errors,
        MAX_RELAY_DOMAIN_NAME_LENGTH,
      )
    : undefined;
  const domainVersion = isRecord(value.calibur)
    ? readGuardianLabel(
        calibur,
        "relay.calibur",
        "domainVersion",
        errors,
        MAX_RELAY_DOMAIN_VERSION_LENGTH,
      )
    : undefined;
  const maxFee = readRelayMaxFee(value.maxFee, errors);
  // The fee recipient receives funds, so the zero address is refused like the executor.
  const feeRecipient = readNonZeroAddress(value, "relay", "feeRecipient", errors);
  return {
    baseUrl,
    executor,
    calibur: { address, runtimeHash, domainName, domainVersion },
    maxFee,
    ...(feeRecipient === undefined ? {} : { feeRecipient }),
  };
}

/**
 * The form of the wallet's Deposit page (schema.ts readDeposit): `defaultMode` is the form that a user
 * gets who did not select one, and `userSelectable` says whether Settings shows the row that changes
 * it. The section is optional. When it is there, both fields are required, and `userSelectable` is a
 * strict boolean. An unknown key is ignored, as the wallet ignores it. A bad section rejects the
 * document. The section does not need the relay: an account with no relay deposit address gets the
 * `connect-wallet` form whatever the section says.
 */
function readDeposit(value, errors) {
  if (value === undefined) return undefined;
  if (!isRecord(value)) {
    errors.push("deposit must be an object");
    return undefined;
  }
  const before = errors.length;
  if (value.defaultMode === undefined) {
    errors.push("deposit.defaultMode is required");
  } else if (!DEPOSIT_MODES.includes(value.defaultMode)) {
    errors.push(
      `deposit.defaultMode must be one of ${DEPOSIT_MODES.join(", ")}`,
    );
  }
  if (value.userSelectable === undefined) {
    errors.push("deposit.userSelectable is required");
  } else if (typeof value.userSelectable !== "boolean") {
    errors.push("deposit.userSelectable must be boolean");
  }
  if (errors.length > before) return undefined;
  return {
    defaultMode: value.defaultMode,
    userSelectable: value.userSelectable,
  };
}

/**
 * The wallet's encrypted backup service (schema.ts readBackup): the base URL of the multi-device
 * backup API, a Cloudflare Worker that stores ciphertext only, since the wallet encrypts every entry
 * on the device. The section exists exactly while `features.encryptedBackup` is on, so a stale URL
 * cannot linger behind a switched-off feature. The wallet appends its routes to `baseUrl`, so the
 * URL must be `https:` with a host and carry no credentials, query, fragment or trailing slash.
 */
function readBackup(value, backupOn, errors) {
  if (value === undefined) {
    if (backupOn)
      errors.push("backup.baseUrl is required while features.encryptedBackup is on");
    return undefined;
  }
  if (!backupOn)
    errors.push("backup must be omitted while features.encryptedBackup is off");
  if (!isRecord(value)) {
    errors.push("backup must be an object");
    return undefined;
  }
  if (value.baseUrl === undefined) {
    errors.push("backup.baseUrl is required");
    return undefined;
  }
  // `new URL` drops an empty query or fragment (`https://host?`), so the text itself is checked too.
  if (typeof value.baseUrl === "string" && /[?#]/.test(value.baseUrl)) {
    errors.push("backup.baseUrl must not carry credentials, a query or a fragment");
    return undefined;
  }
  if (typeof value.baseUrl === "string" && value.baseUrl.endsWith("/")) {
    errors.push("backup.baseUrl must not end with a slash");
    return undefined;
  }
  const baseUrl = readUrl(value, "backup", "baseUrl", false, errors);
  return baseUrl === undefined ? undefined : { baseUrl };
}

function readNearIntentsBody(value, labelPrefix, allowLocalHttp, errors) {
  if (!isRecord(value)) {
    errors.push(`${labelPrefix} must be an object`);
    return undefined;
  }
  const before = errors.length;
  const text = (entry, field, label, maxLength) => {
    const raw = entry[field];
    if (
      typeof raw !== "string" ||
      raw.length < 1 ||
      raw.length > maxLength ||
      CONTROL_CHARACTER.test(raw)
    ) {
      errors.push(
        `${label}.${field} must be 1 to ${maxLength} characters with no control character`,
      );
      return undefined;
    }
    return raw;
  };
  const decimals = (entry, label) => {
    if (
      !Number.isSafeInteger(entry.decimals) ||
      entry.decimals < 0 ||
      entry.decimals > 38
    )
      errors.push(`${label}.decimals must be an integer from 0 to 38`);
    return entry.decimals;
  };
  const entries = (map, label, max) => {
    if (!isRecord(map)) {
      errors.push(`${label} must be an object`);
      return [];
    }
    const list = Object.entries(map);
    if (list.length < 1 || list.length > max)
      errors.push(`${label} must have 1 to ${max} entries`);
    return list;
  };

  if (value.serviceUrl === undefined)
    errors.push(`${labelPrefix}.serviceUrl is required`);
  const serviceUrl = readUrl(
    value,
    labelPrefix,
    "serviceUrl",
    allowLocalHttp,
    errors,
  );
  if (typeof value.serviceUrl === "string" && value.serviceUrl.length > 512)
    errors.push(`${labelPrefix}.serviceUrl must be at most 512 characters`);

  // No `appFees`: NEAR sets the fees up on the partner key, and the wallet does not read a fee list.

  // Every 1Click asset id in the section, Miden ones included: a token must not repeat one.
  const assetIds = new Set();
  const faucetIds = new Set();
  const midenAssets = [];
  for (const [id, asset] of entries(
    value.midenAssets,
    `${labelPrefix}.midenAssets`,
    MAX_NEAR_INTENTS_MIDEN_ASSETS,
  )) {
    const label = `${labelPrefix}.midenAssets.${id}`;
    if (!NEAR_INTENTS_MIDEN_ASSET_KEY.test(id))
      errors.push(`${label} is not a Miden asset id`);
    if (!isRecord(asset)) {
      errors.push(`${label} must be an object`);
      continue;
    }
    const assetId = text(asset, "assetId", label, 256);
    const faucetId = readPattern(
      asset,
      label,
      "faucetId",
      MIDEN_ACCOUNT_ID,
      "a 15-byte 0x account id",
      errors,
    );
    if (faucetId === undefined && asset.faucetId === undefined)
      errors.push(`${label}.faucetId is required`);
    if (assetId !== undefined) {
      if (assetIds.has(assetId))
        errors.push(`${labelPrefix} names the asset ${assetId} twice`);
      assetIds.add(assetId);
    }
    if (faucetId !== undefined) {
      if (faucetIds.has(faucetId))
        errors.push(`${labelPrefix}.midenAssets names the faucet ${faucetId} twice`);
      faucetIds.add(faucetId);
    }
    midenAssets.push({ id, assetId, faucetId, decimals: decimals(asset, label) });
  }
  const midenIds = new Set(midenAssets.map((asset) => asset.id));

  const chains = [];
  for (const [id, chain] of entries(
    value.chains,
    `${labelPrefix}.chains`,
    MAX_NEAR_INTENTS_CHAINS,
  )) {
    const label = `${labelPrefix}.chains.${id}`;
    if (!NEAR_INTENTS_CHAIN_KEY.test(id) || id === "miden")
      errors.push(`${label} is not an origin chain id`);
    if (!isRecord(chain)) {
      errors.push(`${label} must be an object`);
      continue;
    }
    const name = text(chain, "name", label, 64);
    if (!NEAR_INTENTS_ADDRESS_KINDS.includes(chain.addressKind))
      errors.push(
        `${label}.addressKind must be one of ${NEAR_INTENTS_ADDRESS_KINDS.join(", ")}`,
      );
    const tokens = [];
    for (const [symbol, token] of entries(
      chain.tokens,
      `${label}.tokens`,
      MAX_NEAR_INTENTS_TOKENS_PER_CHAIN,
    )) {
      const tokenLabel = `${label}.tokens.${symbol}`;
      if (
        symbol.length < 1 ||
        symbol.length > 32 ||
        CONTROL_CHARACTER.test(symbol)
      )
        errors.push(`${tokenLabel} is not a token symbol`);
      if (INTEGER_KEY.test(symbol))
        errors.push(
          `${tokenLabel} is a whole number, which cannot keep its place in the list`,
        );
      if (!isRecord(token)) {
        errors.push(`${tokenLabel} must be an object`);
        continue;
      }
      const assetId = text(token, "assetId", tokenLabel, 256);
      if (assetId !== undefined) {
        if (assetIds.has(assetId))
          errors.push(`${labelPrefix} names the asset ${assetId} twice`);
        assetIds.add(assetId);
      }
      const contractAddress =
        token.contractAddress === undefined
          ? undefined
          : text(token, "contractAddress", tokenLabel, 256);
      const outputs = token.miden;
      if (
        !Array.isArray(outputs) ||
        outputs.length < 1 ||
        outputs.length > MAX_NEAR_INTENTS_TOKEN_OUTPUTS
      ) {
        errors.push(
          `${tokenLabel}.miden must list 1 to ${MAX_NEAR_INTENTS_TOKEN_OUTPUTS} Miden asset ids`,
        );
      } else {
        for (const output of outputs)
          if (typeof output !== "string" || !midenIds.has(output))
            errors.push(
              `${tokenLabel}.miden names ${JSON.stringify(output)}, which ${labelPrefix}.midenAssets does not have`,
            );
        if (new Set(outputs).size !== outputs.length)
          errors.push(`${tokenLabel}.miden names a Miden asset twice`);
      }
      tokens.push({
        symbol,
        assetId,
        decimals: decimals(token, tokenLabel),
        ...(contractAddress === undefined ? {} : { contractAddress }),
        miden: outputs,
      });
    }
    chains.push({ id, name, addressKind: chain.addressKind, tokens });
  }

  if (errors.length > before) return undefined;
  return {
    serviceUrl,
    chains,
    midenAssets,
  };
}

/**
 * The relay service's base URL as the wallet reads it (schema.ts backupBaseUrl): an absolute https URL
 * with a host and no credentials, query, fragment or trailing slash. Unlike the service URLs above, a
 * trailing slash is refused rather than dropped, and the local http allowance does not apply.
 */
function readRelayBaseUrl(value, errors) {
  const name = "relay.baseUrl";
  if (value === undefined) {
    errors.push(`${name} is required`);
    return undefined;
  }
  if (typeof value !== "string") {
    errors.push(`${name} must be a URL string`);
    return undefined;
  }
  if (value.endsWith("/")) {
    errors.push(`${name} must not end with a slash`);
    return undefined;
  }
  if (value.includes("?") || value.includes("#")) {
    errors.push(`${name} must not carry credentials, a query or a fragment`);
    return undefined;
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    errors.push(`${name} is not a URL`);
    return undefined;
  }
  if (url.protocol !== "https:" || url.hostname === "") {
    errors.push(`${name} must use https: with a host`);
    return undefined;
  }
  if (url.username !== "" || url.password !== "") {
    errors.push(`${name} must not carry credentials, a query or a fragment`);
    return undefined;
  }
  return `${url.origin}${url.pathname === "/" ? "" : url.pathname}`;
}

/** An optional EVM address that gets authority or funds, so never the zero address; lower case. */
function readNonZeroAddress(section, label, field, errors) {
  const address = readPattern(
    section,
    label,
    field,
    EVM_ADDRESS,
    "a 20-byte 0x address",
    errors,
  );
  if (address !== ZERO_EVM_ADDRESS) return address;
  errors.push(`${label}.${field} must not be the zero address`);
  return undefined;
}

/**
 * A USD amount above zero as a decimal string, in micro-dollars (1 USD is 1,000,000), as the wallet reads
 * it (schema.ts usdMicro). Undefined for a value that is not such an amount; a JSON number is refused.
 */
function usdMicro(value) {
  if (typeof value !== "string" || !USD_AMOUNT.test(value)) return undefined;
  const [whole, fraction = ""] = value.split(".");
  const micro = Number(whole) * 1_000_000 + Number(fraction.padEnd(6, "0"));
  return micro > 0 ? micro : undefined;
}

/**
 * The highest fee the wallet accepts for one relayed batch, as a USD value: `l1` for an L1 chain (Ethereum
 * and Sepolia) and `l2` for every other chain. The limit names no token, because the wallet values the fee
 * in USD with its own price of the fee token. Both keys are optional; a limit that the section does not
 * give is the default one. The result is in micro-dollars, as the wallet keeps it. The wallet ignores any
 * other key, so this check refuses it: it is a typing error, or the token map of the older shape. A key
 * repeated exactly is refused from the source text (`validateFile`), because JSON parsing keeps only one.
 */
function readRelayMaxFee(value, errors) {
  if (value === undefined) return { ...DEFAULT_RELAY_MAX_FEE };
  if (!isRecord(value)) {
    errors.push("relay.maxFee must be an object");
    return { ...DEFAULT_RELAY_MAX_FEE };
  }
  const maxFee = { ...DEFAULT_RELAY_MAX_FEE };
  for (const [key, amount] of Object.entries(value)) {
    if (!RELAY_MAX_FEE_KEYS.includes(key)) {
      errors.push(`relay.maxFee key ${key} is not known: the keys are l1 and l2`);
      continue;
    }
    const micro = usdMicro(amount);
    if (micro === undefined) {
      errors.push(
        `relay.maxFee.${key} must be a USD amount above zero as a decimal string, with at most 6 digits before the point and at most 6 after it`,
      );
      continue;
    }
    maxFee[key] = micro;
  }
  return maxFee;
}

/**
 * The wallet's NEAR Intents deposits (schema.ts nearIntents): the origin chains and tokens the
 * Receive tab offers, in order, each with the Miden tokens it can become. `midenAssets`, `chains`
 * and each chain's `tokens` are maps, and the order of their keys is the order the wallet shows. A
 * bad entry rejects the document. The section can be staged while `features.nearIntents` is off;
 * mainnet, the only network the wallet reads it on, requires it while the switch is on.
 */
function readNearIntents(value, on, network, allowLocalHttp, errors) {
  if (value === undefined) {
    if (on && network === "mainnet")
      errors.push("nearIntents is required while features.nearIntents is on");
    return undefined;
  }
  return readNearIntentsBody(value, "nearIntents", allowLocalHttp, errors);
}

function readNonZeroEvmAddress(section, label, field, errors) {
  if (section[field] === undefined) {
    errors.push(`${label}.${field} is required`);
    return undefined;
  }
  const address = readPattern(
    section,
    label,
    field,
    EVM_ADDRESS,
    "a 20-byte 0x address",
    errors,
  );
  if (address === ZERO_EVM_ADDRESS) {
    errors.push(`${label}.${field} must not be the zero address`);
    return undefined;
  }
  return address;
}

function readPerpsRelay(value, label, errors) {
  if (!isRecord(value)) {
    errors.push(`${label} must be an object`);
    return undefined;
  }
  const before = errors.length;
  if (value.baseUrl === undefined) errors.push(`${label}.baseUrl is required`);
  if (typeof value.baseUrl === "string" && /[?#]/.test(value.baseUrl))
    errors.push(`${label}.baseUrl must not carry credentials, a query or a fragment`);
  if (typeof value.baseUrl === "string" && value.baseUrl.endsWith("/"))
    errors.push(`${label}.baseUrl must not end with a slash`);
  const baseUrl = readUrl(value, label, "baseUrl", false, errors);
  const executor = readNonZeroEvmAddress(value, label, "executor", errors);

  let calibur;
  if (!isRecord(value.calibur)) {
    errors.push(`${label}.calibur must be an object`);
  } else {
    const cLabel = `${label}.calibur`;
    const address = readNonZeroEvmAddress(value.calibur, cLabel, "address", errors);
    if (value.calibur.runtimeHash === undefined)
      errors.push(`${cLabel}.runtimeHash is required`);
    const runtimeHash = readPattern(
      value.calibur,
      cLabel,
      "runtimeHash",
      BYTES32,
      "a 32-byte 0x hash",
      errors,
    );
    const domainName = readGuardianLabel(
      value.calibur,
      cLabel,
      "domainName",
      errors,
    );
    if (
      typeof domainName === "string" &&
      domainName.length > MAX_RELAY_DOMAIN_NAME_LENGTH
    ) {
      errors.push(
        `${cLabel}.domainName must be at most ${MAX_RELAY_DOMAIN_NAME_LENGTH} characters`,
      );
    }
    const domainVersion = readGuardianLabel(
      value.calibur,
      cLabel,
      "domainVersion",
      errors,
    );
    if (
      typeof domainVersion === "string" &&
      domainVersion.length > MAX_RELAY_DOMAIN_VERSION_LENGTH
    ) {
      errors.push(
        `${cLabel}.domainVersion must be at most ${MAX_RELAY_DOMAIN_VERSION_LENGTH} characters`,
      );
    }
    calibur = { address, runtimeHash, domainName, domainVersion };
  }

  if (value.maxFee !== undefined) {
    if (!isRecord(value.maxFee)) {
      errors.push(`${label}.maxFee must be an object`);
    } else {
      for (const tier of ["l1", "l2"]) {
        const raw = value.maxFee[tier];
        if (raw === undefined) continue;
        if (typeof raw !== "string" || !USD_AMOUNT.test(raw)) {
          errors.push(`${label}.maxFee.${tier} must be a USD decimal string`);
        } else {
          const [whole, fraction = ""] = raw.split(".");
          if (Number(whole) * 1_000_000 + Number(fraction.padEnd(6, "0")) <= 0) {
            errors.push(`${label}.maxFee.${tier} must be greater than zero`);
          }
        }
      }
    }
  }

  let feeRecipient;
  if (value.feeRecipient !== undefined) {
    feeRecipient = readNonZeroEvmAddress(value, label, "feeRecipient", errors);
  }

  if (errors.length > before) return undefined;
  return {
    baseUrl,
    executor,
    calibur,
    ...(value.maxFee === undefined ? {} : { maxFee: value.maxFee }),
    ...(feeRecipient === undefined ? {} : { feeRecipient }),
  };
}

/**
 * Shared HyperCore market configuration parser (`perps` and `predictions`, schema.ts readPerps /
 * readPredictions): unlike `earn` and `backup`, either section may stay in place while its feature
 * flag is off so Close-Only / Withdraw-Only Safe Mode continues to function for open exposure.
 */
function readPlatforms(value, label, errors) {
  const platforms = {};
  if (value !== undefined && !isRecord(value)) {
    errors.push(`${label} must be an object`);
  } else {
    for (const platform of PERPS_PLATFORMS) {
      const enabled = value?.[platform];
      if (enabled !== undefined && typeof enabled !== "boolean")
        errors.push(`${label}.${platform} must be boolean`);
      platforms[platform] = enabled !== false;
    }
  }
  return platforms;
}

function readAlerts(value, enabled, allowLocalHttp, errors) {
  if (value === undefined) {
    if (enabled) errors.push("alerts is required while features.alertsPush is on");
    return undefined;
  }
  if (!isRecord(value)) {
    errors.push("alerts must be an object");
    return undefined;
  }
  if (value.serviceUrl === undefined) errors.push("alerts.serviceUrl is required");
  if (isRecord(value.platforms)) {
    for (const platform of Object.keys(value.platforms)) {
      if (!PERPS_PLATFORMS.includes(platform))
        errors.push(`alerts.platforms.${platform} is not a supported platform`);
    }
  }
  return {
    serviceUrl: readUrl(value, "alerts", "serviceUrl", allowLocalHttp, errors),
    platforms: readPlatforms(value.platforms, "alerts.platforms", errors),
  };
}

function readHyperCoreMarket(
  feature,
  value,
  featureOn,
  network,
  allowLocalHttp,
  errors,
  parseExtra,
) {
  if (value === undefined) {
    if (featureOn)
      errors.push(`${feature} is required while features.${feature} is on`);
    return undefined;
  }
  if (!isRecord(value)) {
    errors.push(`${feature} must be an object`);
    return undefined;
  }
  const before = errors.length;
  if (value.apiUrl === undefined) errors.push(`${feature}.apiUrl is required`);
  const apiUrl = readUrl(value, feature, "apiUrl", allowLocalHttp, errors);
  if (typeof value.apiUrl === "string" && value.apiUrl.length > 512)
    errors.push(`${feature}.apiUrl must be at most 512 characters`);

  if (value.wsBaseUrl === undefined)
    errors.push(`${feature}.wsBaseUrl is required`);
  const wsBaseUrl = readWsUrl(
    value,
    feature,
    "wsBaseUrl",
    allowLocalHttp,
    errors,
  );
  if (typeof value.wsBaseUrl === "string" && value.wsBaseUrl.length > 512)
    errors.push(`${feature}.wsBaseUrl must be at most 512 characters`);

  if (value.isTestnet !== undefined && typeof value.isTestnet !== "boolean")
    errors.push(`${feature}.isTestnet must be boolean`);

  const platforms = readPlatforms(value.platforms, `${feature}.platforms`, errors);

  const maxBuilderFeeBps =
    value.maxBuilderFeeBps === undefined ? 0 : value.maxBuilderFeeBps;
  if (
    !Number.isSafeInteger(maxBuilderFeeBps) ||
    maxBuilderFeeBps < 0 ||
    maxBuilderFeeBps > 100
  ) {
    errors.push(`${feature}.maxBuilderFeeBps must be an integer from 0 to 100`);
  }
  let builderAddress;
  if (value.builderAddress !== undefined) {
    builderAddress = readNonZeroEvmAddress(
      value,
      feature,
      "builderAddress",
      errors,
    );
  }
  if (
    Number.isSafeInteger(maxBuilderFeeBps) &&
    maxBuilderFeeBps > 0 &&
    builderAddress === undefined &&
    value.builderAddress === undefined
  ) {
    errors.push(
      `${feature}.builderAddress is required when ${feature}.maxBuilderFeeBps is above zero`,
    );
  }

  const extraFields = parseExtra(value, errors);

  if (
    typeof value.termsVersion !== "string" ||
    value.termsVersion.length < 1 ||
    value.termsVersion.length > 32 ||
    CONTROL_CHARACTER.test(value.termsVersion)
  ) {
    errors.push(
      `${feature}.termsVersion must be 1 to 32 characters with no control character`,
    );
  }

  const requireSpotUsdcTokenId = feature === "predictions";
  let funding;
  if (value.funding !== undefined) {
    if (!isRecord(value.funding)) {
      errors.push(`${feature}.funding must be an object`);
    } else {
      let nearIntents;
      if (value.funding.nearIntents !== undefined) {
        if (network !== "mainnet") {
          errors.push(
            `${feature}.funding.nearIntents is only supported on mainnet`,
          );
        } else {
          const niLabel = `${feature}.funding.nearIntents`;
          nearIntents = readNearIntentsBody(
            value.funding.nearIntents,
            niLabel,
            allowLocalHttp,
            errors,
          );
          if (isRecord(value.funding.nearIntents)) {
            const spotUsdcTokenId = value.funding.nearIntents.spotUsdcTokenId;
            if (requireSpotUsdcTokenId) {
              if (spotUsdcTokenId === undefined) {
                errors.push(`${niLabel}.spotUsdcTokenId is required`);
              } else if (
                typeof spotUsdcTokenId !== "string" ||
                !SPOT_USDC_TOKEN_ID.test(spotUsdcTokenId)
              ) {
                errors.push(
                  `${niLabel}.spotUsdcTokenId must be a 32-hex-digit 0x token id`,
                );
              } else if (nearIntents) {
                nearIntents = {
                  ...nearIntents,
                  spotUsdcTokenId: spotUsdcTokenId.toLowerCase(),
                };
              }
            } else if (
              spotUsdcTokenId !== undefined &&
              (typeof spotUsdcTokenId !== "string" ||
                spotUsdcTokenId.length < 1 ||
                spotUsdcTokenId.length > 128 ||
                CONTROL_CHARACTER.test(spotUsdcTokenId))
            ) {
              errors.push(
                `${niLabel}.spotUsdcTokenId must be 1 to 128 characters with no control character`,
              );
            } else if (nearIntents && spotUsdcTokenId !== undefined) {
              nearIntents = { ...nearIntents, spotUsdcTokenId };
            }
          }
        }
      }
      let cctp;
      if (value.funding.cctp !== undefined) {
        const cLabel = `${feature}.funding.cctp`;
        const c = value.funding.cctp;
        if (!isRecord(c)) {
          errors.push(`${cLabel} must be an object`);
        } else {
          if (!Number.isSafeInteger(c.chainId) || c.chainId <= 0) {
            errors.push(`${cLabel}.chainId must be a positive safe integer`);
          }
          const usdc = readNonZeroEvmAddress(c, cLabel, "usdc", errors);
          const tokenMessengerWithFees = readNonZeroEvmAddress(
            c,
            cLabel,
            "tokenMessengerWithFees",
            errors,
          );
          const cctpForwarder = readNonZeroEvmAddress(
            c,
            cLabel,
            "cctpForwarder",
            errors,
          );
          const bridge2 = readNonZeroEvmAddress(c, cLabel, "bridge2", errors);
          if (
            !Number.isSafeInteger(c.hyperEvmDomain) ||
            c.hyperEvmDomain < 0 ||
            c.hyperEvmDomain > 0xffffffff
          ) {
            errors.push(`${cLabel}.hyperEvmDomain must be uint32`);
          }
          const relay =
            c.relay === undefined
              ? undefined
              : readPerpsRelay(c.relay, `${cLabel}.relay`, errors);
          cctp = {
            chainId: c.chainId,
            usdc,
            tokenMessengerWithFees,
            cctpForwarder,
            bridge2,
            hyperEvmDomain: c.hyperEvmDomain,
            ...(relay === undefined ? {} : { relay }),
          };
        }
      }
      if (nearIntents !== undefined || cctp !== undefined) {
        funding = {
          ...(nearIntents === undefined ? {} : { nearIntents }),
          ...(cctp === undefined ? {} : { cctp }),
        };
      }
    }
  }

  if (errors.length > before) return undefined;
  return {
    apiUrl,
    wsBaseUrl,
    isTestnet: value.isTestnet === true,
    platforms,
    maxBuilderFeeBps,
    ...(builderAddress === undefined ? {} : { builderAddress }),
    ...extraFields,
    termsVersion: value.termsVersion,
    ...(funding === undefined ? {} : { funding }),
  };
}

function readPerps(value, perpsOn, network, allowLocalHttp, errors) {
  return readHyperCoreMarket(
    "perps",
    value,
    perpsOn,
    network,
    allowLocalHttp,
    errors,
    (v, errs) => {
      const maxLeverage = v.maxLeverage === undefined ? 40 : v.maxLeverage;
      if (
        !Number.isSafeInteger(maxLeverage) ||
        maxLeverage < 1 ||
        maxLeverage > 100
      ) {
        errs.push("perps.maxLeverage must be an integer from 1 to 100");
      }
      return { maxLeverage };
    },
  );
}

function readPredictions(
  value,
  predictionsOn,
  network,
  allowLocalHttp,
  errors,
) {
  return readHyperCoreMarket(
    "predictions",
    value,
    predictionsOn,
    network,
    allowLocalHttp,
    errors,
    (v, errs) => {
      const venue = v.venue === undefined ? "hyperliquid-hip4" : v.venue;
      if (typeof venue !== "string" || !PREDICTION_VENUES.includes(venue)) {
        errs.push(
          `predictions.venue must be one of ${PREDICTION_VENUES.join(", ")}`,
        );
      }
      const minOrderNotionalUsd =
        v.minOrderNotionalUsd === undefined ? 10 : v.minOrderNotionalUsd;
      if (
        typeof minOrderNotionalUsd !== "number" ||
        !Number.isFinite(minOrderNotionalUsd) ||
        minOrderNotionalUsd < 1 ||
        minOrderNotionalUsd > 1000
      ) {
        errs.push(
          "predictions.minOrderNotionalUsd must be a number from 1 to 1000",
        );
      }
      return { venue, minOrderNotionalUsd };
    },
  );
}

/**
 * The wallet's Guardian operators (schema.ts readGuardians): the list the Guardian picker shows, in
 * order, with the first as the default. A bad entry rejects the document. Absent means the wallet
 * uses the list it ships with; an empty list is refused, because it would leave a new wallet with
 * no operator to choose. An endpoint is kept in the wallet's form, so a trailing slash is dropped.
 */
function readGuardians(value, allowLocalHttp, errors) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    errors.push("guardians must be an array");
    return undefined;
  }
  if (value.length === 0 || value.length > MAX_GUARDIANS) {
    errors.push(
      `guardians must name 1 to ${MAX_GUARDIANS} operators, or be omitted`,
    );
    return undefined;
  }
  const guardians = [];
  value.forEach((entry, index) => {
    const label = `guardians[${index}]`;
    if (!isRecord(entry)) {
      errors.push(`${label} must be an object`);
      return;
    }
    const { id } = entry;
    const idOk =
      typeof id === "string" &&
      id.length <= MAX_GUARDIAN_ID_LENGTH &&
      GUARDIAN_ID.test(id);
    if (!idOk) {
      errors.push(
        `${label}.id must be 1 to ${MAX_GUARDIAN_ID_LENGTH} lower-case letters, digits and single hyphens`,
      );
    } else if (RESERVED_GUARDIAN_IDS.includes(id)) {
      errors.push(`${label}.id "${id}" is reserved by the wallet`);
    }
    const name = readGuardianLabel(entry, label, "name", errors);
    const operatedBy = readGuardianLabel(entry, label, "operatedBy", errors);
    const location = readGuardianLabel(entry, label, "location", errors);
    const endpoint = readUrl(entry, label, "endpoint", allowLocalHttp, errors);
    if (endpoint === undefined && entry.endpoint === undefined)
      errors.push(`${label}.endpoint is required`);
    guardians.push({
      id,
      name,
      operatedBy,
      location,
      endpoint,
      ...readGuardianText(
        entry,
        label,
        "about",
        MAX_GUARDIAN_ABOUT_LENGTH,
        errors,
      ),
      ...readGuardianText(
        entry,
        label,
        "kind",
        MAX_GUARDIAN_KIND_LENGTH,
        errors,
      ),
    });
  });
  const ids = new Set();
  const endpoints = new Set();
  for (const guardian of guardians) {
    if (typeof guardian.id === "string" && ids.has(guardian.id)) {
      errors.push(`guardians names id ${guardian.id} twice`);
    }
    if (guardian.endpoint !== undefined && endpoints.has(guardian.endpoint)) {
      errors.push(`guardians names endpoint ${guardian.endpoint} twice`);
    }
    ids.add(guardian.id);
    endpoints.add(guardian.endpoint);
  }
  return guardians;
}

/**
 * The wallet's swap registry (schema.ts readSwapTokens): the list the swap token picker shows, in
 * order. A bad entry rejects the document; a logo or price symbol the wallet lacks is dropped from
 * its entry only. Absent means no swap tokens, so the wallet shows Swap as unavailable.
 */
function readSwapTokens(value, errors, dropped) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    errors.push("swap.tokens must be an array");
    return [];
  }
  const tokens = [];
  value.forEach((entry, index) => {
    const label = `swap.tokens[${index}]`;
    if (!isRecord(entry)) {
      errors.push(`${label} must be an object`);
      return;
    }
    const { symbol, decimals } = entry;
    if (typeof symbol !== "string" || !TOKEN_SYMBOL.test(symbol)) {
      errors.push(`${label}.symbol must be 1 to 6 upper-case letters`);
    }
    const faucetId = readPattern(
      entry,
      label,
      "faucetId",
      MIDEN_ACCOUNT_ID,
      "a 15-byte 0x account id",
      errors,
    );
    if (faucetId === undefined && entry.faucetId === undefined)
      errors.push(`${label}.faucetId is required`);
    if (
      !Number.isSafeInteger(decimals) ||
      decimals < 0 ||
      decimals > MAX_SWAP_TOKEN_DECIMALS
    ) {
      errors.push(
        `${label}.decimals must be an integer from 0 to ${MAX_SWAP_TOKEN_DECIMALS}`,
      );
    }
    const token = { symbol, faucetId, decimals };
    if (entry.logo !== undefined) {
      if (typeof entry.logo !== "string")
        errors.push(`${label}.logo must be a string`);
      else if (SUPPORTED_SWAP_TOKEN_LOGOS.includes(entry.logo))
        token.logo = entry.logo;
      else
        dropped.push(
          `${label}.logo "${entry.logo}" is not a mark the wallet ships`,
        );
    }
    if (entry.priceSymbol !== undefined) {
      if (typeof entry.priceSymbol !== "string")
        errors.push(`${label}.priceSymbol must be a string`);
      else if (SUPPORTED_PRICE_SYMBOLS.includes(entry.priceSymbol))
        token.priceSymbol = entry.priceSymbol;
      else
        dropped.push(
          `${label}.priceSymbol "${entry.priceSymbol}" is not an asset the wallet's price feed quotes`,
        );
    }
    tokens.push(token);
  });
  const faucetIds = new Set();
  const symbols = new Set();
  for (const token of tokens) {
    if (token.faucetId !== undefined && faucetIds.has(token.faucetId)) {
      errors.push(`swap.tokens names faucet ${token.faucetId} twice`);
    }
    if (typeof token.symbol === "string" && symbols.has(token.symbol)) {
      errors.push(`swap.tokens names symbol ${token.symbol} twice`);
    }
    faucetIds.add(token.faucetId);
    symbols.add(token.symbol);
  }
  return tokens;
}

/**
 * Repo rules, not parse rules: one swap token gives the wallet nothing to open the form on, and a
 * list without the quote service leaves every pair unquoted.
 */
export function swapErrors(config) {
  const errors = [];
  const count = config.swap.tokens.length;
  if (count > 0 && count < MIN_SWAP_TOKENS) {
    errors.push(
      `swap.tokens must name at least ${MIN_SWAP_TOKENS} tokens, or none`,
    );
  }
  if (count > 0 && config.swap.etaUrl === undefined) {
    errors.push("swap.tokens is set but swap.etaUrl is missing");
  }
  return errors;
}

export function parseBridgeConfig(body, network, options) {
  return parseBridgeConfigDetailed(body, network, options).config;
}

export function switchErrors() {
  return [];
}

/** The wallet safely ignores a bad banner; publishing one is still a configuration mistake. */
export function countdownErrors(body) {
  const countdown = body.mainnetCountdown;
  if (countdown === undefined) return [];
  if (!isRecord(countdown)) return ["mainnetCountdown must be an object"];
  const errors = [];
  if (
    countdown.enabled !== undefined &&
    typeof countdown.enabled !== "boolean"
  ) {
    errors.push("mainnetCountdown.enabled must be true or false");
  }
  if (
    countdown.launchAt !== undefined &&
    utcTimestamp(countdown.launchAt) === undefined
  ) {
    errors.push(
      "mainnetCountdown.launchAt must be an RFC 3339 UTC timestamp such as 2026-10-26T00:00:00Z",
    );
  }
  if (countdown.enabled === true && countdown.launchAt === undefined) {
    errors.push(
      "mainnetCountdown.enabled is on but mainnetCountdown.launchAt is missing",
    );
  }
  return errors;
}

/**
 * A changed document must carry a higher version than the base branch's, so a wallet that already
 * holds the base version accepts the new one. A revert to older values is a new, higher version too.
 */
export function versionError(currentText, currentVersion, baseText) {
  if (baseText === null || baseText === currentText) return null;
  let baseVersion;
  try {
    baseVersion = JSON.parse(baseText).version;
  } catch {
    return null;
  }
  if (!Number.isSafeInteger(baseVersion)) return null;
  if (currentVersion > baseVersion) return null;
  return `version must be greater than ${baseVersion}, the base branch's version (a revert is a new, higher version)`;
}

/**
 * The checks the switched-on features need, one per distinct target, and one per Guardian operator:
 * no switch covers the operators, so each one is asked every time. `publishedGuardians` is the
 * endpoints the base branch's document lists. An outage of one of those must not block an
 * unrelated publication, so its check is advisory; an endpoint the base does not list must answer.
 */
export function plannedChecks(config, { publishedGuardians = [] } = {}) {
  const checks = new Map();
  const add = (check) => checks.set(check.key, check);
  for (const guardian of config.guardians ?? []) {
    add({
      key: `guardian:${guardian.endpoint}`,
      kind: "guardian",
      label: `Guardian ${guardian.id}`,
      url: `${guardian.endpoint}/pubkey?scheme=ecdsa`,
      advisory: publishedGuardians.includes(guardian.endpoint),
    });
  }
  const providers = config["bridge-providers"];
  const code = (chainId, address, label) =>
    add({
      key: `code:${chainId}:${address}`,
      kind: "evm-code",
      chainId,
      address,
      label,
    });
  const service = (key, url, healthy) =>
    add({ key, kind: "http", url, healthy });
  if (config.features.alertsPush && config.alerts) {
    service(
      "alerts-push",
      `${config.alerts.serviceUrl}/healthz`,
      (body) => body?.ok === true && body.service === "alerts-push",
    );
  }
  for (const [name, chain] of Object.entries(config.supportedEvmChains)) {
    for (const [kind, bridge] of Object.entries(chain.bridges)) {
      if (!bridge.depositEnabled && !bridge.withdrawalEnabled) continue;
      add({
        key: `chain:${chain.chainId}`,
        kind: "evm-chain",
        chainId: chain.chainId,
      });
      switch (kind) {
        case "epoch":
          service(
            "allocator",
            `${providers.epoch.allocatorUrl}/health`,
            (body) => body?.status === "healthy",
          );
          for (const [symbol, token] of Object.entries(bridge.tokens)) {
            // The native coin has no contract to read: the chain check covers it.
            if (token.contractAddress === EPOCH_NATIVE_TOKEN) continue;
            code(
              chain.chainId,
              token.contractAddress,
              `${name} Epoch ${symbol}`,
            );
            add({
              key: `decimals:${chain.chainId}:${token.contractAddress}`,
              kind: "evm-uint",
              chainId: chain.chainId,
              address: token.contractAddress,
              data: "0x313ce567",
              label: `${name} Epoch ${symbol} decimals()`,
            });
          }
          break;
        case "agglayer":
          service(
            "indexer",
            `${providers.agglayer.indexerUrl}/healthz`,
            (body) => body?.status === "SERVING",
          );
          code(chain.chainId, bridge.contractAddress, `${name} Agglayer`);
          add({
            key: `network:${chain.chainId}:${bridge.contractAddress}`,
            kind: "evm-uint",
            chainId: chain.chainId,
            address: bridge.contractAddress,
            data: "0xbab161bf",
            label: `${name} Agglayer networkID()`,
          });
          for (const [symbol, token] of Object.entries(bridge.tokens ?? {})) {
            code(
              chain.chainId,
              token.contractAddress,
              `${name} Agglayer ${symbol}`,
            );
            add({
              key: `decimals:${chain.chainId}:${token.contractAddress}`,
              kind: "evm-uint",
              chainId: chain.chainId,
              address: token.contractAddress,
              data: "0x313ce567",
              label: `${name} Agglayer ${symbol} decimals()`,
            });
          }
          break;
        case "usdcx": {
          code(
            chain.chainId,
            bridge.tokens.USDC.contractAddress,
            `${name} USDCx USDC`,
          );
          if (!bridge.depositEnabled) break;
          const deposit = bridge.deposit;
          switch (deposit.route) {
            case "xreserve":
              code(chain.chainId, deposit.xReserve, `${name} xReserve`);
              break;
            case "executor": {
              code(
                chain.chainId,
                deposit.tokenMessenger,
                `${name} TokenMessenger`,
              );
              code(
                chain.chainId,
                deposit.tokenMessengerWithFees,
                `${name} TokenMessenger with fees`,
              );
              const target = config.supportedEvmChains[deposit.executorChain];
              const route = target.bridges.usdcx;
              add({
                key: `chain:${target.chainId}`,
                kind: "evm-chain",
                chainId: target.chainId,
              });
              code(target.chainId, route.deposit.xReserve, "executor xReserve");
              code(target.chainId, route.executor.address, "executor");
              code(target.chainId, route.executor.handler, "executor handler");
              break;
            }
          }
          break;
        }
      }
    }
  }
  if (config.features.earn) {
    service(
      "allocator",
      `${providers.epoch.allocatorUrl}/health`,
      (body) => body?.status === "healthy",
    );
    service(
      "positions",
      `${providers.epoch.positionsUrl}/health`,
      (body) => body?.ok === true,
    );
    // One catalogue request per lent token: the listed markets must be ones Epoch serves.
    const pools = new Map();
    for (const vault of config.earn?.vaults ?? []) {
      const [, chainId, underlying] = vault.marketUid.split(":");
      const key = `${chainId}:${underlying}`;
      pools.set(key, [...(pools.get(key) ?? []), vault.marketUid]);
    }
    for (const [key, marketUids] of pools) {
      const [chainId, underlying] = key.split(":");
      add({
        key: `pools:${key}`,
        kind: "earn-pools",
        label: `Earn markets of ${underlying} on chain ${chainId}`,
        url: `${providers.epoch.positionsUrl}/pools?chainId=${chainId}&count=${EARN_POOLS_PAGE_SIZE}&start=0&underlyings=${underlying}`,
        marketUids,
      });
    }
  }
  // Also while features.borrow is off: the wallet signs calls to these contracts for an open loan.
  for (const market of config.borrow?.markets ?? []) {
    const { chainId, pool, collateral, loan, swapRouter, id } = market;
    add({ key: `chain:${chainId}`, kind: "evm-chain", chainId });
    code(chainId, pool, `${id} pool`);
    code(chainId, swapRouter, `${id} swap router`);
    code(chainId, collateral.contractAddress, `${id} ${collateral.symbol}`);
    code(chainId, loan.contractAddress, `${id} ${loan.symbol}`);
    // An Aave pool answers 0 for a token it does not list.
    const reserve = (selector, token) =>
      `${selector}${token.contractAddress.slice(2).padStart(64, "0")}`;
    add({
      key: `borrow-collateral:${id}`,
      kind: "evm-uint",
      positive: true,
      chainId,
      address: pool,
      data: reserve("0xd15e0053", collateral),
      label: `${id} getReserveNormalizedIncome(${collateral.symbol})`,
    });
    add({
      key: `borrow-loan:${id}`,
      kind: "evm-uint",
      positive: true,
      chainId,
      address: pool,
      data: reserve("0x386497fd", loan),
      label: `${id} getReserveNormalizedVariableDebt(${loan.symbol})`,
    });
    if (config.borrow.relay !== undefined) {
      const { address, runtimeHash } = config.borrow.relay.calibur;
      add({
        key: `borrow-calibur:${chainId}:${address}`,
        kind: "evm-code-hash",
        chainId,
        address,
        runtimeHash,
        label: `${id} borrow.relay Calibur`,
      });
    }
  }
  // The relay names no chain list: it applies to every chain of `supportedEvmChains`, whatever the
  // route switches say. So while it is on, each of those chains must hold the pinned Calibur code.
  if (config.relay !== undefined) {
    const { address, runtimeHash } = config.relay.calibur;
    for (const [name, chain] of Object.entries(config.supportedEvmChains)) {
      add({
        key: `chain:${chain.chainId}`,
        kind: "evm-chain",
        chainId: chain.chainId,
      });
      add({
        key: `calibur:${chain.chainId}:${address}`,
        kind: "evm-code-hash",
        chainId: chain.chainId,
        address,
        runtimeHash,
        label: `${name} relay Calibur`,
      });
    }
  }
  return [...checks.values()];
}

async function fetchWithTimeout(fetchImpl, url, init = {}) {
  return fetchImpl(url, {
    ...init,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
}

async function httpHealth(check, fetchImpl) {
  const res = await fetchWithTimeout(fetchImpl, check.url, {
    headers: { accept: "application/json" },
  });
  if (res.status !== 200)
    return {
      ok: false,
      advisory: res.status === 502,
      detail: `${check.url} answered HTTP ${res.status}`,
    };
  let body;
  try {
    body = await res.json();
  } catch {
    return { ok: false, detail: `${check.url} did not answer JSON` };
  }
  return check.healthy(body)
    ? { ok: true, detail: `${check.url} healthy` }
    : {
        ok: false,
        detail: `${check.url} answered ${JSON.stringify(body).slice(0, 160)}`,
      };
}

/** A Guardian answers `GET /pubkey` with its key commitment. The wallet reads the ECDSA key, so the check does too. */
async function guardianPubkey(check, fetchImpl) {
  const res = await fetchWithTimeout(fetchImpl, check.url, {
    headers: { accept: "application/json" },
  });
  if (res.status !== 200)
    return { ok: false, detail: `${check.url} answered HTTP ${res.status}` };
  let body;
  try {
    body = await res.json();
  } catch {
    return { ok: false, detail: `${check.url} did not answer JSON` };
  }
  const commitment = isRecord(body) ? body.commitment : undefined;
  if (typeof commitment !== "string" || !GUARDIAN_COMMITMENT.test(commitment))
    return {
      ok: false,
      detail: `${check.url} answered ${JSON.stringify(body).slice(0, 160)}, not a key commitment`,
    };
  const key = commitment.toLowerCase();
  return {
    ok: true,
    detail: `${check.url} serves commitment ${key}`,
    commitment: key,
  };
}

/**
 * Epoch's catalogue lists the markets it serves for one token on one chain. Every listed vault's
 * market must be among them. A host without the `/pools` route (testnet's) cannot verify the
 * markets, so its 404 is a warning, not a failure.
 */
async function earnPools(check, fetchImpl) {
  const res = await fetchWithTimeout(fetchImpl, check.url, {
    headers: { accept: "application/json" },
  });
  if (res.status === 404)
    return {
      ok: false,
      advisory: true,
      detail: `${check.url} answered HTTP 404, so the host has no /pools route and ${check.marketUids.join(", ")} cannot be verified`,
    };
  if (res.status !== 200)
    return {
      ok: false,
      advisory: res.status === 502,
      detail: `${check.url} answered HTTP ${res.status}`,
    };
  let body;
  try {
    body = await res.json();
  } catch {
    return { ok: false, detail: `${check.url} did not answer JSON` };
  }
  const items = isRecord(body) && isRecord(body.data) ? body.data.items : undefined;
  if (!Array.isArray(items))
    return {
      ok: false,
      detail: `${check.url} answered ${JSON.stringify(body).slice(0, 160)}, not data.items`,
    };
  const served = new Set(
    items
      .map((item) => (isRecord(item) ? item.marketUid : undefined))
      .filter((uid) => typeof uid === "string")
      .map((uid) => uid.toLowerCase()),
  );
  const missing = check.marketUids.filter(
    (uid) => !served.has(uid.toLowerCase()),
  );
  return missing.length === 0
    ? { ok: true, detail: `${check.url} serves ${check.marketUids.join(", ")}` }
    : {
        ok: false,
        detail: `${check.url} does not serve ${missing.join(", ")} (${items.length} markets listed)`,
      };
}

const LANE_MASK = (1n << 64n) - 1n;
// The keccak-f[1600] rotation offset of each lane, indexed x + 5y.
const KECCAK_ROTATIONS = [
  0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8,
  18, 2, 61, 56, 14,
].map(BigInt);
// The 24 round constants, from the LFSR of the Keccak reference.
const KECCAK_ROUND_CONSTANTS = (() => {
  const constants = [];
  let register = 1;
  for (let round = 0; round < 24; round++) {
    let constant = 0n;
    for (let bit = 0; bit < 7; bit++) {
      register = ((register << 1) ^ ((register >> 7) * 0x71)) % 256;
      if (register & 2) constant ^= 1n << BigInt((1 << bit) - 1);
    }
    constants.push(constant);
  }
  return constants;
})();

const rotateLane = (lane, offset) =>
  offset === 0n
    ? lane
    : ((lane << offset) | (lane >> (64n - offset))) & LANE_MASK;

function keccakPermute(state) {
  for (const constant of KECCAK_ROUND_CONSTANTS) {
    const columns = [0, 1, 2, 3, 4].map(
      (x) => state[x] ^ state[x + 5] ^ state[x + 10] ^ state[x + 15] ^ state[x + 20],
    );
    for (let x = 0; x < 5; x++) {
      const mix =
        columns[(x + 4) % 5] ^ rotateLane(columns[(x + 1) % 5], 1n);
      for (let y = 0; y < 25; y += 5) state[x + y] ^= mix;
    }
    const moved = new Array(25);
    for (let x = 0; x < 5; x++)
      for (let y = 0; y < 5; y++)
        moved[y + 5 * ((2 * x + 3 * y) % 5)] = rotateLane(
          state[x + 5 * y],
          KECCAK_ROTATIONS[x + 5 * y],
        );
    for (let y = 0; y < 25; y += 5)
      for (let x = 0; x < 5; x++)
        state[x + y] =
          moved[x + y] ^
          (~moved[((x + 1) % 5) + y] & LANE_MASK & moved[((x + 2) % 5) + y]);
    state[0] ^= constant;
  }
}

/**
 * The Ethereum keccak256 of `bytes` as a lower-case 0x word. Node 22's OpenSSL has no keccak-256
 * digest (its sha3-256 pads differently), so the check that compares deployed code with a pinned
 * runtime hash computes it here.
 */
export function keccak256(bytes) {
  const rate = 136;
  const padded = new Uint8Array((Math.floor(bytes.length / rate) + 1) * rate);
  padded.set(bytes);
  padded[bytes.length] ^= 0x01;
  padded[padded.length - 1] ^= 0x80;
  const state = new Array(25).fill(0n);
  for (let offset = 0; offset < padded.length; offset += rate) {
    for (let lane = 0; lane < rate / 8; lane++) {
      let value = 0n;
      for (let byte = 7; byte >= 0; byte--)
        value = (value << 8n) | BigInt(padded[offset + lane * 8 + byte]);
      state[lane] ^= value;
    }
    keccakPermute(state);
  }
  let hex = "0x";
  for (let lane = 0; lane < 4; lane++)
    for (let byte = 0; byte < 8; byte++)
      hex += Number((state[lane] >> BigInt(8 * byte)) & 0xffn)
        .toString(16)
        .padStart(2, "0");
  return hex;
}

/** JSON-RPC against each of the chain's RPCs in turn; the first answer wins. */
export async function evmRpc(chainId, method, params, fetchImpl) {
  const failures = [];
  for (const url of EVM_RPCS[chainId] ?? []) {
    try {
      const res = await fetchWithTimeout(fetchImpl, url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      if (res.status !== 200) {
        failures.push(`${url}: HTTP ${res.status}`);
        continue;
      }
      const body = await res.json();
      if (isRecord(body) && typeof body.result === "string") return body.result;
      failures.push(
        `${url}: ${JSON.stringify(body?.error ?? body).slice(0, 120)}`,
      );
    } catch (error) {
      failures.push(`${url}: ${error.message}`);
    }
  }
  throw new Error(
    `no RPC for chain ${chainId} answered ${method}: ${failures.join("; ")}`,
  );
}

async function runCheck(check, config, fetchImpl) {
  switch (check.kind) {
    case "http":
      return httpHealth(check, fetchImpl);
    case "guardian":
      return guardianPubkey(check, fetchImpl);
    case "earn-pools":
      return earnPools(check, fetchImpl);
    case "evm-chain": {
      const answered = Number(
        await evmRpc(check.chainId, "eth_chainId", [], fetchImpl),
      );
      return answered === check.chainId
        ? { ok: true, detail: `RPC answers chain ${answered}` }
        : {
            ok: false,
            detail: `RPC answers chain ${answered}, expected ${check.chainId}`,
          };
    }
    case "evm-code": {
      const code = await evmRpc(
        check.chainId,
        "eth_getCode",
        [check.address, "latest"],
        fetchImpl,
      );
      return code.length > 2
        ? {
            ok: true,
            detail: `${check.address} has ${(code.length - 2) / 2} bytes of code`,
          }
        : {
            ok: false,
            detail: `${check.address} has no code on chain ${check.chainId}`,
          };
    }
    case "evm-code-hash": {
      const code = await evmRpc(
        check.chainId,
        "eth_getCode",
        [check.address, "latest"],
        fetchImpl,
      );
      if (!/^0x([0-9a-fA-F]{2})+$/.test(code))
        return {
          ok: false,
          detail: `${check.address} has no code on chain ${check.chainId}`,
        };
      const hash = keccak256(Buffer.from(code.slice(2), "hex"));
      return hash === check.runtimeHash
        ? {
            ok: true,
            detail: `${check.address} has ${(code.length - 2) / 2} bytes of code with the pinned runtime hash`,
          }
        : {
            ok: false,
            detail: `${check.address} code on chain ${check.chainId} hashes to ${hash}, not the pinned ${check.runtimeHash}`,
          };
    }
    case "evm-uint": {
      const result = await evmRpc(
        check.chainId,
        "eth_call",
        [{ to: check.address, data: check.data }, "latest"],
        fetchImpl,
      );
      if (!/^0x[0-9a-fA-F]{64}$/.test(result))
        return {
          ok: false,
          detail: `answered ${result.slice(0, 80)}, not a uint`,
        };
      return check.positive === true && BigInt(result) === 0n
        ? { ok: false, detail: "answers 0, so the token is not listed" }
        : { ok: true, detail: `answers ${BigInt(result)}` };
    }
    default:
      return { ok: false, detail: `unknown check kind ${check.kind}` };
  }
}

export async function smokeTest(config, fetchImpl = fetch, options = {}) {
  const results = [];
  // The wallet names neither of two operators that serve one key, so a shared key is a mistake.
  const commitments = new Map();
  for (const check of plannedChecks(config, options)) {
    const label = check.label ?? check.key;
    const advisory = check.advisory === true;
    try {
      const { commitment, ...result } = await runCheck(
        check,
        config,
        fetchImpl,
      );
      const holder =
        commitment === undefined ? undefined : commitments.get(commitment);
      if (holder !== undefined) {
        results.push({
          label,
          ok: false,
          advisory: false,
          detail: `serves the key commitment ${holder} serves`,
        });
        continue;
      }
      if (commitment !== undefined) commitments.set(commitment, label);
      results.push({ label, advisory, ...result });
    } catch (error) {
      results.push({ label, ok: false, advisory, detail: error.message });
    }
  }
  return results;
}

/** The Guardian endpoints the base branch's document lists, in the wallet's form; none when it has no usable list. */
export function publishedGuardianEndpoints(baseText, network) {
  if (baseText === null) return [];
  try {
    const guardians =
      parseBridgeConfig(JSON.parse(baseText), network)?.guardians ?? [];
    return guardians.map((guardian) => guardian.endpoint);
  } catch {
    return [];
  }
}

export function duplicateKeys(text, target) {
  const duplicates = new Set();
  let at = 0;
  const skipSpace = () => {
    while (at < text.length && " \t\n\r".includes(text[at])) at++;
  };
  const readString = () => {
    const start = at++;
    while (text[at] !== '"') at += text[at] === "\\" ? 2 : 1;
    at++;
    return JSON.parse(text.slice(start, at));
  };
  // An array index is a number in the path, so it never equals a key of `target`.
  const readValue = (path) => {
    skipSpace();
    switch (text[at]) {
      case "{": {
        const watched =
          path.length === target.length &&
          path.every((key, index) => key === target[index]);
        const seen = new Set();
        at++;
        skipSpace();
        while (text[at] !== "}") {
          const key = readString();
          if (watched && seen.has(key)) duplicates.add(key);
          seen.add(key);
          skipSpace();
          at++; // the colon
          readValue([...path, key]);
          skipSpace();
          if (text[at] === ",") at++;
          skipSpace();
        }
        at++;
        return;
      }
      case "[": {
        at++;
        skipSpace();
        for (let index = 0; text[at] !== "]"; index++) {
          readValue([...path, index]);
          skipSpace();
          if (text[at] === ",") at++;
          skipSpace();
        }
        at++;
        return;
      }
      case '"':
        readString();
        return;
      default:
        // A number, true, false or null.
        while (at < text.length && !",]} \t\n\r".includes(text[at])) at++;
    }
  };
  readValue([]);
  return [...duplicates];
}

/** The objects of the relay sections whose repeated keys the source text check refuses. */
const RELAY_OBJECTS = [["relay"], ["borrow", "relay"]].flatMap((relay) => [
  relay,
  [...relay, "calibur"],
  [...relay, "maxFee"],
]);

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

function baseText(baseRef, file, root) {
  if (!baseRef) return null;
  try {
    return execFileSync("git", ["show", `${baseRef}:${file}`], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return null; // a new file has no base
  }
}

/**
 * `file` is relative to `root`, the way `git show <ref>:<file>` names it. `errors` fail the
 * document; `warnings` are failed live checks that do not.
 */
export async function validateFile(
  file,
  { baseRef, smoke, root = REPO_ROOT, fetchImpl = fetch },
) {
  const errors = [];
  const notes = [];
  const warnings = [];
  const network = path.basename(file, ".json");
  const text = readFileSync(path.join(root, file), "utf8");
  let body;
  try {
    body = JSON.parse(text);
  } catch (error) {
    return { errors: [`not JSON: ${error.message}`], notes, warnings };
  }
  // Vault logos are files beside the document, so they are read from the same root.
  const parsed = parseBridgeConfigDetailed(body, network, { root });
  errors.push(...parsed.errors);
  notes.push(...parsed.dropped.map((reason) => `dropped: ${reason}`));
  if (parsed.config === null) return { errors, notes, warnings };
  errors.push(
    ...switchErrors(parsed.config),
    ...swapErrors(parsed.config),
    ...countdownErrors(body),
    ...duplicateKeys(text, ["supportedEvmChains"]).map(
      (key) => `supportedEvmChains repeats ${key}`,
    ),
    // JSON.parse keeps the last of two equal keys, so a repeated entry would silently drop one.
    ...["midenAssets", "chains"].flatMap((map) =>
      duplicateKeys(text, ["nearIntents", map]).map(
        (key) => `nearIntents.${map} repeats ${key}`,
      ),
    ),
    ...(parsed.config.nearIntents?.chains ?? []).flatMap((chain) =>
      duplicateKeys(text, ["nearIntents", "chains", chain.id, "tokens"]).map(
        (key) => `nearIntents.chains.${chain.id}.tokens repeats ${key}`,
      ),
    ),
    ...["perps", "predictions"].flatMap((section) => [
      ...["midenAssets", "chains"].flatMap((map) =>
        duplicateKeys(text, [section, "funding", "nearIntents", map]).map(
          (key) => `${section}.funding.nearIntents.${map} repeats ${key}`,
        ),
      ),
      ...(parsed.config[section]?.funding?.nearIntents?.chains ?? []).flatMap(
        (chain) =>
          duplicateKeys(text, [
            section,
            "funding",
            "nearIntents",
            "chains",
            chain.id,
            "tokens",
          ]).map(
            (key) =>
              `${section}.funding.nearIntents.chains.${chain.id}.tokens repeats ${key}`,
          ),
      ),
    ]),
    ...duplicateKeys(text, [])
      .filter((key) => key === "geo" || key === "relay" || key === "deposit")
      .map((key) => `document repeats ${key}`),
    ...duplicateKeys(text, ["deposit"]).map(
      (key) => `deposit repeats ${key}`,
    ),
    // JSON parsing keeps only the last of a repeated key, so a repeated executor, Calibur pin or fee
    // token would pass unseen.
    ...RELAY_OBJECTS.flatMap((target) =>
      duplicateKeys(text, target).map(
        (key) => `${target.join(".")} repeats ${key}`,
      ),
    ),
    ...duplicateKeys(text, ["geo"]).map((key) => `geo repeats ${key}`),
    ...GEO_FEATURES.flatMap((feature) =>
      duplicateKeys(text, ["geo", feature]).map(
        (key) => `geo.${feature} repeats ${key}`,
      ),
    ),
  );
  const base = baseText(baseRef, file, root);
  const bump = versionError(text, parsed.config.version, base);
  if (bump !== null) errors.push(bump);
  if (smoke && errors.length === 0) {
    const publishedGuardians = publishedGuardianEndpoints(base, network);
    const warnOnly = WARN_ONLY_LIVE_CHECK_NETWORKS.includes(network);
    for (const result of await smokeTest(parsed.config, fetchImpl, {
      publishedGuardians,
    })) {
      if (result.ok) notes.push(`ok: ${result.label}: ${result.detail}`);
      else if (warnOnly || result.advisory)
        warnings.push(`${result.label}: ${result.detail}`);
      else errors.push(`${result.label}: ${result.detail}`);
    }
  }
  return { errors, notes, warnings };
}

/** A GitHub Actions annotation, so a warning shows on the pull request as well as in the log. */
export function warningAnnotation(file, message) {
  const escape = (text) =>
    text.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
  const property = escape(file).replace(/:/g, "%3A").replace(/,/g, "%2C");
  return `::warning file=${property}::${escape(message)}`;
}

export async function main(
  argv,
  { root = REPO_ROOT, baseRef = process.env.BASE_REF, fetchImpl = fetch } = {},
) {
  const smoke = !argv.includes("--no-smoke");
  const named = argv
    .filter((arg) => !arg.startsWith("--"))
    .map((file) => path.relative(root, path.resolve(file)));
  const files =
    named.length > 0
      ? named
      : readdirSync(root).filter((name) => name.endsWith(".json"));
  if (files.length === 0) {
    console.error("no <network>.json documents found");
    return 1;
  }
  let failed = 0;
  for (const file of files) {
    const { errors, notes, warnings } = await validateFile(file, {
      baseRef,
      smoke,
      root,
      fetchImpl,
    });
    console.log(`\n${file}`);
    for (const note of notes) console.log(`  · ${note}`);
    for (const warning of warnings) {
      console.log(`  ⚠ warning: ${warning}`);
      console.log(warningAnnotation(file, warning));
    }
    for (const error of errors) console.log(`  ✗ ${error}`);
    if (errors.length > 0) failed++;
    else console.log("  ✓ valid");
  }
  return failed === 0 ? 0 : 1;
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      console.error(error);
      process.exit(1);
    },
  );
}
