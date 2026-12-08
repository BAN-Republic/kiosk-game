import { PRIZES } from "@/lib/config";
import { isEnabled, prizesLeft } from "@/lib/engine";
import { ok } from "@/lib/http";
import type { StatusResponse } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET() {
  return ok<StatusResponse>({ enabled: isEnabled(), prizesLeft: prizesLeft(), prizesTotal: PRIZES });
}
