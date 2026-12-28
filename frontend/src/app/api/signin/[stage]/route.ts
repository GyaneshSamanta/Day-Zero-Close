import { NextRequest, NextResponse } from "next/server";
import { accessCookie, finishLogin, flowCookie, hostedConfig, secureCookie, startLogin, validHost } from "@/lib/hosted";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function redirect(url: URL | string) {
  return NextResponse.redirect(url, {
    status: 303, headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
  });
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ stage: string }> }) {
  const { stage } = await params;
  const config = (() => { try { return hostedConfig(); } catch { return null; } })();
  if (!config || !validHost(config, request.headers, false)) return new Response(null, { status: 403 });
  if (stage === "start") {
    const login = startLogin(config);
    const response = redirect(login.url);
    response.cookies.set(flowCookie, login.flow, { ...secureCookie, maxAge: 300 });
    return response;
  }
  if (stage !== "callback") return new Response(null, { status: 404 });
  let response;
  try {
    const result = await finishLogin(config, request.nextUrl.searchParams, request.cookies.get(flowCookie)?.value);
    response = redirect(config.app + "/reconcile");
    response.cookies.set(accessCookie, result.access, { ...secureCookie, maxAge: result.maxAge });
  } catch {
    response = redirect(config.app + "/?signin=denied");
    response.cookies.set(accessCookie, "", { ...secureCookie, maxAge: 0 });
  }
  response.cookies.set(flowCookie, "", { ...secureCookie, maxAge: 0 });
  return response;
}
