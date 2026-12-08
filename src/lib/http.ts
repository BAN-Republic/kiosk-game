import { NextResponse } from "next/server";
import { EngineError } from "./engine";

export const noStore = { "Cache-Control": "no-store" };

export function ok<T>(data: T) {
  return NextResponse.json(data, { headers: noStore });
}

export function fail(e: unknown) {
  if (e instanceof EngineError) return NextResponse.json({ error: e.message }, { status: e.status, headers: noStore });
  console.error(e);
  return NextResponse.json({ error: "Server error" }, { status: 500, headers: noStore });
}

export async function body<T>(req: Request): Promise<Partial<T>> {
  try {
    return (await req.json()) as Partial<T>;
  } catch {
    return {};
  }
}
