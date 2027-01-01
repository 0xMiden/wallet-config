import test from "node:test";
import assert from "node:assert/strict";
import "./alerts-rollout.test.mjs";
import { execFileSync } from "node:child_process";
import {
  readFileSync,
  readdirSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  EPOCH_NATIVE_TOKEN,
  EVM_RPCS,
  MAX_EARN_VAULT_LOGO_BYTES,
  DEPOSIT_MODES,
  earnLogoErrors,
  evmRpc,
  keccak256,
  parseBridgeConfig,
  parseBridgeConfigDetailed,
  main,
  publishedGuardianEndpoints,
  validateFile,
  duplicateKeys,
  plannedChecks,
  smokeTest,
  versionError,
  warningAnnotation,
} from "./validate.mjs";
const source = JSON.parse(
  readFileSync(new URL("../testnet.json", import.meta.url)),
);
const copy = () => structuredClone(source);
// The route and service checks alone: the Guardian checks have their own tests below.
const withoutGuardians = () => {
  const body = copy();
  delete body.guardians;
  return body;
};
const errors = (body) => parseBridgeConfigDetailed(body, "testnet").errors;
test("published documents use the new schema", async () => {
  for (const file of ["testnet.json", "devnet.json", "mainnet.json"])
    assert.deepEqual((await validateFile(file, { smoke: false })).errors, []);
});
test("open fullscreen defaults on and only accepts boolean overrides", () => {
  const body = copy();
  delete body.features.openFullscreen;
  assert.equal(
    parseBridgeConfigDetailed(body, "testnet").config.features.openFullscreen,
    true,
  );
  body.features.openFullscreen = false;
  assert.equal(
    parseBridgeConfigDetailed(body, "testnet").config.features.openFullscreen,
    false,
  );
  body.features.openFullscreen = "false";
  assert.ok(errors(body).includes("features.openFullscreen must be boolean"));
});
test("alerts push validates enabled and staged relay settings on each network", () => {
  for (const network of ["mainnet", "testnet"]) {
    const body = JSON.parse(readFileSync(new URL(`../${network}.json`, import.meta.url)));
    delete body.alerts;
    body.features.alertsPush = true;
    assert.ok(
      parseBridgeConfigDetailed(body, network).errors.includes(
        "alerts is required while features.alertsPush is on",
      ),
    );
    body.alerts = {
      serviceUrl: "https://relay.example.test/alerts/",
      platforms: { ios: true, android: false },
    };
    const active = parseBridgeConfig(body, network);
    assert.deepEqual(active.alerts, {
      serviceUrl: "https://relay.example.test/alerts",
      platforms: { ios: true, android: false, extension: true, desktop: true },
    });
    const probe = plannedChecks(active).find(({ key }) => key === "alerts-push");
    assert.equal(probe?.url, "https://relay.example.test/alerts/healthz");
    assert.equal(probe.healthy({ ok: true, service: "alerts-push" }), true);
    assert.equal(probe.healthy({ ok: true, service: "other" }), false);
    body.features.alertsPush = false;
    const staged = parseBridgeConfig(body, network);
    assert.deepEqual(staged.alerts, active.alerts);
    assert.equal(plannedChecks(staged).some(({ key }) => key === "alerts-push"), false);
  }
});

test("alerts push rejects malformed settings even when disabled", () => {
  const body = copy();
  body.features.alertsPush = "true";
  assert.ok(errors(body).includes("features.alertsPush must be boolean"));
  body.features.alertsPush = false;
  body.alerts = { serviceUrl: "http://relay.example.test", platforms: { ios: "true" } };
  assert.ok(errors(body).includes("alerts.serviceUrl must use https:"));
  assert.ok(errors(body).includes("alerts.platforms.ios must be boolean"));
  body.alerts = { platforms: [] };
  assert.ok(errors(body).includes("alerts.serviceUrl is required"));
  assert.ok(errors(body).includes("alerts.platforms must be an object"));
});

