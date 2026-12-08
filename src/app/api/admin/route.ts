import { NextResponse } from "next/server";
import { adminView, checkPin, resetCounters, updateSettings } from "@/lib/engine";
import { body, fail, noStore, ok } from "@/lib/http";
import type { Settings } from "@/lib/types";

export const dynamic = "force-dynamic";

const denied = () => NextResponse.json({ error: "Wrong PIN" }, { status: 401, headers: noStore });

export async function GET(req: Request) {
  if (!checkPin(req.headers.get("x-admin-pin"))) return denied();
  try {
    return ok(await adminView());
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request) {
  if (!checkPin(req.headers.get("x-admin-pin"))) return denied();
  try {
    const b = await body<{ action: "settings" | "reset"; settings: Partial<Settings>; confirm: string }>(req);
    if (b.action === "settings") return ok(await updateSettings(b.settings ?? {}));
    if (b.action === "reset") {
      if (b.confirm !== "RESET") return NextResponse.json({ error: "Type RESET to confirm" }, { status: 400, headers: noStore });
      return ok(await resetCounters());
    }
    return NextResponse.json({ error: "Unknown action" }, { status: 400, headers: noStore });
  } catch (e) {
    return fail(e);
  }
}
