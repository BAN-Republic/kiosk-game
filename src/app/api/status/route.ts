import { PRIZES } from "@/lib/config";
import { publicStatus } from "@/lib/engine";
import { ok } from "@/lib/http";
import type { StatusResponse } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return ok<StatusResponse>(await publicStatus());
  } catch (e) {
    // Storage missing or unreachable: show kiosks the "paused" screen instead of an error.
    console.error(e);
    return ok<StatusResponse>({ enabled: false, prizesLeft: 0, prizesTotal: PRIZES });
  }
}
