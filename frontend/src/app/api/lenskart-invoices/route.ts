import { callApi } from "@/lib/serverApi";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const value = Number(new URL(request.url).searchParams.get("limit") ?? 30);
  const limit = Number.isInteger(value) ? Math.min(60, Math.max(1, value)) : 30;
  return callApi(`invoices?include_multilingual=false&limit=${limit}`);
}
