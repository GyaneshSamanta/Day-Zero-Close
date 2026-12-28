import "server-only";
import { NextResponse } from "next/server";
import { cookies, headers } from "next/headers";

import { accessCookie, bridge, hostedConfig, secureCookie, validHost } from "./hosted";

async function hostedApi(incoming: Headers, path: string, body?: unknown) {
  try {
    const config = hostedConfig();
    if (!validHost(config, incoming, body !== undefined)) return new Response(null, { status: 403 });
    const access = (await cookies()).get(accessCookie)?.value;
    if (path === "auth/logout" && body !== undefined) {
      // Always clear browser state, including if the API has already expired the token.
      await bridge(config, access, path, body).catch(() => null);
      const url = new URL("/logout", config.provider);
      url.search = new URLSearchParams({ client_id: config.client, logout_uri: config.app + "/" }).toString();
      const result = NextResponse.json({ logout: url.href }, { headers: { "Cache-Control": "no-store" } });
      result.cookies.set(accessCookie, "", { ...secureCookie, maxAge: 0 });
      return result;
    }
    return await bridge(config, access, path, body);
  } catch {
    return NextResponse.json({ detail: "Private review API unavailable." }, { status: 503 });
  }
}

// The demo cookie is local only. A failed hosted request never tries localhost.
export async function callApi(path: string, body?: unknown): Promise<Response> {
  const incoming = await headers();
  if (process.env.DZC_HOSTED === "true") return hostedApi(incoming, path, body);
  const host = incoming.get("host") || "";
  const origin = incoming.get("origin");
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) || (origin && origin !== `http://${host}`)) {
    return NextResponse.json({ detail: "Open the local workspace." }, { status: 403 });
  }
  const cookie = (await cookies()).get("dzc_demo")?.value;
  const port = Number(process.env.DZC_API_PORT || 8000);
  try {
    const upstream = await fetch(`http://127.0.0.1:${port}/api/${path}`, {
      cache: "no-store",
      method: body === undefined ? "GET" : "POST",
      headers: {
        "Content-Type": "application/json",
        ...(cookie ? { Cookie: `dzc_demo=${encodeURIComponent(cookie)}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(45000),
    });
    const result = NextResponse.json(await upstream.json(), {
      status: upstream.status,
      headers: { "Cache-Control": "private, no-store" },
    });
    const setCookie = upstream.headers.get("set-cookie");
    if (setCookie && path.startsWith("auth/")) result.headers.set("Set-Cookie", setCookie);
    return result;
  } catch {
    return NextResponse.json({ detail: "Local API unavailable." }, { status: 503 });
  }
}

export async function sessionError(privateScans = false) {
  if (privateScans && process.env.DZC_HOSTED === "true") return new Response(null, { status: 403 });
  const session = await callApi("auth/session");
  if (!session.ok) return session;
  if (privateScans && (process.env.DZC_LOCAL_SCANS !== "true" || !(await session.json()).can_release_payments)) {
    return NextResponse.json({ available: false, invoices: [] }, { status: 403 });
  }
  return null;
}
