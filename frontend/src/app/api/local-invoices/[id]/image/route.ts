import { sessionError } from "@/lib/serverApi";
import fs from "fs";
import { NextResponse } from "next/server";
import { resolveLocalInvoiceImagePath } from "@/lib/localGinesys";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const denied = await sessionError(true);
  if (denied) return denied;
  const { id } = await context.params;
  const { searchParams } = new URL(req.url);
  const page = searchParams.get("page") || "page_001.png";
  const filePath = resolveLocalInvoiceImagePath(id, page);
  if (!filePath) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const bytes = fs.readFileSync(/*turbopackIgnore: true*/ filePath);
  const contentType = filePath.toLowerCase().endsWith(".png")
    ? "image/png"
    : "image/jpeg";
  return new NextResponse(bytes, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "private, no-store",
    },
  });
}