test("bad route data rejects the document", async (t) => {
  const cases = [
    (b) => {
      b.supportedEvmChains.sepolia.chainId = 1;
    },
    (b) => {
      b.supportedEvmChains.sepolia.bridges.epoch.depositEnabled = "true";
    },
    (b) => {
      b.supportedEvmChains.sepolia.bridges.epoch.tokens.USDC.outputs = [
        "missing",
      ];
    },
    (b) => {
      b.supportedEvmChains.sepolia.bridges.usdcx.deposit.executorChain =
        "missing";
    },
    (b) => {
      delete b.supportedEvmChains["arc-testnet"].bridges.usdcx.executor;
    },
    (b) => {
      b["bridge-providers"].epoch.allocatorUrl = "http://example.com";
    },
    (b) => {
      b["bridge-providers"].usdcx.midenDomain = -1;
    },
    (b) => {
      delete b["bridge-providers"].agglayer;
    },
    (b) => {
      b.supportedEvmChains.sepolia.bridges.usdcx.deposit = null;
    },
    (b) => {
      b.supportedEvmChains.sepolia.bridges.usdcx.tokens.USDC.contractAddress =
        "0x1";
    },
    (b) => {
      b.version = 0;
    },
    (b) => {
      b.network = "devnet";
    },
    (b) => {
      b.onboarding.inviteOnly = "yes";
    },
    (b) => {
      b.limits = { bridgeInMaxBalanceUsd: "1232.462" };
    },
    (b) => {
      b.limits = { bridgeInMaxBalanceUsd: 0 };
    },
    (b) => {
      b.swap.tokens[0].decimals = 1.5;
    },
    (b) => {
      b.supportedEvmChains.sepolia.bridges.agglayer.tokens = [];
    },
    (b) => {
      b.supportedEvmChains.sepolia.bridges.agglayer.tokens.USDC.contractAddress =
        "0x1";
    },
    (b) => {
      b.supportedEvmChains.sepolia.bridges.agglayer.tokens["usdc.e"] = {
        contractAddress: "0x0000000000000000000000000000000000000001",
      };
    },
    (b) => {
      const tokens = b.supportedEvmChains.sepolia.bridges.agglayer.tokens;
      tokens.USDT = { contractAddress: tokens.USDC.contractAddress };
    },
    (b) => {
      b.supportedEvmChains.sepolia.bridges.agglayer.tokenApiUrl =
        "http://eth-sepolia.blockscout.com/api/v2";
    },
  ];
  for (const [index, change] of cases.entries())
    await t.test(`rejects route mutation ${index + 1}`, () => {
      const body = copy();
      change(body);
      assert.ok(errors(body).length > 0);
    });
});
test("Agglayer tokens are optional and each one is probed", () => {
  const body = copy();
  const agglayer = body.supportedEvmChains.sepolia.bridges.agglayer;
  const listed = Object.values(agglayer.tokens).map((token) =>
    token.contractAddress.toLowerCase(),
  );
  const planned = plannedChecks(body).filter(
    (check) =>
      check.address !== undefined &&
      listed.includes(check.address.toLowerCase()),
  );
  for (const kind of ["evm-code", "evm-uint"])
    assert.equal(
      planned.filter((check) => check.kind === kind).length,
      listed.length,
    );
  delete agglayer.tokens;
  assert.deepEqual(errors(body), []);
});
test("mainnet Epoch does not need a testnet faucet or market", () => {
  const body = copy();
  delete body["bridge-providers"].epoch.outputs;
  delete body.supportedEvmChains.sepolia.bridges.epoch.tokens.USDC.outputs;
  assert.deepEqual(errors(body), []);
});
test("an Epoch route lists several tokens, each probed and each naming its token-list symbol", () => {
  const body = copy();
  const epoch = body.supportedEvmChains.sepolia.bridges.epoch;
  epoch.tokens.WETH = {
    contractAddress: "0x7b79995e5f793A07Bc00c21412e50Ecae098E7f9",
    midenSymbol: "ETH",
  };
  assert.deepEqual(errors(body), []);
  const listed = Object.values(epoch.tokens).map((token) =>
    token.contractAddress.toLowerCase(),
  );
  const planned = plannedChecks(body).filter(
    (check) =>
      check.address !== undefined &&
      listed.includes(check.address.toLowerCase()),
  );
  for (const kind of ["evm-code", "evm-uint"])
    assert.equal(
      planned.filter((check) => check.kind === kind).length,
      listed.length,
    );
});
test("an Epoch route lists the native coin at the zero address, with no contract read", () => {
  const body = copy();
  const epoch = body.supportedEvmChains.sepolia.bridges.epoch;
  epoch.tokens.ETH = { contractAddress: EPOCH_NATIVE_TOKEN };
  assert.deepEqual(errors(body), []);
  const planned = plannedChecks(body).filter((check) => check.address === EPOCH_NATIVE_TOKEN);
  assert.deepEqual(planned, []);
});
test("an Epoch route needs no USDC unless an Earn vault lends it", () => {
  const body = copy();
  const epoch = body.supportedEvmChains.sepolia.bridges.epoch;
  epoch.tokens.WETH = {
    contractAddress: "0x7b79995e5f793A07Bc00c21412e50Ecae098E7f9",
  };
  delete epoch.tokens.USDC;
  assert.ok(
    errors(body).some((error) => error.includes("not the Epoch USDC of chain 11155111")),
  );
  delete body.earn;
  body.features.earn = false;
  assert.deepEqual(errors(body), []);
});
test("bad Epoch tokens reject the document", async (t) => {
  const cases = [
    ["no token", (epoch) => (epoch.tokens = {}), "must list at least one token"],
    [
      "a symbol that is not one",
      (epoch) =>
        (epoch.tokens["usdc.e"] = {
          contractAddress: "0x0000000000000000000000000000000000000001",
        }),
      "is not a token symbol",
    ],
    [
      "one address twice",
      (epoch) =>
        (epoch.tokens.USDT = {
          contractAddress: epoch.tokens.USDC.contractAddress,
        }),
      "twice",
    ],
    [
      "a token with no address",
      (epoch) => (epoch.tokens.WETH = {}),
      "tokens.WETH.contractAddress is missing or invalid",
    ],
    [
      "a Miden symbol that is not one",
      (epoch) => (epoch.tokens.USDC.midenSymbol = "usdcx"),
      "tokens.USDC.midenSymbol is not a token symbol",
    ],
  ];
  for (const [name, change, message] of cases)
    await t.test(name, () => {
      const body = copy();
      change(body.supportedEvmChains.sepolia.bridges.epoch);
      assert.ok(errors(body).some((error) => error.includes(message)));
    });
});
test("geo rules name a feature and a place", () => {
  const body = copy();
  body.geo = {
    earn: { "block NY state": "yes", "block UK": "yes", "block US-CA": "no" },
    swap: { "block DE": "no" },
  };
  assert.deepEqual(errors(body), []);
  body.geo.earn["block New York"] = "yes";
  assert.ok(errors(body).some((error) => error.includes("names US-NY twice")));
  body.geo = { bridgeIn: { "block UK": "yes" } };
  assert.ok(errors(body).some((error) => error.includes("geo.bridgeIn is not a feature")));
  body.geo = { earn: { "block Narnia": "yes" } };
  assert.ok(errors(body).some((error) => error.includes("is not a place")));
  body.geo = { earn: { "block UK": true } };
  assert.ok(errors(body).some((error) => error.includes('must be "yes" or "no"')));
});
test("geo remains optional", () => {
  const body = copy();
  delete body.geo;
  assert.deepEqual(errors(body), []);
});
test("geo rejects inherited alias names", async (t) => {
  for (const feature of ["earn", "swap", "perps", "predictions"])
    for (const place of ["constructor", "__proto__"])
      await t.test(`${feature}: ${place}`, () => {
        const body = copy();
        body.geo = { [feature]: { [`block ${place}`]: "yes" } };
        assert.ok(errors(body).some((error) => error.includes("is not a place")));
      });
});
test("geo rejects repeated raw keys before JSON loses them", async (t) => {
  const body = copy();
  delete body.geo;
  const prefix = JSON.stringify(body).slice(0, -1);
  const cases = [
    ['"geo":{},"geo":{"earn":{"block UK":"no"}}', "document repeats geo"],
    ['"geo":{"earn":{"block UK":"yes"},"earn":{"block UK":"no"}}', "geo repeats earn"],
    ['"geo":{"swap":{"block UK":"yes"},"swap":{"block UK":"no"}}', "geo repeats swap"],
    ['"geo":{"perps":{"block US":"yes"},"perps":{"block US":"no"}}', "geo repeats perps"],
    ['"geo":{"predictions":{"block US":"yes"},"predictions":{"block US":"no"}}', "geo repeats predictions"],
    ['"geo":{"earn":{"block UK":"yes","block UK":"no"}}', "geo.earn repeats block UK"],
    ['"geo":{"swap":{"block UK":"yes","block UK":"no"}}', "geo.swap repeats block UK"],
    ['"geo":{"perps":{"block US":"yes","block US":"no"}}', "geo.perps repeats block US"],
    ['"geo":{"predictions":{"block US":"yes","block US":"no"}}', "geo.predictions repeats block US"],
    ['"geo":{"wallet":{"block CU":"yes","block CU":"no"}}', "geo.wallet repeats block CU"],
  ];
  const root = mkdtempSync(path.join(tmpdir(), "config-geo-test-"));
  try {
    for (const [section, expected] of cases)
      await t.test(expected, async () => {
        writeFileSync(path.join(root, "testnet.json"), `${prefix},${section}}`);
        const result = await validateFile("testnet.json", { root, smoke: false });
        assert.ok(result.errors.includes(expected), JSON.stringify(result.errors));
      });
    writeFileSync(
      path.join(root, "testnet.json"),
      `${prefix},"geo":{"earn":{"block UK":"yes"},"swap":{"block UK":"no"},"perps":{"block US":"yes"},"predictions":{"block AU":"yes"}}}`,
    );
    assert.deepEqual((await validateFile("testnet.json", { root, smoke: false })).errors, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
test("published global wallet policy blocks every required jurisdiction", () => {
  const expected = Object.fromEntries(
    ["CU", "IR", "KP", "RU", "BY", "UA-43", "UA-40", "UA-14", "UA-09", "UA-65", "UA-23"]
      .map((place) => [`block ${place}`, "yes"]),
  );
  const expectedPerpsList = [
    "US",
    "PR",
    "VI",
    "GU",
    "AS",
    "MP",
    "UM",
    "UK",
    "CA",
    "BE",
    "FR",
    "HK",
    "CN",
    "SG",
    "JP",
    "SY",
    "MM",
  ];
  const expectedPerps = Object.fromEntries(expectedPerpsList.map((place) => [`block ${place}`, "yes"]));
  const expectedPredictions = Object.fromEntries(
    [...expectedPerpsList, "AU", "IT", "PL", "CH", "TW", "TH", "NL", "PT"].map((place) => [`block ${place}`, "yes"]),
  );
  for (const file of ["testnet.json", "devnet.json", "mainnet.json"]) {
    const body = JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url)));
    assert.deepEqual(body.geo?.wallet, expected, file);
    assert.deepEqual(body.geo?.earn, { "block NY state": "yes", "block UK": "yes" }, file);
    assert.deepEqual(body.geo?.perps, expectedPerps, file);
    assert.deepEqual(body.geo?.predictions, expectedPredictions, file);
  }
});
test("geo wallet rules use the same validated place grammar", () => {
  const body = copy();
  body.geo = { wallet: { "block CU": "yes", "block UA-43": "yes" } };
  assert.deepEqual(errors(body), []);
  body.geo.wallet["block __proto__"] = "yes";
  assert.ok(errors(body).some((error) => error.includes("is not a place")));
});
test("raw duplicate results stay unique across repeated keys and objects", () => {
  for (const target of [[], ["geo"], ["geo", "wallet"], ["geo", "earn"], ["geo", "swap"], ["geo", "perps"], ["geo", "predictions"], ["supportedEvmChains"]]) {
    const wrap = (value) => target.reduceRight((text, key) => `{${JSON.stringify(key)}:${text}}`, value);
    const first = wrap('{"b":0,"a":0,"b":1,"b":2}');
    const second = wrap('{"a":0,"a":1,"b":0,"b":1}');
    assert.deepEqual(duplicateKeys(first, target), ["b"]);
    assert.deepEqual(duplicateKeys(`{${first.slice(1, -1)},${second.slice(1, -1)}}`, target), ["b", "a"]);
  }
});
test("raw duplicate scans remain bounded for large geo objects", async (t) => {
  const keys = Array.from({ length: 100000 }, (_, index) =>
    `block ${String.fromCharCode(65 + Math.floor(index / 46656))}A-${(index % 46656).toString(36).padStart(3, "0")}`,
  );
  const entries = keys.flatMap((key) => [`${JSON.stringify(key)}:"yes"`, `${JSON.stringify(key)}:"no"`]).join(",");
  for (const target of [["geo", "earn"], ["geo", "swap"], ["supportedEvmChains"]])
    await t.test(target.join("."), () => {
      const text = target.reduceRight((value, key) => `{${JSON.stringify(key)}:${value}}`, `{${entries}}`);
      const start = performance.now();
      const duplicates = duplicateKeys(text, target);
      const elapsed = performance.now() - start;
      assert.deepEqual(duplicates, keys);
      assert.ok(elapsed < 5000, `duplicate scan exceeded5000ms: ${Math.round(elapsed)}ms`);
    });
});
test("executor target can have both new-start controls off", () => {
  const body = copy();
  const target = body.supportedEvmChains["arc-testnet"].bridges.usdcx;
  target.depositEnabled = false;
  target.withdrawalEnabled = false;
  assert.deepEqual(errors(body), []);
  assert.ok(
    plannedChecks(body).some(
      (check) => check.address === target.executor.address,
    ),
  );
});
test("duplicate chain keys are detected before JSON loses them", async () => {
  assert.deepEqual(
    duplicateKeys('{"supportedEvmChains":{"sepolia":{},"sepolia":{}}}', [
      "supportedEvmChains",
    ]),
    ["sepolia"],
  );
  const root = mkdtempSync(path.join(tmpdir(), "config-test-"));
  writeFileSync(
    path.join(root, "testnet.json"),
    '{"network":"testnet","version":1,"supportedEvmChains":{"sepolia":{"chainId":11155111,"bridges":{}},"sepolia":{"chainId":11155111,"bridges":{}}}}',
  );
  assert.ok(
    (await validateFile("testnet.json", { root, smoke: false })).errors.some(
      (error) => error.includes("repeats"),
    ),
  );
});
test("smoke checks use the route chain and skip disabled routes", async () => {
  const body = withoutGuardians();
  body.features.earn = false;
  // The relay checks every chain whatever the route switches say: its own tests cover its checks.
  body.features.relayDeposit = false;
  delete body.relay;
  body.features.alertsPush = false;
  for (const chain of Object.values(body.supportedEvmChains))
    for (const bridge of Object.values(chain.bridges)) {
      bridge.depositEnabled = false;
      bridge.withdrawalEnabled = false;
    }
  assert.deepEqual(plannedChecks(body), []);
  body.supportedEvmChains["base-sepolia"].bridges.usdcx.withdrawalEnabled =
    true;
  assert.ok(plannedChecks(body).every((check) => check.chainId === 84532));
  const result = await smokeTest(body, async (url, init) => ({
    status: 200,
    json: async () => ({
      result:
        JSON.parse(init.body).method === "eth_chainId" ? "0x14a34" : "0x1234",
    }),
  }));
  assert.ok(result.every((check) => check.ok));
});
test("changed documents require a higher version", () => {
  assert.ok(versionError("changed", 7, '{"version":7}'));
  assert.equal(versionError("changed", 8, '{"version":7}'), null);
});

test("rejects migrated invalid fixtures", async (t) => {
  const root = new URL("./fixtures/bad/", import.meta.url);
  for (const name of readdirSync(root)) {
    const body = JSON.parse(readFileSync(new URL(name, root)));
    const dir = mkdtempSync(path.join(tmpdir(), "config-regression-"));
    writeFileSync(path.join(dir, "testnet.json"), JSON.stringify(body));
    await t.test(name, async () =>
      assert.ok(
        (await validateFile("testnet.json", { root: dir, smoke: false })).errors
          .length > 0,
        name,
      ),
    );
  }
});

test("accepts migrated valid fixtures", async (t) => {
  const root = new URL("./fixtures/good/", import.meta.url);
  for (const name of readdirSync(root)) {
    const body = JSON.parse(readFileSync(new URL(name, root)));
    const dir = mkdtempSync(path.join(tmpdir(), "config-regression-"));
    writeFileSync(path.join(dir, "testnet.json"), JSON.stringify(body));
    await t.test(name, async () =>
      assert.deepEqual(
        (await validateFile("testnet.json", { root: dir, smoke: false }))
          .errors,
        [],
        name,
      ),
    );
  }
});

test("smoke checks report contract and service failures", async (t) => {
  for (const scenario of [
    "empty code",
    "wrong chain",
    "bad uint",
    "HTTP failure",
    "bad health",
    "invalid JSON",
    "RPC error",
    "fetch error",
  ]) {
    await t.test(scenario, async () => {
      const body = withoutGuardians();
      body.features.alertsPush = false;
      const results = await smokeTest(body, async (url, init) => {
        if (scenario === "fetch error") throw new Error("offline");
        if (init.method !== "POST")
          return {
            status: scenario === "HTTP failure" ? 503 : 200,
            json: async () => {
              if (scenario === "invalid JSON") throw new Error("not JSON");
              return scenario === "bad health"
                ? {}
                : {
                    status: url.includes("healthz") ? "SERVING" : "healthy",
                    ok: true,
                  };
            },
          };
        const request = JSON.parse(init.body);
        let result;
        switch (request.method) {
          case "eth_chainId":
            result =
              scenario === "wrong chain"
                ? "0x1"
                : `0x${Number(Object.entries({ "rpc.testnet.arc.io": 5042002, "sepolia.base.org": 84532, "sepolia-rollup.arbitrum.io": 421614 }).find(([host]) => url.includes(host))?.[1] ?? 11155111).toString(16)}`;
            break;
          case "eth_call":
            result = scenario === "bad uint" ? "0x1" : `0x${"0".repeat(63)}6`;
            break;
          default:
            result = scenario === "empty code" ? "0x" : "0x1234";
        }
        return {
          status: 200,
          json: async () =>
            scenario === "RPC error"
              ? { error: { message: "unavailable" } }
              : { result },
        };
      });
      assert.equal(results.some((result) => result.label === "alerts-push"), false, scenario);
      assert.ok(results.some((result) => !result.ok));
    });
  }
});

test("preserves the published feature keys and validates their boolean values", () => {
  assert.deepEqual(source.features, {
    earn: true,
    fastBridge: true,
    bridgeIn: true,
    bridgeOut: true,
    relayDeposit: true,
    openFullscreen: true,
    encryptedBackup: false,
    perps: true,
    predictions: true,
    alertsPush: true,
    burnerShield: false,
  });
  for (const name of Object.keys(source.features)) {
    const body = copy();
    body.features[name] = false;
    // The Earn vaults and the relay section exist only while their switch is on.
    if (name === "earn") delete body.earn;
    if (name === "relayDeposit") delete body.relay;
    const result = parseBridgeConfigDetailed(body, "testnet");
    assert.deepEqual(result.errors, []);
    assert.equal(result.config.features[name], false);
    body.features[name] = "true";
    assert.ok(errors(body).some(error => error.includes(`features.${name}`)));
  }
});

test("the Arcade GC sale exists exactly while its switch is on and names the seller", () => {
  const mainnet = JSON.parse(
    readFileSync(new URL("../mainnet.json", import.meta.url)),
  );
  const parsed = parseBridgeConfigDetailed(mainnet, "mainnet");
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.config.features.arcadeGcPurchase, true);
  assert.deepEqual(parsed.config.arcade, {
    sale: { seller: "0xa6be5c4d8fdc03415bde66453d5f91" },
  });

  const off = copy();
  assert.equal(
    parseBridgeConfigDetailed(off, "testnet").config.features.arcadeGcPurchase,
    false,
  );
  off.arcade = { sale: { seller: "0xa6be5c4d8fdc03415bde66453d5f91" } };
  assert.ok(errors(off).some((error) => error.includes("arcade must be omitted")));

  const on = copy();
  on.features.arcadeGcPurchase = true;
  assert.ok(errors(on).some((error) => error.includes("arcade.sale is required")));
  on.arcade = { sale: {} };
  assert.ok(errors(on).some((error) => error.includes("arcade.sale.seller is required")));
  on.arcade = { sale: { seller: "mm1azntuhzd3lwqxs2mmeny202ljy3fxnpm" } };
  assert.ok(errors(on).some((error) => error.includes("arcade.sale.seller")));
  on.arcade = { sale: { seller: "0xa6be5c4d8fdc03415bde66453d5f91" } };
  assert.deepEqual(errors(on), []);
  on.features.arcadeGcPurchase = "true";
  assert.ok(errors(on).some((error) => error.includes("features.arcadeGcPurchase")));
});

const RELAY_CALIBUR = "0x000000009b1d0af20d8c6d0a44e162d11f9b8f00";
const RELAY_RUNTIME_HASH =
  "0x7fa1bd2edb51499cb83a324acd9d0f35b31774cf8894e26fc13ac0474f4f57a4";
const relayFixture = () =>
  JSON.parse(
    readFileSync(new URL("./fixtures/good/testnet-relay.json", import.meta.url)),
  );
const relayErrors = (relay, features = { relayDeposit: true }) =>
  errors({ ...relayFixture(), features, relay });

test("keccak256 gives the Ethereum hash", () => {
  assert.equal(
    keccak256(new Uint8Array()),
    "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470",
  );
  assert.equal(
    keccak256(Buffer.from("abc")),
    "0x4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45",
  );
  // One byte under, at and over the 136-byte rate, where the padding moves to a new block.
  for (const [length, hash] of [
    [135, "0x34367dc248bbd832f4e3e69dfaac2f92638bd0bbd18f2912ba4ef454919cf446"],
    [136, "0xa6c4d403279fe3e0af03729caada8374b5ca54d8065329a3ebcaeb4b60aa386e"],
    [137, "0xd869f639c7046b4929fc92a4d988a8b22c55fbadb802c0c66ebcd484f1915f39"],
  ])
    assert.equal(keccak256(new Uint8Array(length).fill(0x61)), hash, `${length}`);
});

test("the relay is off with no section while its switch is absent or false", () => {
  const body = copy();
  delete body.relay;
  delete body.features.relayDeposit;
  const absent = parseBridgeConfigDetailed(body, "testnet");
  assert.deepEqual(absent.errors, []);
  assert.equal(absent.config.features.relayDeposit, undefined);
  assert.equal("relay" in absent.config, false);
  body.features.relayDeposit = false;
  const off = parseBridgeConfigDetailed(body, "testnet");
  assert.deepEqual(off.errors, []);
  assert.equal(off.config.features.relayDeposit, false);
  assert.equal("relay" in off.config, false);
});

test("reads the relay section with its addresses and hash in lower case", () => {
  const parsed = parseBridgeConfigDetailed(relayFixture(), "testnet");
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.config.features.relayDeposit, true);
  assert.deepEqual(parsed.config.relay, {
    baseUrl: "https://relay.example/v1",
    executor: "0x1111111111111111111111111111111111111111",
    calibur: {
      address: RELAY_CALIBUR,
      runtimeHash: RELAY_RUNTIME_HASH,
      domainName: "Calibur",
      domainVersion: "1.0.0",
    },
    // 0.75 USD and 0.02 USD in micro-dollars.
    maxFee: { l1: 750_000, l2: 20_000 },
    feeRecipient: "0xfefefefefefefefefefefefefefefefefefefefe",
  });
});

