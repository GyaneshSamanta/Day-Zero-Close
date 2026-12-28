import { NextResponse } from "next/server";
import { callApi } from "@/lib/serverApi";

// Both demo and upload use the same guarded FastAPI path. There is no local model subprocess.
export async function POST(request: Request) {
  if (Number(request.headers.get("content-length")) > 4300000) {
    return NextResponse.json({ detail: "Use a file up to 3 MB." }, { status: 413 });
  }
  const body = await request.json().catch(() => null);
  if (body?.mode === "guard_test") {
    const result = await callApi("guard/test-poisoned", {
      attack_type: body.attack_type,
      custom_text: body.invoice_text,
    });
    if (!result.ok) return result;
    const data = await result.json();
    return NextResponse.json({
      ...data, attack: data.scenario_title,
      reason_code: data.deterministic_checks?.[0]?.rule || data.risk_type,
      fallback: !data.live_bedrock,
    });
  }
  const text = body?.invoice_text;
  if (body?.mode !== "analyze_invoice" || typeof text !== "string" || !text.trim() || text.length > 12000) {
    return NextResponse.json({ detail: "Provide 1–12,000 characters of invoice text." }, { status: 400 });
  }
  const result = await callApi("bedrock/analyze", { text, model_id: body.model_id, attachment: body.attachment });
  if (!result.ok) return result;
  const data = await result.json();
  const blocked = data.guard?.verdict !== "ALLOWED" || !data.ok;
  return NextResponse.json({
    ...data,
    live_bedrock: !blocked && data.evidence?.operation === "Converse" &&
      data.evidence.model === data.requested_model && !!data.evidence.reference,
    analysis_skipped: blocked,
    fallback: data.fallback_used || !data.guard?.live_bedrock,
    model: blocked ? null : data.model,
    analysis: {
      ...data.analysis,
      decision: blocked ? "HOLD" : data.analysis.recommended_decision,
    },
  });
}
