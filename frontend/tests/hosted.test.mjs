// Offline, synthetic protocol fixtures. No IdP or private network requests.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { bridge, hostedConfig, finishLogin, startLogin, validHost, secureCookie } from "../src/lib/hosted.ts";

Object.assign(process.env, {
  DZC_HOSTED: "true", DZC_LOCAL_SCANS: "false", DZC_APP_ORIGIN: "https://review.example.invalid",
  DZC_API_ORIGIN: "https://private.example.invalid", COGNITO_APP_CLIENT_ID: "syntheticclient",
  COGNITO_DOMAIN: "https://synthetic.auth.us-east-1.amazoncognito.com",
});
const config = hostedConfig();

test("origin-bound, HTTPS-only, allowlisted bridge and strict cookie attributes", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw Error("unexpected network request"); });
  const h = new Headers({ host: "review.example.invalid" });
  assert(validHost(config, h, false));
  assert(!validHost(config, h, true));
  h.set("origin", config.app);
  assert(validHost(config, h, true));
  assert(secureCookie.httpOnly && secureCookie.secure);
  const original = process.env.DZC_API_ORIGIN;
  process.env.DZC_API_ORIGIN = "http://private.example.invalid";
  assert.throws(hostedConfig);
  process.env.DZC_API_ORIGIN = original;
  assert.equal((await bridge(config, undefined, "auth/session")).status, 401);
  assert.equal((await bridge(config, "fixture", "demo/approve", {})).status, 403);
  assert.equal((await bridge(config, "fixture", "auth/login", {})).status, 403);
  assert.equal((await bridge(config, "fixture", "invoices/preview")).status, 403);
  assert.equal(fetch.mock.callCount(), 0);
});

test("authorization code and PKCE exchange requires state and a verified API session", async (t) => {
  const { url, flow } = startLogin(config);
  const params = new URLSearchParams({ state: url.searchParams.get("state"), code: "synthetic-response" });
  const calls = [];
  t.mock.method(globalThis, "fetch", async (target, options) => {
    calls.push(target);
    assert.equal(options.redirect, "error");
    assert.equal(options.cache, "no-store");
    if (target === config.provider + "/oauth2/token") {
      assert.equal(url.searchParams.get("code_challenge_method"), "S256");
      const expected = createHash("sha256").update(options.body.get("code_verifier")).digest("base64url");
      assert.equal(url.searchParams.get("code_challenge"), expected);
      assert.equal(options.body.get("redirect_uri"), config.callback);
      return Response.json({ access_token: "synthetic", token_type: "Bearer", expires_in: 900 });
    }
    assert.equal(target, config.api + "/api/auth/session");
    assert.equal(options.headers.Authorization, "Bearer synthetic");
    return Response.json({ auth_method: "SSO" });
  });
  await assert.rejects(finishLogin(config, params, undefined));
  assert.equal(calls.length, 0);
  const result = await finishLogin(config, params, flow);
  assert.equal(result.maxAge, 900);
  assert.equal(calls.length, 2);
});

test("synthetic invoice crosses only the authorized backend path and never forwards cookies", async (t) => {
  const invoice = { entity_id: "LK-IN-01", format: "txt", data: "U1lO" };
  t.mock.method(globalThis, "fetch", async (target, options) => {
    assert.equal(target, "https://private.example.invalid/api/invoices/preview");
    assert.deepEqual(JSON.parse(options.body), invoice);
    assert.equal(options.method, "POST");
    assert.deepEqual(Object.keys(options.headers).sort(), ["Authorization", "Content-Type"]);
    return Response.json({ detail: "Unassigned entity" }, { status: 403, headers: { "Set-Cookie": "ignored" } });
  });
  const result = await bridge(config, "fixture", "invoices/preview", invoice);
  assert.equal(result.status, 403);
  assert.equal(result.headers.get("set-cookie"), null);
  assert.match(result.headers.get("cache-control"), /no-store/);
});

test("indexed matching crosses the authenticated POST bridge only", async (t) => {
  const body = { action: "sync", po_number: "PO1", entity_id: "LK-IN-01" };
  const send = t.mock.method(globalThis, "fetch", async (target, options) => {
    assert.equal(target, "https://private.example.invalid/api/invoices/match");
    assert.equal(options.headers.Authorization, "Bearer fixture");
    assert.equal(options.method, "POST");
    assert.deepEqual(JSON.parse(options.body), body);
    return Response.json({ approval_enabled: false });
  });
  assert.equal((await bridge(config, undefined, "invoices/match", body)).status, 401);
  assert.equal((await bridge(config, "fixture", "invoices/match")).status, 403);
  assert.equal((await (await bridge(config, "fixture", "invoices/match", body)).json()).approval_enabled, false);
  assert.equal(send.mock.callCount(), 1);
  assert.equal((await bridge(config, undefined, "invoices/case", {})).status, 401);
  assert.equal((await bridge(config, "fixture", "invoices/case")).status, 403);
});
