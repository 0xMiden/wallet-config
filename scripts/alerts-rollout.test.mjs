import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseBridgeConfigDetailed, plannedChecks } from "./validate.mjs";

const published = () => JSON.parse(readFileSync(new URL("../testnet.json", import.meta.url)));

test("alerts push rejects a misspelled platform switch", () => {
  const body = published();
  body.features.alertsPush = true;
  body.alerts = {
    serviceUrl: "https://relay.example.test",
    platforms: { android: true, extention: false },
  };
  const { config, errors } = parseBridgeConfigDetailed(body, "testnet");
  assert.equal(config, null, "a misspelled alerts platform must reject the document");
  assert.ok(errors.includes("alerts.platforms.extention is not a supported platform"));
  delete body.alerts.platforms.extention;
  body.alerts.platforms.extension = false;
  const valid = parseBridgeConfigDetailed(body, "testnet");
  assert.deepEqual(valid.errors, []);
  assert.deepEqual(valid.config.alerts.platforms, {
    ios: true, android: true, extension: false, desktop: true,
  });
});

test("alerts validation preserves Perps and Predictions platform behavior", () => {
  const body = JSON.parse(readFileSync(new URL("../mainnet.json", import.meta.url)));
  for (const section of ["perps", "predictions"]) {
    body[section].platforms = { ios: false, extention: false };
  }
  const { config, errors } = parseBridgeConfigDetailed(body, "mainnet");
  assert.deepEqual(errors, []);
  for (const section of ["perps", "predictions"]) {
    assert.deepEqual(config[section].platforms, {
      ios: false, android: true, extension: true, desktop: true,
    });
  }
});

test("alerts push returns a false default when its flag is omitted", () => {
  const body = published();
  delete body.features.alertsPush;
  const { config } = parseBridgeConfigDetailed(body, "testnet");
  assert.equal(config.features.alertsPush, false, "omitted alertsPush must parse as false");
  assert.equal(plannedChecks(config).some(({ key }) => key === "alerts-push"), false);
});
