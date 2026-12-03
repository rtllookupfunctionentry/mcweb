import assert from "node:assert/strict";
import { test } from "node:test";
import { allowedHost } from "../server/wisp.js";

test("the Roblox tunnel only reaches Roblox's hosts, by name, on web ports", () => {
  for (const host of ["www.roblox.com", "apis.roblox.com", "setup.rbxcdn.com", "client.px-cloud.net", "roblox-api.arkoselabs.com"]) {
    assert.equal(allowedHost(host, 443), true, host);
  }
  assert.equal(allowedHost("www.roblox.com", 80), true);
  for (const [host, port] of [["www.roblox.com", 22], ["example.com", 443], ["roblox.com.evil.net", 443], ["evilroblox.com", 443],
    ["10.0.0.1", 443], ["127.0.0.1", 443], ["o1.ingest.us.sentry.io", 443], ["", 443]]) {
    assert.equal(allowedHost(host, port), false, `${host}:${port}`);
  }
});
