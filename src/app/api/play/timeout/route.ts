import { timeoutStage } from "@/lib/engine";
import { body, fail, ok } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const b = await body<{ playId: string; stage: number }>(req);
    return ok(await timeoutStage(String(b.playId), Number(b.stage)));
  } catch (e) {
    return fail(e);
  }
}
