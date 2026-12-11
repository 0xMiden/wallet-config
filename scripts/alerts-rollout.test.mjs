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
  const { config } = parseBridgeConfigDetailed(body, "testnet");
  assert.equal(config, null, "a misspelled alerts platform must reject the document");
});

test("alerts push returns a false default when its flag is omitted", () => {
  const body = published();
  delete body.features.alertsPush;
  const { config } = parseBridgeConfigDetailed(body, "testnet");
  assert.equal(config.features.alertsPush, false, "omitted alertsPush must parse as false");
  assert.equal(plannedChecks(config).some(({ key }) => key === "alerts-push"), false);
});
