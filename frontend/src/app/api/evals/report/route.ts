import { callApi } from "@/lib/serverApi";

export const dynamic = "force-dynamic";

export async function GET() {
  return callApi("evals/report");
}
