// Server-side only. The browser never supplies a destination, role, or bearer header.
import { createHash, randomBytes } from "node:crypto";

export const accessCookie = "__Host-dzc-access";
export const flowCookie = "__Host-dzc-flow";
export const secureCookie = { path: "/", secure: true, httpOnly: true, sameSite: "lax" as const };

function origin(raw: string | undefined) {
  if (!raw || !/^https:\/\/[a-z0-9.-]+\.[a-z0-9-]+(:[0-9]{1,5})?$/.test(raw) || new URL(raw).origin !== raw) {
    throw new Error("Invalid HTTPS origin");
  }
  return raw;
}

export function hostedConfig() {
  if (process.env.DZC_HOSTED !== "true" || process.env.DZC_LOCAL_SCANS === "true") throw new Error("Hosted mode disabled");
  const app = origin(process.env.DZC_APP_ORIGIN);
  const api = origin(process.env.DZC_API_ORIGIN);
  const provider = origin(process.env.COGNITO_DOMAIN);
  const client = process.env.COGNITO_APP_CLIENT_ID || "";
  if (app === api || app === provider || api === provider ||
      !/^https:\/\/[a-z0-9-]+\.auth\.us-east-1\.amazoncognito\.com$/.test(provider) ||
      !/^[a-zA-Z0-9]{1,128}$/.test(client)) throw new Error("Incomplete sign-in configuration");
  return { app, api, provider, client, callback: app + "/api/signin/callback" };
}

type Config = ReturnType<typeof hostedConfig>;

export function validHost(config: Config, headers: Pick<Headers, "get">, mutation: boolean) {
  const supplied = headers.get("origin");
  return headers.get("host") === new URL(config.app).host &&
    (supplied === config.app || (!mutation && !supplied));
}

export function startLogin(config: Config) {
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const url = new URL("/oauth2/authorize", config.provider);
  url.search = new URLSearchParams({
    client_id: config.client, redirect_uri: config.callback, response_type: "code",
    scope: "openid", state, code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
  }).toString();
  return { url, flow: state + "." + verifier };
}

const reads = new Set(["auth/session", "invoices?limit=30"]);
const writes = new Set(["auth/logout", "invoices/preview", "invoices/import", "invoices/staged", "invoices/match", "invoices/case"]);

export async function bridge(config: Config, access: string | undefined, path: string, body?: unknown) {
  const method = body === undefined ? "GET" : "POST";
  if (!(method === "GET" ? reads : writes).has(path)) return Response.json({ detail: "Review only." }, { status: 403 });
  if (!access || access.length > 3800) return Response.json({ detail: "Sign in required." }, { status: 401 });
  const upstream = await fetch(config.api + "/api/" + path, {
    method, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(45000),
    headers: { Authorization: "Bearer " + access, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!upstream.headers.get("content-type")?.startsWith("application/json")) throw new Error("Bad API response");
  return Response.json(await upstream.json(), { status: upstream.status, headers: { "Cache-Control": "private, no-store" } });
}

export async function finishLogin(config: Config, params: URLSearchParams, flow?: string) {
  const [state, verifier] = (flow || "").split(".");
  const code = params.get("code");
  if (params.has("error") || params.getAll("state").length !== 1 || params.getAll("code").length !== 1 ||
      !state || !verifier || !code || code.length > 4096 || params.get("state") !== state) {
    throw new Error("Invalid sign-in state");
  }
  const exchange = await fetch(config.provider + "/oauth2/token", {
    method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10000),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", client_id: config.client,
      redirect_uri: config.callback, code, code_verifier: verifier }),
  });
  if (!exchange.ok) throw new Error("Exchange failed");
  const { access_token: access, token_type: type, expires_in: expiry } = await exchange.json();
  if (typeof access !== "string" || type?.toLowerCase() !== "bearer" || !Number.isInteger(expiry) || expiry <= 0) {
    throw new Error("Invalid token response");
  }
  // The private API is the authority on signature, issuer, client, expiry, group and scope.
  const session = await bridge(config, access, "auth/session");
  if (!session.ok || (await session.json()).auth_method !== "SSO") throw new Error("No review access");
  return { access, maxAge: Math.min(expiry, 3600) };
}