test("the relay takes no fee limits, one limit, the largest limit and unknown keys", () => {
  const { relay } = relayFixture();
  delete relay.maxFee;
  delete relay.feeRecipient;
  const maxFeeOf = (maxFee) =>
    parseBridgeConfig({ ...relayFixture(), relay: { ...relay, maxFee } }, "testnet")
      .relay.maxFee;
  // The defaults: 0.50 USD on an L1 chain and 0.05 USD on every other chain.
  const defaults = { l1: 500_000, l2: 50_000 };
  const bare = parseBridgeConfig({ ...relayFixture(), relay }, "testnet").relay;
  assert.deepEqual(bare.maxFee, defaults);
  assert.equal("feeRecipient" in bare, false);
  assert.deepEqual(maxFeeOf({}), defaults);
  assert.deepEqual(maxFeeOf({ l1: "1" }), { l1: 1_000_000, l2: 50_000 });
  assert.deepEqual(maxFeeOf({ l2: "0.1" }), { l1: 500_000, l2: 100_000 });
  assert.deepEqual(maxFeeOf({ l1: "0.000001", l2: "999999.999999" }), {
    l1: 1,
    l2: 999_999_999_999,
  });
  const wide = parseBridgeConfig(
    {
      ...relayFixture(),
      relay: {
        ...relay,
        baseUrl: "https://Relay.Example",
        extra: 1,
        // The per-chain list of an older document shape: the wallet ignores it.
        chains: { sepolia: { executor: "0x2222222222222222222222222222222222222222" } },
      },
    },
    "testnet",
  ).relay;
  assert.equal(wide.baseUrl, "https://relay.example");
  assert.deepEqual(relayErrors({ ...relay, maxFee: {} }), []);
});

test("the relay section exists exactly while its switch is on", () => {
  const { relay } = relayFixture();
  assert.ok(
    relayErrors(undefined).includes(
      "relay is required while features.relayDeposit is on",
    ),
  );
  for (const features of [{}, { relayDeposit: false }])
    assert.ok(
      relayErrors(relay, features).includes(
        "relay must be omitted while features.relayDeposit is off",
      ),
    );
  assert.ok(
    relayErrors(relay, { relayDeposit: "true" }).includes(
      "features.relayDeposit must be boolean",
    ),
  );
});

test("reports the reason each bad relay fixture names", () => {
  const root = new URL("./fixtures/bad/", import.meta.url);
  const names = readdirSync(root).filter((file) => file.startsWith("relay-"));
  assert.ok(names.length > 0);
  for (const name of names) {
    const { _expect, ...body } = JSON.parse(readFileSync(new URL(name, root)));
    const found = errors(body);
    assert.ok(found.includes(_expect), `${name}: ${found}`);
  }
});

