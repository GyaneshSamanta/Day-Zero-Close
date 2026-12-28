import { callApi } from "@/lib/serverApi";

type Context = { params: Promise<{ action: string }> };

export async function GET(_request: Request, { params }: Context) {
  switch ((await params).action) {
    case "session": {
      const response = await callApi("auth/session");
      return response.status === 401 ? Response.json({ anonymous: true }, { headers: { "Cache-Control": "private, no-store" } }) : response;
    }
    case "integrations": return callApi("integrations");
    case "invoices": return callApi("invoices?limit=30");
    default: return new Response(null, { status: 404 });
  }
}

export async function POST(request: Request, { params }: Context) {
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return new Response(null, { status: 415 });
  }
  if ((process.env.DZC_HOSTED === "true" && !request.headers.has("content-length")) || Number(request.headers.get("content-length")) > 4300000) {
    return Response.json({ detail: "Use a file up to 3 MiB." }, { status: 413 });
  }
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return new Response(null, { status: 400 });
  switch ((await params).action) {
    case "check-s3": return callApi("invoices/check-s3", body);
    case "extract": return callApi("invoices/extract", body);
    case "case": return callApi("invoices/case", body);
    case "match": return callApi("invoices/match", body);
    case "staged": return callApi("invoices/staged", body);
    case "preview": return callApi("invoices/preview", body);
    case "import": return callApi("invoices/import", body);
    case "login": return callApi("auth/login", body);
    case "logout": return callApi("auth/logout", {});
    case "approve": return callApi("demo/approve", body);
    case "reconcile": return callApi("reconcile/run", { limit: 30, day: "2026-12-01" });
    default: return new Response(null, { status: 404 });
  }
}
