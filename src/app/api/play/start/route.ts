import { startPlay } from "@/lib/engine";
import { body, fail, ok } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const b = await body<{ kioskId: string }>(req);
    return ok(await startPlay(String(b.kioskId ?? "kiosk")));
  } catch (e) {
    return fail(e);
  }
}