test("relay keys repeated in the source are refused before JSON loses them", async (t) => {
  const { relay, ...rest } = relayFixture();
  const prefix = JSON.stringify(rest).slice(0, -1);
  const section = JSON.stringify(relay).slice(1, -1);
  const calibur = JSON.stringify(relay.calibur).slice(1, -1);
  const cases = [
    [`"relay":{${section}},"relay":{${section}}`, "document repeats relay"],
    [
      `"relay":{${section},"executor":"0x2222222222222222222222222222222222222222"}`,
      "relay repeats executor",
    ],
    [
      `"relay":{${section.replace(calibur, `${calibur},"domainVersion":"2.0.0"`)}}`,
      "relay.calibur repeats domainVersion",
    ],
    [
      `"relay":{${section.replace('"l2":"0.02"', '"l2":"0.02","l2":"1"')}}`,
      "relay.maxFee repeats l2",
    ],
  ];
  const root = mkdtempSync(path.join(tmpdir(), "config-relay-test-"));
  try {
    for (const [text, expected] of cases)
      await t.test(expected, async () => {
        writeFileSync(path.join(root, "testnet.json"), `${prefix},${text}}`);
        const result = await validateFile("testnet.json", { root, smoke: false });
        assert.ok(result.errors.includes(expected), JSON.stringify(result.errors));
      });
    writeFileSync(path.join(root, "testnet.json"), `${prefix},"relay":{${section}}}`);
    assert.deepEqual(
      (await validateFile("testnet.json", { root, smoke: false })).errors,
      [],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("reads the deposit section, and gives none when the document has none", () => {
  const body = relayFixture();
  assert.equal("deposit" in parseBridgeConfig(body, "testnet"), false);
  for (const defaultMode of DEPOSIT_MODES)
    for (const userSelectable of [true, false]) {
      const parsed = parseBridgeConfigDetailed(
        // An unknown key is ignored, as the wallet ignores it.
        { ...body, deposit: { defaultMode, userSelectable, later: 1 } },
        "testnet",
      );
      assert.deepEqual(parsed.errors, []);
      assert.deepEqual(parsed.config.deposit, { defaultMode, userSelectable });
    }
});

test("the deposit section does not need the relay", () => {
  const body = relayFixture();
  delete body.relay;
  delete body.features.relayDeposit;
  body.deposit = { defaultMode: "deposit-address", userSelectable: false };
  assert.deepEqual(errors(body), []);
});

test("reports the reason each bad deposit fixture names", () => {
  const root = new URL("./fixtures/bad/", import.meta.url);
  const names = readdirSync(root).filter((file) => file.startsWith("deposit-"));
  assert.equal(names.length, 6);
  for (const name of names) {
    const { _expect, ...body } = JSON.parse(readFileSync(new URL(name, root)));
    const found = errors(body);
    assert.ok(found.includes(_expect), `${name}: ${found}`);
  }
});

test("deposit keys repeated in the source are refused before JSON loses them", async (t) => {
  const prefix = JSON.stringify(relayFixture()).slice(0, -1);
  const section = '"defaultMode":"connect-wallet","userSelectable":true';
  const cases = [
    [`"deposit":{${section}},"deposit":{${section}}`, "document repeats deposit"],
    [
      `"deposit":{${section},"defaultMode":"deposit-address"}`,
      "deposit repeats defaultMode",
    ],
    [
      `"deposit":{${section},"userSelectable":false}`,
      "deposit repeats userSelectable",
    ],
  ];
  const root = mkdtempSync(path.join(tmpdir(), "config-deposit-test-"));
  try {
    for (const [text, expected] of cases)
      await t.test(expected, async () => {
        writeFileSync(path.join(root, "testnet.json"), `${prefix},${text}}`);
        const result = await validateFile("testnet.json", { root, smoke: false });
        assert.ok(result.errors.includes(expected), JSON.stringify(result.errors));
      });
    writeFileSync(path.join(root, "testnet.json"), `${prefix},"deposit":{${section}}}`);
    assert.deepEqual(
      (await validateFile("testnet.json", { root, smoke: false })).errors,
      [],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("plans the Calibur code hash check on every supported chain while the relay is on", () => {
  const config = parseBridgeConfig(relayFixture(), "testnet");
  assert.deepEqual(
    plannedChecks(config).map(({ key }) => key),
    [
      "chain:11155111",
      `calibur:11155111:${RELAY_CALIBUR}`,
      "chain:84532",
      `calibur:84532:${RELAY_CALIBUR}`,
    ],
  );
  const off = relayFixture();
  delete off.relay;
  off.features.relayDeposit = false;
  assert.deepEqual(plannedChecks(parseBridgeConfig(off, "testnet")), []);
});

/** A fake chain world in which the Calibur address has the code `code` on every chain. */
function caliburWorld(code) {
  return async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    switch (method) {
      case "eth_chainId":
        return Response.json({
          result: url.includes("sepolia.base.org") ? "0x14a34" : "0xaa36a7",
        });
      case "eth_getCode":
        assert.equal(params[0], RELAY_CALIBUR);
        return Response.json({ result: code });
      default:
        throw new Error(`unexpected ${method}`);
    }
  };
}

test("passes Calibur code with the pinned hash, and fails no code or other code", async () => {
  const config = parseBridgeConfig(relayFixture(), "testnet");
  const code = "0x6080604052";
  config.relay.calibur.runtimeHash = keccak256(Buffer.from(code.slice(2), "hex"));
  const passed = await smokeTest(config, caliburWorld(code));
  assert.deepEqual(passed.map((result) => result.ok), [true, true, true, true]);
  for (const other of ["0x", "0x6080604053"]) {
    const failed = await smokeTest(config, caliburWorld(other));
    assert.deepEqual(failed.map((result) => result.ok), [true, false, true, false]);
  }
});

test("the encrypted backup section exists exactly while its switch is on", async (t) => {
  const BACKUP = "https://backup.miden.example";
  const withBackup = (backup) => {
    const body = copy();
    body.features.encryptedBackup = true;
    if (backup !== undefined) body.backup = backup;
    return body;
  };

  await t.test("the published mainnet document names the live service; testnet and devnet stay off", () => {
    const mainnet = JSON.parse(
      readFileSync(new URL("../mainnet.json", import.meta.url)),
    );
    assert.equal(mainnet.features.encryptedBackup, true);
    assert.deepEqual(mainnet.backup, {
      baseUrl: "https://miden-wallet-api.utkarsh-s.workers.dev",
    });
    for (const network of ["testnet", "devnet"]) {
      const body = JSON.parse(
        readFileSync(new URL(`../${network}.json`, import.meta.url)),
      );
      assert.equal(body.features.encryptedBackup, false, network);
      assert.equal(body.backup, undefined, network);
    }
  });

  await t.test("on with a valid section passes", () => {
    const parsed = parseBridgeConfigDetailed(withBackup({ baseUrl: BACKUP }), "testnet");
    assert.deepEqual(parsed.errors, []);
    assert.equal(parsed.config.features.encryptedBackup, true);
    assert.deepEqual(parsed.config.backup, { baseUrl: BACKUP });
    const withPath = parseBridgeConfigDetailed(
      withBackup({ baseUrl: `${BACKUP}/v1` }),
      "testnet",
    );
    assert.deepEqual(withPath.errors, []);
    assert.deepEqual(withPath.config.backup, { baseUrl: `${BACKUP}/v1` });
  });

  await t.test("on with the section missing fails", () => {
    assert.ok(
      errors(withBackup()).some((error) =>
        error.includes("backup.baseUrl is required while features.encryptedBackup is on"),
      ),
    );
    assert.ok(
      errors(withBackup({})).some((error) => error.includes("backup.baseUrl is required")),
    );
    assert.ok(errors(withBackup("x")).some((error) => error.includes("backup must be an object")));
  });

  await t.test("off with the section present fails", () => {
    const off = copy();
    off.backup = { baseUrl: BACKUP };
    assert.ok(errors(off).some((error) => error.includes("backup must be omitted")));
    const absent = copy();
    delete absent.features.encryptedBackup;
    absent.backup = { baseUrl: BACKUP };
    assert.ok(errors(absent).some((error) => error.includes("backup must be omitted")));
  });

  await t.test("an absent switch means off", () => {
    const body = copy();
    delete body.features.encryptedBackup;
    const parsed = parseBridgeConfigDetailed(body, "testnet");
    assert.deepEqual(parsed.errors, []);
    assert.equal(parsed.config.features.encryptedBackup, false);
    assert.equal(parsed.config.backup, undefined);
  });

  await t.test("the switch accepts only a boolean", () => {
    const body = withBackup({ baseUrl: BACKUP });
    body.features.encryptedBackup = "true";
    assert.ok(
      errors(body).some((error) => error.includes("features.encryptedBackup must be boolean")),
    );
  });

  await t.test("a bad base URL fails", () => {
    for (const [baseUrl, reason] of [
      ["http://backup.miden.example", "must use https:"],
      ["http://127.0.0.1:8787", "must use https:"],
      [`${BACKUP}/`, "must not end with a slash"],
      [`${BACKUP}/v1/`, "must not end with a slash"],
      [`${BACKUP}?token=1`, "a query or a fragment"],
      [`${BACKUP}?`, "a query or a fragment"],
      [`${BACKUP}#entries`, "a query or a fragment"],
      ["https://user:secret@backup.miden.example", "credentials"],
      ["backup.miden.example", "is not a URL"],
      [42, "must be a URL string"],
    ]) {
      assert.ok(
        errors(withBackup({ baseUrl })).some(
          (error) => error.startsWith("backup.baseUrl") && error.includes(reason),
        ),
        String(baseUrl),
      );
    }
  });
});

test("nearIntents defaults off and accepts only explicit booleans", () => {
  const body = copy();
  delete body.features.nearIntents;
  assert.equal(
    parseBridgeConfigDetailed(body, "testnet").config.features.nearIntents,
    false,
  );
  for (const value of [false, true]) {
    body.features.nearIntents = value;
    const result = parseBridgeConfigDetailed(body, "testnet");
    assert.deepEqual(result.errors, []);
    assert.equal(result.config.features.nearIntents, value);
  }
  body.features.nearIntents = "true";
  assert.ok(
    errors(body).some((error) =>
      error.includes("features.nearIntents must be boolean"),
    ),
  );
});

// The pairs the wallet's Receive tab offers, with the asset ids of the 1Click token list.
const nearIntentsSection = () => ({
  serviceUrl: "https://one-click.example",
  midenAssets: {
    wbtc: {
      assetId: "1cs_v1:miden:ft:0x3084d3c389ececd15fda9770d18c8a",
      faucetId: "0x3084d3c389ececd15fda9770d18c8a",
      decimals: 8,
    },
    eth: {
      assetId: "1cs_v1:miden:ft:0x419f8f4bff72959132aa7cea15a4c1",
      faucetId: "0x419f8f4bff72959132aa7cea15a4c1",
      decimals: 8,
    },
    usdt: {
      assetId: "1cs_v1:miden:ft:0x5cb79d29507d3ad17bb6dc60279e89",
      faucetId: "0x5cb79d29507d3ad17bb6dc60279e89",
      decimals: 6,
    },
    usdcx: {
      assetId: "1cs_v1:miden:ft:0xe69e6ca6e39df1b10c1e5399399feb",
      faucetId: "0xe69e6ca6e39df1b10c1e5399399feb",
      decimals: 6,
    },
    sol: {
      assetId: "1cs_v1:miden:ft:0xf4f3dd3678997811522164320be4be",
      faucetId: "0xf4f3dd3678997811522164320be4be",
      decimals: 8,
    },
  },
  chains: {
    eth: {
      name: "Ethereum",
      addressKind: "evm",
      tokens: {
        wBTC: {
          assetId: "1cs_v1:eth:erc20:0x2260fac5e5542a773aa44fbcfedf7c193bc2c599",
          decimals: 8,
          contractAddress: "0x2260fac5e5542a773aa44fbcfedf7c193bc2c599",
          miden: ["wbtc"],
        },
        ETH: { assetId: "1cs_v1:eth:native:coin", decimals: 18, miden: ["eth"] },
        USDT: {
          assetId: "1cs_v1:eth:erc20:0xdac17f958d2ee523a2206206994597c13d831ec7",
          decimals: 6,
          contractAddress: "0xdac17f958d2ee523a2206206994597c13d831ec7",
          miden: ["usdt"],
        },
        USDC: {
          assetId: "1cs_v1:eth:erc20:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
          decimals: 6,
          contractAddress: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
          miden: ["usdcx"],
        },
      },
    },
    sol: {
      name: "Solana",
      addressKind: "solana",
      tokens: {
        SOL: { assetId: "1cs_v1:sol:native:coin", decimals: 9, miden: ["sol"] },
        USDT: {
          assetId: "1cs_v1:sol:spl:Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
          decimals: 6,
          contractAddress: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
          miden: ["usdt"],
        },
        USDC: {
          assetId: "1cs_v1:sol:spl:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
          decimals: 6,
          contractAddress: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
          miden: ["usdcx"],
        },
      },
    },
    btc: {
      name: "Bitcoin",
      addressKind: "bitcoin",
      tokens: {
        BTC: { assetId: "1cs_v1:btc:native:coin", decimals: 8, miden: ["wbtc"] },
      },
    },
    near: {
      name: "NEAR",
      addressKind: "near",
      tokens: {
        BTC: {
          assetId: "1cs_v1:near:nep141:nbtc.bridge.near",
          decimals: 8,
          contractAddress: "nbtc.bridge.near",
          miden: ["wbtc"],
        },
        USDT: {
          assetId: "1cs_v1:near:nep141:usdt.tether-token.near",
          decimals: 6,
          contractAddress: "usdt.tether-token.near",
          miden: ["usdt"],
        },
        USDC: {
          assetId:
            "1cs_v1:near:nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1",
          decimals: 6,
          contractAddress:
            "17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1",
          miden: ["usdcx"],
        },
        ETH: {
          assetId: "1cs_v1:near:nep141:eth.bridge.near",
          decimals: 18,
          contractAddress: "eth.bridge.near",
          miden: ["eth"],
        },
      },
    },
  },
});
const withNearIntents = (change = () => {}) => {
  const body = copy();
  body.nearIntents = nearIntentsSection();
  change(body.nearIntents);
  return body;
};

test("the nearIntents section parses its keyed maps into ordered lists", () => {
  const result = parseBridgeConfigDetailed(withNearIntents(), "testnet");
  assert.deepEqual(result.errors, []);
  const section = result.config.nearIntents;
  assert.equal(section.serviceUrl, "https://one-click.example");
  assert.deepEqual(
    section.midenAssets.map((asset) => asset.id),
    ["wbtc", "eth", "usdt", "usdcx", "sol"],
  );
  assert.deepEqual(
    section.chains.map((chain) => [
      chain.id,
      chain.addressKind,
      chain.tokens.map((token) => token.symbol),
    ]),
    [
      ["eth", "evm", ["wBTC", "ETH", "USDT", "USDC"]],
      ["sol", "solana", ["SOL", "USDT", "USDC"]],
      ["btc", "bitcoin", ["BTC"]],
      ["near", "near", ["BTC", "USDT", "USDC", "ETH"]],
    ],
  );
  assert.deepEqual(section.chains[0].tokens[3], {
    symbol: "USDC",
    assetId: "1cs_v1:eth:erc20:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
    decimals: 6,
    contractAddress: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
    miden: ["usdcx"],
  });
  assert.equal(section.appFees, undefined);
  // A document that still names appFees is accepted and the list is not read: NEAR sets the fees up on the key.
  const withFees = parseBridgeConfigDetailed(
    withNearIntents((s) => {
      s.appFees = [{ recipient: "wallet.near", fee: 25 }];
    }),
    "testnet",
  );
  assert.deepEqual(withFees.errors, []);
  assert.equal(withFees.config.nearIntents.appFees, undefined);
});

test("the nearIntents section can be staged while the switch is off, and mainnet requires it while on", () => {
  const staged = withNearIntents();
  staged.features.nearIntents = false;
  assert.deepEqual(errors(staged), []);
  const required = "nearIntents is required while features.nearIntents is on";
  const on = copy();
  on.features.nearIntents = true;
  assert.ok(!errors(on).includes(required));
  assert.ok(parseBridgeConfigDetailed(on, "mainnet").errors.includes(required));
  on.nearIntents = nearIntentsSection();
  assert.ok(!parseBridgeConfigDetailed(on, "mainnet").errors.includes(required));
});

test("a bad nearIntents section rejects the document", async (t) => {
  const first = (map) => Object.values(map)[0];
  const cases = {
    "a list in place of the section": (s, body) => {
      body.nearIntents = [];
    },
    "no service URL": (s) => {
      delete s.serviceUrl;
    },
    "an http service URL": (s) => {
      s.serviceUrl = "http://one-click.example";
    },
    "a service URL with a query": (s) => {
      s.serviceUrl = "https://one-click.example?key=1";
    },
    "the old list shape of midenAssets": (s) => {
      s.midenAssets = Object.values(s.midenAssets);
    },
    "no Miden asset": (s) => {
      s.midenAssets = {};
    },
    "a Miden asset id in upper case": (s) => {
      s.midenAssets.USDCX = s.midenAssets.usdcx;
    },
    "a Miden asset with no asset id": (s) => {
      delete first(s.midenAssets).assetId;
    },
    "a Miden asset with a short faucet id": (s) => {
      first(s.midenAssets).faucetId = "0x3084";
    },
    "a Miden asset with fractional decimals": (s) => {
      first(s.midenAssets).decimals = 6.5;
    },
    "a Miden asset with 39 decimals": (s) => {
      first(s.midenAssets).decimals = 39;
    },
    "two Miden assets with one asset id": (s) => {
      s.midenAssets.eth.assetId = s.midenAssets.wbtc.assetId;
    },
    "two Miden assets with one faucet": (s) => {
      s.midenAssets.eth.faucetId = s.midenAssets.wbtc.faucetId.toUpperCase().replace("0X", "0x");
    },
    "no chain": (s) => {
      s.chains = {};
    },
    "a chain named miden": (s) => {
      s.chains.miden = s.chains.eth;
      delete s.chains.eth;
    },
    "a chain id in upper case": (s) => {
      s.chains.ETH = s.chains.eth;
      delete s.chains.eth;
    },
    "a chain with no name": (s) => {
      delete s.chains.eth.name;
    },
    "a chain name with a control character": (s) => {
      s.chains.eth.name = "Ether\u0000eum";
    },
    "an unknown address kind": (s) => {
      s.chains.eth.addressKind = "cosmos";
    },
    "a chain with no token": (s) => {
      s.chains.btc.tokens = {};
    },
    "a token symbol that is a whole number": (s) => {
      s.chains.btc.tokens = { 123: s.chains.btc.tokens.BTC };
    },
    "a token with no asset id": (s) => {
      delete s.chains.btc.tokens.BTC.assetId;
    },
    "a token with negative decimals": (s) => {
      s.chains.btc.tokens.BTC.decimals = -1;
    },
    "a token with an empty contract address": (s) => {
      s.chains.eth.tokens.USDC.contractAddress = "";
    },
    "a token that names no Miden asset": (s) => {
      s.chains.btc.tokens.BTC.miden = [];
    },
    "a token that names an unknown Miden asset": (s) => {
      s.chains.btc.tokens.BTC.miden = ["btc"];
    },
    "a token that names one Miden asset twice": (s) => {
      s.chains.btc.tokens.BTC.miden = ["wbtc", "wbtc"];
    },
    "a token with a Miden asset that is not a list": (s) => {
      s.chains.btc.tokens.BTC.miden = "wbtc";
    },
    "one asset id on two chains": (s) => {
      s.chains.near.tokens.BTC.assetId = s.chains.btc.tokens.BTC.assetId;
    },
    "a token with the asset id of a Miden asset": (s) => {
      s.chains.btc.tokens.BTC.assetId = s.midenAssets.wbtc.assetId;
    },
  };
  for (const [name, change] of Object.entries(cases)) {
    await t.test(name, () => {
      const body = withNearIntents();
      change(body.nearIntents, body);
      const found = errors(body);
      assert.ok(
        found.length > 0 && found.every((error) => error.includes("nearIntents")),
        `${name}: ${JSON.stringify(found)}`,
      );
      assert.equal(parseBridgeConfigDetailed(body, "testnet").config, null);
    });
  }
});

test("repeated nearIntents keys are detected before JSON loses them", () => {
  const text =
    '{"nearIntents":{"midenAssets":{"usdcx":{},"usdcx":{}},"chains":{"eth":{"tokens":{"USDC":{},"USDC":{}}},"eth":{}}}}';
  assert.deepEqual(duplicateKeys(text, ["nearIntents", "midenAssets"]), [
    "usdcx",
  ]);
  assert.deepEqual(duplicateKeys(text, ["nearIntents", "chains"]), ["eth"]);
  assert.deepEqual(
    duplicateKeys(text, ["nearIntents", "chains", "eth", "tokens"]),
    ["USDC"],
  );
});

const FIXTURES = new URL("./fixtures/", import.meta.url);
const readFixture = (kind, name) =>
  JSON.parse(readFileSync(new URL(`${kind}/${name}`, FIXTURES)));
const OZ = "https://guardian-testnet.openzeppelin.com";
const KODA = "https://guardian-testnet.kodax.com";
const commitmentOf = (digit) => `0x${digit.repeat(64)}`;

/** A fake world in which each Guardian answers `GET /pubkey` with what `answers` holds for its origin. */
function guardianWorld(answers) {
  return async (url) => {
    const { origin, pathname, search } = new URL(String(url));
    assert.equal(pathname + search, "/pubkey?scheme=ecdsa");
    const answer = answers[origin];
    if (answer === undefined) throw new Error("unreachable");
    return typeof answer === "number"
      ? new Response("down", { status: answer })
      : Response.json(answer);
  };
}

const guardianFixture = () =>
  parseBridgeConfig(readFixture("good", "testnet-guardians.json"), "testnet");
const healthyGuardians = {
  [OZ]: { commitment: commitmentOf("a") },
  [KODA]: { commitment: commitmentOf("b") },
};
const withGuardians = (guardians) => ({
  network: "testnet",
  version: 1,
  guardians,
});
const guardianEntry = (index) => ({
  id: `operator-${index}`,
  name: "Operator",
  operatedBy: "Operator",
  location: "EU",
  endpoint: `https://guardian-${index}.example.com`,
});

test("reads no Guardian list from a document that has none, so the wallet keeps its own", () => {
  const config = parseBridgeConfig(
    readFixture("good", "testnet-minimal.json"),
    "testnet",
  );
  assert.equal("guardians" in config, false);
});

test("reads the Guardian list in document order with endpoints in the wallet form", () => {
  const body = readFixture("good", "testnet-guardians.json");
  body.guardians[0].endpoint = `${OZ}/`;
  body.guardians[1].endpoint = "https://GUARDIAN-testnet.kodax.com:443//";
  assert.deepEqual(parseBridgeConfig(body, "testnet").guardians, [
    {
      id: "open-zeppelin",
      name: "OpenZeppelin",
      operatedBy: "OpenZeppelin",
      location: "US-EAST",
      endpoint: OZ,
    },
    {
      id: "kodax",
      name: "Koda",
      operatedBy: "Korea Digital Asset (Koda)",
      location: "Asia (SK)",
      endpoint: KODA,
    },
  ]);
});

test("refuses a Guardian list above the limit, a long id, a long label and a control character", () => {
  const parse = (guardians) =>
    parseBridgeConfig(withGuardians(guardians), "testnet");
  const many = (length) =>
    Array.from({ length }, (_, index) => guardianEntry(index));
  assert.notEqual(parse(many(16)), null);
  assert.equal(parse(many(17)), null);
  assert.equal(parse([{ ...guardianEntry(0), id: "a".repeat(33) }]), null);
  assert.equal(parse([{ ...guardianEntry(0), id: "a--b" }]), null);
  assert.equal(parse([{ ...guardianEntry(0), id: "no-guardian" }]), null);
  assert.equal(parse([{ ...guardianEntry(0), name: "n".repeat(49) }]), null);
  assert.equal(
    parse([{ ...guardianEntry(0), operatedBy: "Line\nbreak" }]),
    null,
  );
  assert.equal(parse([{ ...guardianEntry(0), location: 7 }]), null);
  assert.equal(parse(["https://guardian.example.com"]), null);
});

test("reads a Guardian's English about and kind as written, and leaves them out when absent", () => {
  const described = {
    ...guardianEntry(0),
    about: "A smart contract security company.",
    kind: "Smart contract security",
  };
  assert.deepEqual(
    parseBridgeConfig(withGuardians([described, guardianEntry(1)]), "testnet")
      .guardians,
    [described, guardianEntry(1)],
  );
});

test("refuses a Guardian about or kind that is not one line of English text within its limit", () => {
  const parse = (fields) =>
    parseBridgeConfig(
      withGuardians([{ ...guardianEntry(0), ...fields }]),
      "testnet",
    );
  assert.notEqual(parse({ about: "a".repeat(160), kind: "k".repeat(64) }), null);
  assert.equal(parse({ about: "a".repeat(161) }), null);
  assert.equal(parse({ kind: "k".repeat(65) }), null);
  assert.equal(parse({ about: "" }), null);
  assert.equal(parse({ about: { en: "A security company." } }), null);
  assert.equal(parse({ about: "Line\nbreak" }), null);
  assert.equal(parse({ kind: " Padded" }), null);
  assert.equal(parse({ kind: 7 }), null);
});

test("accepts a local http Guardian endpoint only when the caller allows it", () => {
  const body = readFixture("good", "testnet-guardians.json");
  body.guardians[0].endpoint = "http://localhost:3000";
  assert.equal(parseBridgeConfig(body, "testnet"), null);
  const config = parseBridgeConfig(body, "testnet", { allowLocalHttp: true });
  assert.equal(config.guardians[0].endpoint, "http://localhost:3000");
});

test("plans one Guardian check per operator with every switch off", () => {
  assert.deepEqual(
    plannedChecks(guardianFixture()).map(({ key, url, advisory }) => ({
      key,
      url,
      advisory,
    })),
    [
      {
        key: `guardian:${OZ}`,
        url: `${OZ}/pubkey?scheme=ecdsa`,
        advisory: false,
      },
      {
        key: `guardian:${KODA}`,
        url: `${KODA}/pubkey?scheme=ecdsa`,
        advisory: false,
      },
    ],
  );
});

test("makes the check of an operator the base already lists advisory", () => {
  const checks = plannedChecks(guardianFixture(), { publishedGuardians: [OZ] });
  assert.deepEqual(
    checks.map((check) => check.advisory),
    [true, false],
  );
});

test("passes Guardian operators that each serve their own key commitment", async () => {
  const results = await smokeTest(
    guardianFixture(),
    guardianWorld(healthyGuardians),
  );
  assert.deepEqual(
    results.map((result) => result.ok),
    [true, true],
  );
});

test("fails a Guardian operator that is down, answers no commitment or answers a malformed one", async () => {
  for (const answer of [
    503,
    undefined,
    {},
    { commitment: "0x1234" },
    { commitment: 1234 },
    [],
  ]) {
    const results = await smokeTest(
      guardianFixture(),
      guardianWorld({ ...healthyGuardians, [KODA]: answer }),
    );
    assert.deepEqual(
      results.map((result) => result.ok),
      [true, false],
      JSON.stringify(answer),
    );
  }
});

test("fails the second of two Guardian operators that serve one key commitment, whatever the base lists", async () => {
  const world = guardianWorld({
    ...healthyGuardians,
    [KODA]: { commitment: commitmentOf("A") },
  });
  const results = await smokeTest(guardianFixture(), world, {
    publishedGuardians: [OZ, KODA],
  });
  assert.equal(results[1].ok, false);
  assert.equal(results[1].advisory, false);
  assert.match(
    results[1].detail,
    /serves the key commitment Guardian open-zeppelin serves/,
  );
});

test("reads the Guardian endpoints the base document lists, and none from a base without a usable list", () => {
  const base = JSON.stringify(readFixture("good", "testnet-guardians.json"));
  assert.deepEqual(publishedGuardianEndpoints(base, "testnet"), [OZ, KODA]);
  assert.deepEqual(publishedGuardianEndpoints(null, "testnet"), []);
  assert.deepEqual(publishedGuardianEndpoints("not json", "testnet"), []);
  assert.deepEqual(
    publishedGuardianEndpoints(
      JSON.stringify({ network: "testnet", version: 1 }),
      "testnet",
    ),
    [],
  );
  assert.deepEqual(publishedGuardianEndpoints(base, "devnet"), []);
});

/** The Guardian fixture as the document of `network`. */
const guardianDocument = (network) => ({
  ...readFixture("good", "testnet-guardians.json"),
  network,
});
const KODA_DOWN = `Guardian kodax: ${KODA}/pubkey?scheme=ecdsa answered HTTP 503`;
const kodaDown = () =>
  guardianWorld({ [OZ]: healthyGuardians[OZ], [KODA]: 503 });

test("on mainnet, refuses a document whose new Guardian operator is down and warns about a listed one", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "wallet-config-validate-"));
  try {
    writeFileSync(
      path.join(root, "mainnet.json"),
      JSON.stringify(guardianDocument("mainnet")),
    );
    const added = await validateFile("mainnet.json", {
      root,
      smoke: true,
      fetchImpl: kodaDown(),
    });
    assert.deepEqual(added.errors, [KODA_DOWN]);
    assert.deepEqual(added.warnings, []);

    // The same document as the base branch's: every operator is already published.
    for (const args of [
      ["init", "-q"],
      ["add", "."],
      ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base"],
    ]) {
      execFileSync("git", args, { cwd: root });
    }
    const listed = await validateFile("mainnet.json", {
      root,
      smoke: true,
      fetchImpl: kodaDown(),
      baseRef: "HEAD",
    });
    assert.deepEqual(listed.errors, []);
    assert.deepEqual(listed.warnings, [KODA_DOWN]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("on testnet, only warns when a new Guardian operator is down", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "wallet-config-validate-"));
  try {
    writeFileSync(
      path.join(root, "testnet.json"),
      JSON.stringify(guardianDocument("testnet")),
    );
    const result = await validateFile("testnet.json", {
      root,
      smoke: true,
      fetchImpl: kodaDown(),
    });
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.warnings, [KODA_DOWN]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const mainnet = JSON.parse(
  readFileSync(new URL("../mainnet.json", import.meta.url)),
);
// Exercise deposit defaults independently of the published pause switches.
const mainnetCopy = () => {
  const body = structuredClone(mainnet);
  for (const vault of body.earn.vaults) delete vault.depositsEnabled;
  return body;
};
const mainnetErrors = (body) =>
  parseBridgeConfigDetailed(body, "mainnet").errors;
const BASE_USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const ARBITRUM_USDC = "0xaf88d065e77c8cc2239327c5edb3a432268e5831";
const ETHEREUM_USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
const POSITIONS = "https://positions-mainnet.epochprotocol.xyz";
test("mainnet enables both Aave V3 USDC vaults for Earn deposits and keeps Fast transfers enabled", () => {
  const config = parseBridgeConfig(mainnet, "mainnet");
  assert.equal(config.features.earn, true);
  assert.equal(config.features.fastBridge, true);
  assert.deepEqual(config.earn.vaults.map(({ id, depositsEnabled }) => ({ id, depositsEnabled })), [
    { id: "aave-v3-base-usdc", depositsEnabled: true },
    { id: "aave-v3-ethereum-usdc", depositsEnabled: true },
  ]);
  assert.equal(config["bridge-providers"].epoch.positionsUrl, POSITIONS);
  assert.equal(config["bridge-providers"].epoch.allocatorUrl, "https://mainnet-api.epochprotocol.xyz");
  for (const chain of ["ethereum", "base", "arbitrum", "polygon"]) {
    const route = config.supportedEvmChains[chain].bridges.epoch;
    assert.equal(route.depositEnabled, true);
    assert.equal(route.withdrawalEnabled, true);
    assert.equal(mainnet.supportedEvmChains[chain].bridges.epoch.tokens.USDC.midenSymbol, "USDCX");
  }
  // Epoch quotes the native coin, not its wrapped token: ETH on Base and Arbitrum, POL on Polygon.
  for (const [chain, symbol] of [
    ["ethereum", "ETH"],
    ["base", "ETH"],
    ["arbitrum", "ETH"],
    ["polygon", "POL"],
    ["robinhood", "ETH"],
  ])
    assert.equal(mainnet.supportedEvmChains[chain].bridges.epoch.tokens[symbol].contractAddress, EPOCH_NATIVE_TOKEN);
  // Robinhood takes deposits and withdrawals of the tokens Epoch quotes there.
  const robinhood = config.supportedEvmChains.robinhood.bridges.epoch;
  assert.equal(robinhood.depositEnabled, true);
  assert.equal(robinhood.withdrawalEnabled, true);
});
/** The mainnet document with one vault changed by `change`. */
const withVault = (change) => {
  const body = mainnetCopy();
  change(body.earn.vaults[0]);
  return body;
};
const hasError = (body, fragment) =>
  mainnetErrors(body).some((error) => error.includes(fragment));

test("reads the Earn vaults in document order with deposits on by default", () => {
  const config = parseBridgeConfig(mainnetCopy(), "mainnet");
  assert.deepEqual(
    config.earn.vaults.map((vault) => vault.id),
    ["aave-v3-base-usdc", "aave-v3-ethereum-usdc"],
  );
  assert.deepEqual(config.earn.vaults[0], {
    id: "aave-v3-base-usdc",
    marketUid: `AAVE_V3:8453:${BASE_USDC}`,
    name: "Aave V3 USDC",
    protocol: "1delta",
    depositsEnabled: true,
    logo: "icons/aave.svg",
  });
  assert.deepEqual(
    parseBridgeConfig(copy(), "testnet").earn.vaults.map(
      (vault) => vault.marketUid,
    ),
    [`DUMMY_LENDING:11155111:${source.supportedEvmChains.sepolia.bridges.epoch.tokens.USDC.contractAddress.toLowerCase()}`],
  );
});

test("reads a vault's optional about, risk and depositsEnabled as written", () => {
  const body = withVault((vault) => {
    vault.about = "a".repeat(200);
    vault.risk = "medium";
    vault.depositsEnabled = false;
  });
  const [vault] = parseBridgeConfig(body, "mainnet").earn.vaults;
  assert.equal(vault.about, "a".repeat(200));
  assert.equal(vault.risk, "medium");
  assert.equal(vault.depositsEnabled, false);
});

test("Earn on needs a non-empty vault list", () => {
  const missing = mainnetCopy();
  delete missing.earn;
  assert.ok(hasError(missing, "earn.vaults is required while features.earn is on"));
  const empty = mainnetCopy();
  empty.earn.vaults = [];
  assert.ok(hasError(empty, "earn.vaults must name at least one vault"));
  const noList = mainnetCopy();
  noList.earn = {};
  assert.ok(hasError(noList, "earn.vaults must be an array"));
  const notObject = mainnetCopy();
  notObject.earn = [];
  assert.ok(hasError(notObject, "earn must be an object"));
});

test("Earn off refuses an Earn section, and needs none", () => {
  for (const earn of [false, undefined]) {
    const stale = mainnetCopy();
    if (earn === undefined) delete stale.features.earn;
    else stale.features.earn = earn;
    assert.ok(hasError(stale, "earn must be omitted while features.earn is off"));
    const empty = mainnetCopy();
    empty.features.earn = earn;
    empty.earn.vaults = [];
    assert.ok(hasError(empty, "earn must be omitted while features.earn is off"));
    delete stale.earn;
    assert.deepEqual(mainnetErrors(stale), []);
  }
});

test("refuses a vault id that is not a lower-case slug, and a repeated id", () => {
  for (const id of ["Aave", "1aave", "-aave", "aave_v3", "", 7, undefined])
    assert.ok(
      hasError(withVault((vault) => { vault.id = id; }), "earn.vaults[0].id"),
      JSON.stringify(id),
    );
  assert.deepEqual(
    mainnetErrors(withVault((vault) => { vault.id = "a"; })),
    [],
  );
  const repeated = mainnetCopy();
  repeated.earn.vaults[1].id = repeated.earn.vaults[0].id;
  assert.ok(hasError(repeated, "earn.vaults names id aave-v3-base-usdc twice"));
});

test("refuses a market uid that is not LENDER_KEY:chainId:underlying", () => {
  for (const marketUid of [
    `aave_v3:42161:${ARBITRUM_USDC}`,
    `AAVE-V3:42161:${ARBITRUM_USDC}`,
    `:42161:${ARBITRUM_USDC}`,
    `AAVE_V3:0:${ARBITRUM_USDC}`,
    `AAVE_V3:042161:${ARBITRUM_USDC}`,
    `AAVE_V3:-1:${ARBITRUM_USDC}`,
    "AAVE_V3:42161:0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
    "AAVE_V3:42161:0xaf88",
    `AAVE_V3:${ARBITRUM_USDC}`,
    `AAVE_V3:42161:${ARBITRUM_USDC}:extra`,
    42161,
    undefined,
  ])
    assert.ok(
      hasError(
        withVault((vault) => { vault.marketUid = marketUid; }),
        "earn.vaults[0].marketUid must be LENDER_KEY:chainId:underlying",
      ),
      JSON.stringify(marketUid),
    );
});

test("refuses a market on a chain without an Epoch route", () => {
  // Arc is listed, but only with a USDCx route.
  assert.ok(
    hasError(
      withVault((vault) => {
        vault.marketUid = "AAVE_V3:5042:0x3600000000000000000000000000000000000000";
      }),
      "names chain 5042, which has no Epoch route",
    ),
  );
  // Optimism is not listed at all.
  assert.ok(
    hasError(
      withVault((vault) => {
        vault.marketUid = `AAVE_V3:10:${ARBITRUM_USDC}`;
      }),
      "names chain 10, which has no Epoch route",
    ),
  );
  const unrouted = mainnetCopy();
  delete unrouted.supportedEvmChains.base.bridges.epoch;
  assert.ok(hasError(unrouted, "names chain 8453, which has no Epoch route"));
});

test("refuses a market that lends anything but the chain's Epoch USDC", () => {
  assert.ok(
    hasError(
      withVault((vault) => {
        vault.marketUid = `AAVE_V3:42161:${BASE_USDC}`;
      }),
      `lends ${BASE_USDC}, not the Epoch USDC of chain 42161`,
    ),
  );
  const moved = mainnetCopy();
  moved.supportedEvmChains.ethereum.bridges.epoch.tokens.USDC.contractAddress =
    "0xdAC17F958D2ee523a2206206994597C13D831ec7";
  assert.ok(hasError(moved, "not the Epoch USDC of chain 1"));
});

test("refuses a market listed twice", () => {
  const repeated = mainnetCopy();
  repeated.earn.vaults[1].marketUid = repeated.earn.vaults[0].marketUid;
  assert.ok(
    hasError(repeated, `earn.vaults names market AAVE_V3:8453:${BASE_USDC} twice`),
  );
});

test("refuses a vault name that is empty, longer than 64 characters or not a string", () => {
  assert.deepEqual(
    mainnetErrors(withVault((vault) => { vault.name = "n".repeat(64); })),
    [],
  );
  for (const name of ["", "n".repeat(65), { en: "Aave" }, 7, undefined])
    assert.ok(
      hasError(withVault((vault) => { vault.name = name; }), "earn.vaults[0].name"),
      JSON.stringify(name),
    );
});

test("refuses a protocol Epoch does not hash", () => {
  for (const protocol of ["dummy-lending", "1delta"])
    assert.deepEqual(
      mainnetErrors(withVault((vault) => { vault.protocol = protocol; })),
      [],
    );
  for (const protocol of ["1Delta", "aave", "", 1, undefined])
    assert.ok(
      hasError(
        withVault((vault) => { vault.protocol = protocol; }),
        "earn.vaults[0].protocol must be one of 1delta, dummy-lending",
      ),
      JSON.stringify(protocol),
    );
});

test("refuses an about longer than 200 characters or not a string", () => {
  for (const about of ["a".repeat(201), 7, { en: "About" }])
    assert.ok(
      hasError(withVault((vault) => { vault.about = about; }), "earn.vaults[0].about"),
      JSON.stringify(about),
    );
});

test("refuses a risk outside low, medium and high", () => {
  for (const risk of ["low", "medium", "high"])
    assert.deepEqual(
      mainnetErrors(withVault((vault) => { vault.risk = risk; })),
      [],
    );
  for (const risk of ["Low", "none", "", 1])
    assert.ok(
      hasError(
        withVault((vault) => { vault.risk = risk; }),
        "earn.vaults[0].risk must be one of low, medium, high",
      ),
      JSON.stringify(risk),
    );
});

test("refuses a depositsEnabled that is not boolean", () => {
  for (const depositsEnabled of ["true", 1, null])
    assert.ok(
      hasError(
        withVault((vault) => { vault.depositsEnabled = depositsEnabled; }),
        "earn.vaults[0].depositsEnabled must be boolean",
      ),
      JSON.stringify(depositsEnabled),
    );
});

test("refuses a vault that is not an object", () => {
  const body = mainnetCopy();
  body.earn.vaults[0] = "aave-v3-base-usdc";
  assert.ok(hasError(body, "earn.vaults[0] must be an object"));
});

test("plans one catalogue check per lent token, and none while Earn is off", () => {
  const config = parseBridgeConfig(mainnetCopy(), "mainnet");
  const pools = plannedChecks(config).filter(
    (check) => check.kind === "earn-pools",
  );
  assert.deepEqual(
    pools.map(({ url, marketUids }) => ({ url, marketUids })),
    [
      [8453, BASE_USDC],
      [1, ETHEREUM_USDC],
    ].map(([chainId, underlying]) => ({
      url: `${POSITIONS}/pools?chainId=${chainId}&count=400&start=0&underlyings=${underlying}`,
      marketUids: [`AAVE_V3:${chainId}:${underlying}`],
    })),
  );
  const off = mainnetCopy();
  off.features.earn = false;
  delete off.earn;
  assert.equal(
    plannedChecks(parseBridgeConfig(off, "mainnet")).some(
      (check) => check.kind === "earn-pools",
    ),
    false,
  );
});

/** A catalogue that serves `served` for every request, or answers `status`. */
function catalogueWorld({ served = [], status = 200, body } = {}) {
  return async (url) => {
    const { pathname } = new URL(String(url));
    if (!pathname.endsWith("/pools")) throw new Error(`unexpected ${url}`);
    if (status !== 200) return new Response("missing", { status });
    return Response.json(
      body ?? {
        success: true,
        data: {
          start: 0,
          count: served.length,
          items: served.map((marketUid) => ({ marketUid })),
        },
      },
    );
  };
}
const poolsOnly = (config) => ({
  ...config,
  guardians: [],
  supportedEvmChains: {},
});
const allMainnetUids = mainnet.earn.vaults.map((vault) => vault.marketUid);

test("passes the catalogue check when Epoch serves every listed market, in any case", async () => {
  const config = poolsOnly(parseBridgeConfig(mainnetCopy(), "mainnet"));
  const results = (
    await smokeTest(
      config,
      catalogueWorld({
        served: [
          ...allMainnetUids.map((uid) => uid.toUpperCase()),
          "MORPHO_BLUE_00:8453:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
        ],
      }),
    )
  ).filter((result) => result.label.startsWith("Earn markets"));
  assert.equal(results.length, 2);
  assert.ok(results.every((result) => result.ok));
});

test("fails the catalogue check when Epoch does not serve a listed market", async () => {
  const config = poolsOnly(parseBridgeConfig(mainnetCopy(), "mainnet"));
  const missing = `AAVE_V3:8453:${BASE_USDC}`;
  const results = (
    await smokeTest(
      config,
      catalogueWorld({
        served: allMainnetUids.filter((uid) => uid !== missing),
      }),
    )
  ).filter((result) => result.label.startsWith("Earn markets"));
  const failed = results.filter((result) => !result.ok);
  assert.equal(failed.length, 1);
  assert.equal(failed[0].advisory, false);
  assert.match(failed[0].detail, new RegExp(`does not serve ${missing}`));
});

test("fails the catalogue check on a server error or an answer without data.items", async () => {
  const config = poolsOnly(parseBridgeConfig(mainnetCopy(), "mainnet"));
  for (const world of [
    catalogueWorld({ status: 500 }),
    catalogueWorld({ body: { success: true, data: {} } }),
    catalogueWorld({ body: [] }),
  ]) {
    const results = (await smokeTest(config, world)).filter((result) =>
      result.label.startsWith("Earn markets"),
    );
    assert.ok(results.every((result) => !result.ok && !result.advisory));
  }
});

test("only warns when the catalogue host has no /pools route", async () => {
  const config = poolsOnly(parseBridgeConfig(copy(), "testnet"));
  const [result] = (
    await smokeTest(config, catalogueWorld({ status: 404 }))
  ).filter((entry) => entry.label.startsWith("Earn markets"));
  assert.equal(result.ok, false);
  assert.equal(result.advisory, true);
  assert.match(result.detail, /cannot be verified/);
});

test("--no-smoke makes no catalogue request", async () => {
  const result = await validateFile("mainnet.json", {
    smoke: false,
    fetchImpl: async () => {
      throw new Error("no request expected");
    },
  });
  assert.deepEqual(result.errors, []);
});

const PLAIN_SVG = '<svg viewBox="0 0 1 1" xmlns="http://www.w3.org/2000/svg"><path d="M0 0h1v1z"/></svg>';
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
/** A repository root that holds `files` (path to contents) under a fresh temporary directory. */
function withRepo(files, run) {
  const root = mkdtempSync(path.join(tmpdir(), "config-logo-test-"));
  try {
    for (const [name, contents] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      writeFileSync(path.join(root, name), contents);
    }
    return run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
/**
 * The errors of vault 0 in the mainnet document with its logo set to `logo`, read against `root`.
 * The other vaults' logos are not in `root`, so their errors are left out.
 */
const logoErrors = (logo, root) =>
  parseBridgeConfigDetailed(
    withVault((vault) => {
      vault.logo = logo;
    }),
    "mainnet",
    { root },
  ).errors.filter((error) => error.startsWith("earn.vaults[0]."));
const svgErrors = (text) => earnLogoErrors(Buffer.from(text), "icons/mark.svg");

test("reads the published vault logos, and several vaults share one file", () => {
  const vaults = parseBridgeConfig(mainnetCopy(), "mainnet").earn.vaults;
  assert.deepEqual(
    vaults.map((vault) => vault.logo),
    ["icons/aave.svg", "icons/aave.svg"],
  );
  for (const file of ["aave", "compound", "morpho"]) {
    const logo = `icons/${file}.svg`;
    assert.deepEqual(
      earnLogoErrors(readFileSync(new URL(`../${logo}`, import.meta.url)), logo),
      [],
      logo,
    );
  }
});

test("reads no logo from a vault that names none", () => {
  const body = mainnetCopy();
  delete body.earn.vaults[0].logo;
  const [vault] = parseBridgeConfig(body, "mainnet").earn.vaults;
  assert.equal("logo" in vault, false);
});

test("refuses a logo that is not a path icons/<name>.svg or icons/<name>.png", () => {
  withRepo({ "icons/aave.svg": PLAIN_SVG, "icons/sub/aave.svg": PLAIN_SVG }, (root) => {
    assert.deepEqual(logoErrors("icons/aave.svg", root), []);
    for (const logo of [
      "aave.svg",
      "/icons/aave.svg",
      "./icons/aave.svg",
      "icons/../icons/aave.svg",
      "icons/sub/aave.svg",
      "icons/Aave.svg",
      "icons/aave.SVG",
      "icons/aave.gif",
      "icons/aave.svg.png",
      "icons/a--b.svg",
      "icons/-aave.svg",
      "icons/aave_v3.svg",
      "icons/.svg",
      "https://example.com/icons/aave.svg",
      "",
      7,
      null,
    ])
      assert.ok(
        logoErrors(logo, root).some((error) =>
          error.startsWith("earn.vaults[0].logo must be a path icons/<name>.svg"),
        ),
        JSON.stringify(logo),
      );
  });
});

test("refuses a logo that names no file in the repository, a directory or a link", () => {
  withRepo({ "icons/aave.svg": PLAIN_SVG, "icons/dir.svg/x": "" }, (root) => {
    symlinkSync(path.join(root, "icons/aave.svg"), path.join(root, "icons/link.svg"));
    for (const logo of ["icons/missing.svg", "icons/dir.svg", "icons/link.svg"])
      assert.deepEqual(
        logoErrors(logo, root),
        [`earn.vaults[0].logo names ${logo}, which is not a file in the repository`],
        logo,
      );
  });
});

test("refuses a logo file larger than 64 KiB", () => {
  const padded = (size) => `${PLAIN_SVG}${" ".repeat(size - PLAIN_SVG.length)}`;
  withRepo(
    {
      "icons/cap.svg": padded(MAX_EARN_VAULT_LOGO_BYTES),
      "icons/over.svg": padded(MAX_EARN_VAULT_LOGO_BYTES + 1),
    },
    (root) => {
      assert.deepEqual(logoErrors("icons/cap.svg", root), []);
      assert.deepEqual(logoErrors("icons/over.svg", root), [
        `earn.vaults[0].logo names icons/over.svg, which is ${MAX_EARN_VAULT_LOGO_BYTES + 1} bytes, more than ${MAX_EARN_VAULT_LOGO_BYTES}`,
      ]);
    },
  );
  assert.ok(
    earnLogoErrors(Buffer.alloc(MAX_EARN_VAULT_LOGO_BYTES + 1), "icons/a.png").length > 0,
  );
});

test("refuses a PNG logo without the PNG signature", () => {
  withRepo(
    {
      "icons/good.png": PNG_BYTES,
      "icons/svg.png": PLAIN_SVG,
      "icons/short.png": PNG_BYTES.subarray(0, 7),
    },
    (root) => {
      assert.deepEqual(logoErrors("icons/good.png", root), []);
      for (const logo of ["icons/svg.png", "icons/short.png"])
        assert.deepEqual(
          logoErrors(logo, root),
          [`earn.vaults[0].logo names ${logo}, which does not start with the PNG signature`],
          logo,
        );
    },
  );
});

test("refuses an SVG logo that is not UTF-8 text starting with <svg", () => {
  assert.deepEqual(svgErrors(PLAIN_SVG), []);
  assert.deepEqual(svgErrors(`\n  ${PLAIN_SVG}`), []);
  assert.deepEqual(svgErrors(`<?xml version="1.0" encoding="UTF-8"?>\n${PLAIN_SVG}`), []);
  assert.deepEqual(earnLogoErrors(Buffer.from(`﻿${PLAIN_SVG}`), "icons/a.svg"), []);
  for (const text of [
    `<!-- a comment -->${PLAIN_SVG}`,
    `<!DOCTYPE svg>${PLAIN_SVG}`,
    `<svgx/>`,
    `<html>${PLAIN_SVG}</html>`,
    "",
  ])
    assert.ok(
      svgErrors(text).includes("does not start with <svg after an optional XML declaration"),
      JSON.stringify(text),
    );
  assert.deepEqual(earnLogoErrors(PNG_BYTES, "icons/a.svg"), ["is not UTF-8 text"]);
  withRepo({ "icons/png.svg": PNG_BYTES }, (root) =>
    assert.deepEqual(logoErrors("icons/png.svg", root), [
      "earn.vaults[0].logo names icons/png.svg, which is not UTF-8 text",
    ]),
  );
});

test("refuses an SVG logo that could run code or load a remote resource", () => {
  const inside = (markup) => PLAIN_SVG.replace("</svg>", `${markup}</svg>`);
  for (const [markup, reason] of [
    ["<script>alert(1)</script>", "contains a <script> element"],
    ["<SCRIPT/>", "contains a <script> element"],
    ["<foreignObject><div/></foreignObject>", "contains a <foreignObject> element"],
    ["<foreignobject/>", "contains a <foreignObject> element"],
    ['<rect onload="x()"/>', "contains an event handler attribute (on…)"],
    ['<rect\nonclick = "x()"/>', "contains an event handler attribute (on…)"],
    ['<rect ONMOUSEOVER="x()"/>', "contains an event handler attribute (on…)"],
    ['<a href="javascript:x()"/>', "contains a javascript: URL"],
    ['<image href="https://example.com/a.png"/>', "contains an href or xlink:href that does not start with #"],
    ['<image xlink:href="data:image/png;base64,AA"/>', "contains an href or xlink:href that does not start with #"],
    ["<use href='other.svg#a'/>", "contains an href or xlink:href that does not start with #"],
    ["<use href=a/>", "contains an href or xlink:href that does not start with #"],
    ['<use href = ""/>', "contains an href or xlink:href that does not start with #"],
  ])
    assert.ok(svgErrors(inside(markup)).includes(reason), markup);
  for (const markup of [
    '<use href="#a"/>',
    "<use xlink:href='#a'/>",
    '<use href = "#a"/>',
    '<path fill="url(#g)" d="M0 0"/>',
    '<rect fill-opacity="1"/>',
  ])
    assert.deepEqual(svgErrors(inside(markup)), [], markup);
  withRepo({ "icons/bad.svg": inside("<script/>") }, (root) =>
    assert.deepEqual(logoErrors("icons/bad.svg", root), [
      "earn.vaults[0].logo names icons/bad.svg, which contains a <script> element",
    ]),
  );
});

test("--no-smoke reads each logo from the document's repository", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "config-logo-test-"));
  try {
    writeFileSync(path.join(root, "mainnet.json"), JSON.stringify(mainnetCopy()));
    mkdirSync(path.join(root, "icons"));
    writeFileSync(path.join(root, "icons/compound.svg"), PLAIN_SVG);
    const result = await validateFile("mainnet.json", {
      root,
      smoke: false,
      fetchImpl: async () => {
        throw new Error("no request expected");
      },
    });
    assert.deepEqual(
      result.errors,
      ["earn.vaults", "borrow.markets"].flatMap((list) =>
        [0, 1].map(
          (index) =>
            `${list}[${index}].logo names icons/aave.svg, which is not a file in the repository`,
        ),
      ),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/** Runs the command line over `files` in a fresh directory and returns its exit code and output. */
async function runMain(t, files, fetchImpl) {
  const root = mkdtempSync(path.join(tmpdir(), "wallet-config-main-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [name, body] of Object.entries(files))
    writeFileSync(path.join(root, name), JSON.stringify(body));
  const lines = [];
  const capture = (line) => lines.push(line);
  t.mock.method(console, "log", capture);
  t.mock.method(console, "error", capture);
  try {
    return { code: await main([], { root, baseRef: "", fetchImpl }), lines };
  } finally {
    t.mock.restoreAll();
  }
}

test("exits 0 and prints the warning and its annotation when a testnet live check fails", async (t) => {
  const { code, lines } = await runMain(
    t,
    { "testnet.json": guardianDocument("testnet") },
    kodaDown(),
  );
  assert.equal(code, 0, lines.join("\n"));
  assert.ok(lines.includes(`  ⚠ warning: ${KODA_DOWN}`), lines.join("\n"));
  assert.ok(lines.includes(`::warning file=testnet.json::${KODA_DOWN}`));
  assert.ok(!lines.some((line) => line.startsWith("  ✗")));
});

test("exits 1 when a mainnet live check fails", async (t) => {
  const { code, lines } = await runMain(
    t,
    {
      "mainnet.json": guardianDocument("mainnet"),
      "testnet.json": guardianDocument("testnet"),
    },
    kodaDown(),
  );
  assert.equal(code, 1, lines.join("\n"));
  const mainnet = lines.indexOf("\nmainnet.json");
  const testnet = lines.indexOf("\ntestnet.json");
  assert.ok(mainnet >= 0 && testnet > mainnet, lines.join("\n"));
  const mainnetLines = lines.slice(mainnet, testnet);
  const testnetLines = lines.slice(testnet);
  assert.ok(mainnetLines.includes(`  ✗ ${KODA_DOWN}`), lines.join("\n"));
  assert.ok(!mainnetLines.some((line) => line.startsWith("::warning")));
  assert.ok(testnetLines.includes(`  ⚠ warning: ${KODA_DOWN}`));
  assert.ok(!testnetLines.some((line) => line.startsWith("  ✗")));
});

test("exits 1 on a testnet schema error and makes no live check", async (t) => {
  const body = guardianDocument("testnet");
  body.guardians[0].endpoint = "http://guardian.example.com";
  const { code, lines } = await runMain(t, { "testnet.json": body }, () => {
    throw new Error("no live check may run");
  });
  assert.equal(code, 1);
  assert.ok(lines.some((line) => line.startsWith("  ✗ ")), lines.join("\n"));
  assert.ok(!lines.some((line) => line.startsWith("::warning")));
});

test("escapes an annotation so a message cannot end it early or start another", () => {
  assert.equal(
    warningAnnotation("a:b,c.json", "50% down\n::error::x"),
    "::warning file=a%3Ab%2Cc.json::50%25 down%0A::error::x",
  );
});

function serviceDocument() {
  const body = mainnetCopy();
  delete body.guardians;
  // The relay plans a Calibur code check on every chain; the relay tests cover it, not these service tests.
  delete body.relay;
  // The Borrow tests cover the contract checks of its markets.
  delete body.borrow;
  body.features.borrow = false;
  body.features.relayDeposit = false;
  body.features.alertsPush = false;
  for (const vault of body.earn.vaults) delete vault.logo;
  for (const chain of Object.values(body.supportedEvmChains))
    for (const bridge of Object.values(chain.bridges)) {
      bridge.depositEnabled = false;
      bridge.withdrawalEnabled = false;
    }
  body.supportedEvmChains.ethereum.bridges.agglayer.depositEnabled = true;
  return body;
}

function serviceWorld(reply) {
  return async (url, init = {}) => {
    if (init.method !== "POST") return reply(String(url));
    const { method } = JSON.parse(init.body);
    return Response.json({
      result: method === "eth_chainId" ? "0x1"
        : method === "eth_call" ? `0x${"0".repeat(63)}6` : "0x1234",
    });
  };
}

test("only HTTP 502 service health and Earn pools responses are advisory", async (t) => {
  const config = parseBridgeConfig(serviceDocument(), "mainnet");
  const checks = plannedChecks(config).filter(
    (check) => check.kind === "http" || check.kind === "earn-pools",
  );
  assert.equal(checks.length, 5);
  assert.deepEqual(checks.filter((check) => check.kind === "http").map((check) => check.key).sort(),
    ["allocator", "indexer", "positions"]);
  for (const status of [502, 500, 503, 526]) {
    await t.test(`HTTP ${status}`, async () => {
      const results = await smokeTest(config, serviceWorld(
        () => new Response("upstream unavailable", { status }),
      ));
      for (const check of checks) {
        const result = results.find((entry) => entry.label === (check.label ?? check.key));
        assert.equal(result.ok, false);
        assert.equal(result.advisory, status === 502, check.url);
        assert.equal(result.detail, `${check.url} answered HTTP ${status}`);
      }
      assert.ok(results.filter((entry) => !checks.some(
        (check) => entry.label === (check.label ?? check.key),
      )).every((entry) => entry.ok));
    });
  }
});

test("transport and semantic errors cannot qualify by mentioning HTTP 502", async (t) => {
  const config = parseBridgeConfig(serviceDocument(), "mainnet");
  for (const [name, reply] of [
    ["DNS", () => { throw new Error("DNS failure: HTTP 502"); }],
    ["TLS", () => { throw new Error("TLS failure: HTTP 502"); }],
    ["invalid JSON", () => new Response("HTTP 502", { status: 200 })],
    ["unhealthy payload", () => Response.json({ status: "HTTP 502", ok: false })],
  ]) {
    await t.test(name, async () => {
      const results = await smokeTest(config, serviceWorld(reply));
      const failed = results.filter((entry) => !entry.ok);
      assert.equal(failed.length, 5);
      assert.ok(failed.every((entry) => entry.advisory === false));
    });
  }
});

test("HTTP 502 RPC and new Guardian failures remain blocking", async () => {
  const config = parseBridgeConfig(serviceDocument(), "mainnet");
  const results = await smokeTest(config,
    async () => new Response("upstream unavailable", { status: 502 }));
  const chain = results.find((entry) => entry.label === "chain:1");
  assert.equal(chain.ok, false);
  assert.equal(chain.advisory, false);
  assert.match(chain.detail, /no RPC for chain 1 answered/);
  const guardians = await smokeTest(guardianFixture(),
    guardianWorld({ [OZ]: 502, [KODA]: 502 }));
  assert.equal(guardians.length, 2);
  assert.ok(guardians.every((entry) => !entry.ok && !entry.advisory));
  assert.ok(guardians.every((entry) => entry.detail.endsWith("answered HTTP 502")));
});

test("HTTP 502 warnings preserve exact diagnostics and annotations without failing the CLI", async (t) => {
  const body = serviceDocument();
  const checks = plannedChecks(parseBridgeConfig(body, "mainnet")).filter(
    (check) => check.kind === "http" || check.kind === "earn-pools",
  );
  const { code, lines } = await runMain(t, { "mainnet.json": body },
    serviceWorld(() => new Response("upstream unavailable", { status: 502 })));
  assert.equal(code, 0, lines.join("\n"));
  assert.equal(checks.length, 5);
  for (const check of checks) {
    const detail = `${check.label ?? check.key}: ${check.url} answered HTTP 502`;
    assert.ok(lines.includes(`  ⚠ warning: ${detail}`), detail);
    assert.ok(lines.includes(warningAnnotation("mainnet.json", detail)), detail);
  }
  assert.ok(!lines.some((line) => line.startsWith("  ✗")), lines.join("\n"));
});

test("HTTP 502 warnings cannot hide missing Earn markets in a successful response", async (t) => {
  const { code, lines } = await runMain(t, { "mainnet.json": serviceDocument() },
    serviceWorld((url) => url.includes("/pools?")
      ? Response.json({ success: true, data: { items: [] } })
      : new Response("upstream unavailable", { status: 502 })));
  assert.equal(code, 1, lines.join("\n"));
  assert.equal(lines.filter((line) => line.startsWith("  ✗ Earn markets")).length, 2);
  assert.equal(lines.filter((line) => line.startsWith("  ⚠ warning:")).length, 3);
  assert.ok(lines.some((line) => line.includes("does not serve AAVE_V3:")));
});

test("success-shaped HTTP 502 is not an RPC answer", async (t) => {
  await t.test("chain, code, and uint stay failed", async () => {
    const config = parseBridgeConfig(serviceDocument(), "mainnet");
    const checks = plannedChecks(config).filter((check) => check.kind.startsWith("evm-"));
    assert.deepEqual([...new Set(checks.map((check) => check.kind))].sort(),
      ["evm-chain", "evm-code", "evm-uint"]);
    const results = await smokeTest(config, async (url, init = {}) => {
      if (init.method === "POST") {
        const { method } = JSON.parse(init.body);
        const result = method === "eth_chainId" ? "0x1"
          : method === "eth_call" ? `0x${"0".repeat(63)}6` : "0x1234";
        return Response.json({ jsonrpc: "2.0", id: 1, result }, { status: 502 });
      }
      return Response.json({
        status: String(url).endsWith("/healthz") ? "SERVING" : "healthy",
        ok: true,
        data: { items: allMainnetUids.map((marketUid) => ({ marketUid })) },
      });
    });
    for (const check of checks) {
      const entry = results.find((result) => result.label === (check.label ?? check.key));
      assert.equal(entry.ok, false, check.key);
      assert.equal(entry.advisory, false, check.key);
      for (const url of EVM_RPCS[check.chainId])
        assert.ok(entry.detail.includes(`${url}: HTTP 502`), entry.detail);
    }
  });
  await t.test("a later HTTP 200 answer is used", async () => {
    const urls = [];
    const answered = await evmRpc(5042, "eth_chainId", [], async (url) => {
      urls.push(url);
      return Response.json({ jsonrpc: "2.0", id: 1, result: urls.length === 1 ? "0x11" : "0x22" },
        { status: urls.length === 1 ? 502 : 200 });
    });
    assert.equal(answered, "0x22");
    assert.deepEqual(urls, EVM_RPCS[5042]);
  });
});

test("perps requires section when features.perps is on, and keeps section valid when off for Close-Only Safe Mode", () => {
  const missing = mainnetCopy();
  missing.features.perps = true;
  delete missing.perps;
  assert.ok(hasError(missing, "perps is required while features.perps is on"));

  const safeMode = mainnetCopy();
  safeMode.features.perps = false;
  assert.deepEqual(mainnetErrors(safeMode), []);
  const parsed = parseBridgeConfig(safeMode, "mainnet");
  assert.equal(parsed.features.perps, false);
  assert.equal(parsed.perps.apiUrl, "https://api.hyperliquid.xyz");
  assert.equal(parsed.perps.wsBaseUrl, "wss://api.hyperliquid.xyz/ws");

  const omittedOff = mainnetCopy();
  omittedOff.features.perps = false;
  delete omittedOff.perps;
  assert.deepEqual(mainnetErrors(omittedOff), []);
});

test("perps validates urls, builder fee invariants, leverage, termsVersion, and funding bounds", () => {
  const nonHttpsApi = mainnetCopy();
  nonHttpsApi.perps.apiUrl = "http://api.hyperliquid.xyz";
  assert.ok(hasError(nonHttpsApi, "perps.apiUrl must use https:"));

  const nonWss = mainnetCopy();
  nonWss.perps.wsBaseUrl = "https://api.hyperliquid.xyz/ws";
  assert.ok(hasError(nonWss, "perps.wsBaseUrl must use wss:"));

  const nonZeroBuilderFeeWithoutAddr = mainnetCopy();
  nonZeroBuilderFeeWithoutAddr.perps.maxBuilderFeeBps = 5;
  assert.ok(hasError(nonZeroBuilderFeeWithoutAddr, "perps.builderAddress is required"));

  const zeroBuilderAddr = mainnetCopy();
  zeroBuilderAddr.perps.maxBuilderFeeBps = 5;
  zeroBuilderAddr.perps.builderAddress = "0x0000000000000000000000000000000000000000";
  assert.ok(hasError(zeroBuilderAddr, "perps.builderAddress must not be the zero address"));

  const validBuilder = mainnetCopy();
  validBuilder.perps.maxBuilderFeeBps = 5;
  validBuilder.perps.builderAddress = "0x1111111111111111111111111111111111111111";
  assert.deepEqual(mainnetErrors(validBuilder), []);

  const badLeverage = mainnetCopy();
  badLeverage.perps.maxLeverage = 101;
  assert.ok(hasError(badLeverage, "perps.maxLeverage must be an integer from 1 to 100"));

  const testnetNearIntents = copy();
  testnetNearIntents.perps.funding = {
    nearIntents: structuredClone(mainnet.perps.funding.nearIntents),
  };
  assert.ok(errors(testnetNearIntents).some((e) => e.includes("only supported on mainnet")));
});

test("perps.funding.nearIntents rejects duplicate raw map keys", async () => {
  const body = mainnetCopy();
  for (const entry of [...body.earn.vaults, ...body.borrow.markets]) delete entry.logo;
  const text = JSON.stringify(body).replace(
    '"tokens":{"USDC":{',
    '"tokens":{"USDC":{"assetId":"1cs_v1:other","decimals":8,"miden":["usdcx"]},"USDC":{',
  );
  const root = mkdtempSync(path.join(tmpdir(), "config-perps-dup-"));
  try {
    writeFileSync(path.join(root, "mainnet.json"), text);
    const result = await validateFile("mainnet.json", { root, smoke: false });
    assert.ok(
      result.errors.includes("perps.funding.nearIntents.chains.hypercore.tokens repeats USDC"),
      JSON.stringify(result.errors),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("predictions requires section when features.predictions is on, and keeps section valid when off for Close-Only Safe Mode", () => {
  const missing = mainnetCopy();
  missing.features.predictions = true;
  delete missing.predictions;
  assert.ok(hasError(missing, "predictions is required while features.predictions is on"));

  const safeMode = mainnetCopy();
  safeMode.features.predictions = false;
  assert.deepEqual(mainnetErrors(safeMode), []);
  const parsed = parseBridgeConfig(safeMode, "mainnet");
  assert.equal(parsed.features.predictions, false);
  assert.equal(parsed.predictions.venue, "hyperliquid-hip4");
  assert.equal(parsed.predictions.apiUrl, "https://api.hyperliquid.xyz");
  assert.equal(parsed.predictions.wsBaseUrl, "wss://api.hyperliquid.xyz/ws");

  const omittedOff = mainnetCopy();
  omittedOff.features.predictions = false;
  delete omittedOff.predictions;
  assert.deepEqual(mainnetErrors(omittedOff), []);
});

test("predictions validates venue, notional bounds, urls, builder fee, and required spotUsdcTokenId", () => {
  const badVenue = mainnetCopy();
  badVenue.predictions.venue = "polymarket";
  assert.ok(hasError(badVenue, "predictions.venue must be one of hyperliquid-hip4"));

  const badNotionalLow = mainnetCopy();
  badNotionalLow.predictions.minOrderNotionalUsd = 0.5;
  assert.ok(hasError(badNotionalLow, "predictions.minOrderNotionalUsd must be a number from 1 to 1000"));

  const badNotionalHigh = mainnetCopy();
  badNotionalHigh.predictions.minOrderNotionalUsd = 1001;
  assert.ok(hasError(badNotionalHigh, "predictions.minOrderNotionalUsd must be a number from 1 to 1000"));

  const missingSpotId = mainnetCopy();
  delete missingSpotId.predictions.funding.nearIntents.spotUsdcTokenId;
  assert.ok(hasError(missingSpotId, "predictions.funding.nearIntents.spotUsdcTokenId is required"));

  const badSpotId = mainnetCopy();
  badSpotId.predictions.funding.nearIntents.spotUsdcTokenId = "0x1234";
  assert.ok(hasError(badSpotId, "predictions.funding.nearIntents.spotUsdcTokenId must be a 32-hex-digit 0x token id"));

  const upperSpotId = mainnetCopy();
  upperSpotId.predictions.funding.nearIntents.spotUsdcTokenId = "0x6D1E7CDE53BA9467B783CB7C530CE054";
  const parsedUpper = parseBridgeConfig(upperSpotId, "mainnet");
  assert.equal(parsedUpper.predictions.funding.nearIntents.spotUsdcTokenId, "0x6d1e7cde53ba9467b783cb7c530ce054");

  const testnetNearIntents = copy();
  testnetNearIntents.predictions.funding = {
    nearIntents: structuredClone(mainnet.predictions.funding.nearIntents),
  };
  assert.ok(errors(testnetNearIntents).some((e) => e.includes("only supported on mainnet")));
});

test("predictions.funding.nearIntents rejects duplicate raw map keys", async () => {
  const body = mainnetCopy();
  for (const entry of [...body.earn.vaults, ...body.borrow.markets]) delete entry.logo;
  const text = JSON.stringify(body);
  const needle = '"spotUsdcTokenId":"0x6d1e7cde53ba9467b783cb7c530ce054","midenAssets":{"usdcx":';
  const firstIdx = text.indexOf(needle);
  const secondIdx = text.indexOf(needle, firstIdx + 1);
  assert.ok(secondIdx > firstIdx);
  const predDupText =
    text.slice(0, secondIdx) +
    needle +
    '{"assetId":"1cs_v1:miden:ft:0xe69e6ca6e39df1b10c1e5399399feb","faucetId":"0xe69e6ca6e39df1b10c1e5399399feb","decimals":6},"usdcx":' +
    text.slice(secondIdx + needle.length);
  const root = mkdtempSync(path.join(tmpdir(), "config-pred-dup-"));
  try {
    writeFileSync(path.join(root, "mainnet.json"), predDupText);
    const result = await validateFile("mainnet.json", { root, smoke: false });
    assert.ok(
      result.errors.includes("predictions.funding.nearIntents.midenAssets repeats usdcx"),
      JSON.stringify(result.errors),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("burnerShield defaults off and only accepts boolean overrides", () => {
  const body = copy();
  delete body.features.burnerShield;
  assert.equal(
    parseBridgeConfigDetailed(body, "testnet").config.features.burnerShield,
    false,
  );
  body.features.burnerShield = false;
  assert.equal(
    parseBridgeConfigDetailed(body, "testnet").config.features.burnerShield,
    false,
  );
  body.features.burnerShield = true;
  assert.equal(
    parseBridgeConfigDetailed(body, "testnet").config.features.burnerShield,
    true,
  );
  body.features.burnerShield = "true";
  assert.ok(errors(body).includes("features.burnerShield must be boolean"));
});

/** The mainnet document with one Borrow market changed by `change`. */
const withBorrowMarket = (change) => {
  const body = mainnetCopy();
  change(body.borrow.markets[0], body);
  return body;
};

test("mainnet lists the Aave ETH to USDC markets of Base and Ethereum, with new loans on", () => {
  const config = parseBridgeConfig(mainnetCopy(), "mainnet");
  assert.equal(config.features.borrow, true);
  assert.deepEqual(
    config.borrow.markets.map(({ id, chainId, protocol, borrowEnabled }) => ({
      id,
      chainId,
      protocol,
      borrowEnabled,
    })),
    [
      {
        id: "aave-v3-base-eth-usdc",
        chainId: 8453,
        protocol: "aave-v3",
        borrowEnabled: true,
      },
      {
        id: "aave-v3-ethereum-eth-usdc",
        chainId: 1,
        protocol: "aave-v3",
        borrowEnabled: true,
      },
    ],
  );
  assert.deepEqual(config.borrow.markets[0].loan, {
    symbol: "USDC",
    contractAddress: BASE_USDC,
  });
});

test("the Borrow section can stay while the switch is off, and the switch needs the section and the relay", () => {
  assert.deepEqual(mainnetErrors(mainnetCopy()), []);
  const off = mainnetCopy();
  off.features.borrow = false;
  assert.deepEqual(mainnetErrors(off), []);

  const noSection = mainnetCopy();
  noSection.features.borrow = false;
  delete noSection.borrow;
  assert.deepEqual(mainnetErrors(noSection), []);
  noSection.features.borrow = true;
  assert.ok(
    hasError(
      noSection,
      "borrow.markets is required while features.borrow is on",
    ),
  );

  const noRelay = mainnetCopy();
  noRelay.features.borrow = true;
  noRelay.features.relayDeposit = false;
  delete noRelay.relay;
  assert.deepEqual(mainnetErrors(noRelay), []);
  delete noRelay.borrow.relay;
  assert.ok(
    hasError(
      noRelay,
      "features.borrow requires borrow.relay or features.relayDeposit",
    ),
  );

  const text = mainnetCopy();
  text.features.borrow = "true";
  assert.ok(hasError(text, "features.borrow must be boolean"));
});

test("mainnet keeps the relay of the loans equal to the deposit relay, also with both switches off", () => {
  assert.deepEqual(mainnet.borrow.relay, mainnet.relay);
  const off = mainnetCopy();
  off.features.borrow = false;
  off.features.relayDeposit = false;
  delete off.relay;
  const config = parseBridgeConfig(off, "mainnet");
  assert.equal(config.relay, undefined);
  assert.equal(config.borrow.relay.baseUrl, mainnet.relay.baseUrl);
  assert.equal(config.borrow.relay.executor, mainnet.relay.executor);
  for (const { chainId } of config.borrow.markets)
    assert.ok(
      plannedChecks(config).some(
        (check) =>
          check.kind === "evm-code-hash" &&
          check.chainId === chainId &&
          check.address === RELAY_CALIBUR &&
          check.runtimeHash === RELAY_RUNTIME_HASH,
      ),
    );

  const without = mainnetCopy();
  delete without.borrow.relay;
  assert.equal(
    "relay" in parseBridgeConfig(without, "mainnet").borrow,
    false,
  );
});

test("a bad relay of the loans rejects the document", async (t) => {
  const cases = [
    ["text", (body) => (body.borrow.relay = "relay"), "borrow.relay must be an object"],
    ["null", (body) => (body.borrow.relay = null), "borrow.relay must be an object"],
    ["no address", (body) => delete body.borrow.relay.baseUrl, "borrow.relay.baseUrl is required"],
    ["a zero executor", (body) => (body.borrow.relay.executor = `0x${"0".repeat(40)}`), "borrow.relay.executor must not be the zero address"],
    ["no Calibur", (body) => delete body.borrow.relay.calibur, "borrow.relay.calibur must be an object"],
    ["no runtime hash", (body) => delete body.borrow.relay.calibur.runtimeHash, "borrow.relay.calibur.runtimeHash is required"],
    ["a fee limit of zero", (body) => (body.borrow.relay.maxFee.l1 = "0"), "borrow.relay.maxFee.l1 must be"],
  ];
  for (const [name, change, fragment] of cases)
    await t.test(name, () => {
      const body = mainnetCopy();
      change(body);
      assert.ok(hasError(body, fragment), JSON.stringify(mainnetErrors(body)));
    });
});

test("a repeated key in the relay of the loans is refused before JSON loses it", async () => {
  const { relay, ...borrow } = mainnet.borrow;
  const executor = JSON.stringify({ executor: relay.executor }).slice(1, -1);
  // The temporary root has no icons, so the document names none.
  const text = JSON.stringify(
    { ...mainnet, borrow: { relay, ...borrow } },
    (key, value) => (key === "logo" ? undefined : value),
  ).replace(`"borrow":{"relay":{`, `"borrow":{"relay":{${executor},`);
  const root = mkdtempSync(path.join(tmpdir(), "config-borrow-relay-test-"));
  try {
    writeFileSync(path.join(root, "mainnet.json"), text);
    const { errors: found } = await validateFile("mainnet.json", { root, smoke: false });
    assert.ok(found.includes("borrow.relay repeats executor"), JSON.stringify(found));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a bad Borrow market rejects the document", async (t) => {
  const cases = [
    ["a repeated id", (m, body) => (body.borrow.markets[1].id = m.id), "names id aave-v3-base-eth-usdc twice"],
    ["a repeated market", (m, body) => (body.borrow.markets[1] = { ...m, id: "other" }), "names the market of other twice"],
    ["an id with an upper-case letter", (m) => (m.id = "Aave"), ".id must start"],
    ["an empty name", (m) => (m.name = ""), ".name must be 1 to 64"],
    ["another protocol", (m) => (m.protocol = "morpho"), ".protocol must be one of aave-v3"],
    ["a chain the document does not list", (m) => (m.chainId = 10), ".chainId names no chain"],
    ["a chain id in text", (m) => (m.chainId = "8453"), ".chainId names no chain"],
    ["a zero pool", (m) => (m.pool = `0x${"0".repeat(40)}`), ".pool must be an EVM address"],
    ["no swap router", (m) => delete m.swapRouter, ".swapRouter must be an EVM address"],
    ["a token with no symbol", (m) => delete m.collateral.symbol, ".collateral.symbol is not"],
    ["collateral that is not the native coin", (m) => (m.collateral.symbol = "USDC"), ".collateral must be the native coin"],
    ["a loan that is not the USDC of the chain", (m) => (m.loan.contractAddress = m.pool), ".loan must be the USDC"],
    ["borrowEnabled in text", (m) => (m.borrowEnabled = "no"), ".borrowEnabled must be boolean"],
    ["an unknown key", (m) => (m.maxLtv = 80), ".maxLtv is not a known key"],
    ["a logo that does not exist", (m) => (m.logo = "icons/none.svg"), "icons/none.svg"],
  ];
  for (const [name, change, fragment] of cases)
    await t.test(name, () =>
      assert.ok(hasError(withBorrowMarket(change), fragment)),
    );
  const empty = mainnetCopy();
  empty.borrow.markets = [];
  assert.ok(hasError(empty, "borrow.markets must be a non-empty array"));
});

test("plans the contract checks of each Borrow market, also while the switch is off", async () => {
  const config = parseBridgeConfig(mainnetCopy(), "mainnet");
  const checks = plannedChecks(config);
  for (const market of config.borrow.markets) {
    const listed = checks.filter(
      ({ key }) =>
        key === `borrow-collateral:${market.id}` ||
        key === `borrow-loan:${market.id}`,
    );
    assert.deepEqual(
      listed.map(({ address, chainId, positive }) => [address, chainId, positive]),
      [
        [market.pool, market.chainId, true],
        [market.pool, market.chainId, true],
      ],
    );
    for (const address of [market.pool, market.swapRouter])
      assert.ok(
        checks.some(
          (check) =>
            check.kind === "evm-code" &&
            check.chainId === market.chainId &&
            check.address.toLowerCase() === address,
        ),
      );
  }
});
