import { sessionError } from "@/lib/serverApi";
import { NextResponse } from "next/server";
import { loadLocalGinesysInvoices } from "@/lib/localGinesys";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (process.env.DZC_LOCAL_SCANS !== "true") return NextResponse.json({ available: false, invoices: [] });
  const denied = await sessionError(true);
  if (denied) return denied;
  const { searchParams } = new URL(req.url);
  const limitRaw = Number(searchParams.get("limit") || "12");
  const limit = Number.isFinite(limitRaw) ? Math.min(30, Math.max(1, limitRaw)) : 12;
  const result = loadLocalGinesysInvoices(limit);
  return NextResponse.json(result);
}
