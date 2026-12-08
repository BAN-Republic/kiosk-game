import "server-only";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { CATS, DAYS, FORECAST, P_MAX, PRIZES, QUOTA, STAGE_COUNT, STAGE_SECONDS, TOTAL_PLAYERS, type CatKey } from "./config";
import { EngineError } from "./errors";
import { getStore, type Counts, type PlayRec } from "./store";
import type { AdminView, Settings, StartResponse, StopResponse, Winner } from "./types";

export { EngineError };

/*
 * Kiosk game engine. Every kiosk talks to this server.
 * - Outcomes come from a secure RNG on the server, never from tap timing.
 * - The prize counter is decremented atomically in the store, so it never passes PRIZES.
 */

/** Allowance for network latency / reel animation after the 10 s timer. */
const GRACE_MS = 2500;
/** Client shows a "stage cleared" transition before the next stage starts. */
const TRANSITION_MS = 1800;

/* ---------------- helpers ---------------- */

/** Uniform float in [0,1) from a secure RNG. */
function secureRandom(): number {
  return randomBytes(4).readUInt32BE(0) / 4294967296;
}

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);

function validTimeZone(tz: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Venue-local calendar date and hour, independent of the server's own time zone. */
function venueClock(tz: string, now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: validTimeZone(tz) ? tz : "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return {
    date: Date.UTC(+parts.year, +parts.month - 1, +parts.day),
    hour: +parts.hour + +parts.minute / 60,
    label: `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`,
  };
}

/** Event day index for "now" (clamped to 0..9) and whether we're inside the event. */
function dayInfo(s: Settings): { day: number; inEvent: boolean } {
  const [y, m, d] = s.eventStart.split("-").map(Number);
  const start = Date.UTC(y, (m || 1) - 1, d || 1);
  const diff = Math.round((venueClock(s.timeZone).date - start) / 86_400_000);
  return { day: Math.min(DAYS.length - 1, Math.max(0, diff)), inEvent: diff >= 0 && diff < DAYS.length };
}

/** Fraction of today's opening hours that has elapsed (0..0.95). */
function dayFraction(s: Settings): number {
  const h = venueClock(s.timeZone).hour;
  const span = Math.max(1, s.closeHour - s.openHour);
  return Math.min(0.95, Math.max(0, (h - s.openHour) / span));
}

const prizesLeftOf = (c: Counts) => Math.max(0, PRIZES - c.awarded);

/**
 * Overall win probability for the next play.
 *   p(t) = clamp( Q_rem(t) / N̂_rem(t), 0, p_max )
 * Q_rem = cumulative quota up to today (unused quota rolls over) minus winners so far.
 * N̂_rem = forecast remaining players today, blended with the live play count.
 */
function overallP(s: Settings, c: Counts, day: number): number {
  if (s.mode === "fixed") return Math.pow(s.fixedStageP, STAGE_COUNT);

  const cumQuota = sum(QUOTA.slice(0, day + 1));
  const qRem = Math.min(prizesLeftOf(c), Math.max(0, cumQuota - sum(c.winners.slice(0, day + 1))));
  if (qRem <= 0) return 0;

  const fc = (TOTAL_PLAYERS * FORECAST[day]) / 100;
  const j = c.plays[day];
  const frac = dayFraction(s);
  const liveEst = j / Math.max(frac, 0.05);
  const estTotal = (1 - frac) * fc + frac * liveEst;
  const remaining = Math.max(estTotal - j, 1);
  return Math.min(P_MAX, qRem / remaining);
}

function claimCode(): string {
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let c = "";
  for (let i = 0; i < 6; i++) c += A[randomInt(A.length)];
  return c;
}

function wrongImage(target: CatKey): CatKey {
  const others = CATS.filter((c) => c.key !== target);
  return others[randomInt(others.length)].key;
}

/* ---------------- public API ---------------- */

export async function publicStatus() {
  const store = getStore();
  const [s, c] = await Promise.all([store.settings(), store.counts()]);
  return { enabled: s.enabled, prizesLeft: prizesLeftOf(c), prizesTotal: PRIZES };
}

export async function startPlay(kioskId: string): Promise<StartResponse> {
  const store = getStore();
  const [s, c] = await Promise.all([store.settings(), store.counts()]);
  if (!s.enabled) throw new EngineError(503, "Game is paused");
  const { day } = dayInfo(s);
  const play: PlayRec = {
    id: randomUUID(),
    kioskId: kioskId.slice(0, 40) || "kiosk",
    day,
    pStage: Math.cbrt(overallP(s, c, day)),
    stage: 0,
    deadline: Date.now() + STAGE_SECONDS * 1000 + GRACE_MS,
    done: false,
    createdAt: Date.now(),
  };
  await store.addPlay(play);
  return { playId: play.id, stageSeconds: STAGE_SECONDS, prizesLeft: prizesLeftOf(c) };
}

/** Loads the play and claims this stage; only one STOP/timeout per stage gets through. */
async function claimStage(playId: string, stage: number): Promise<PlayRec> {
  if (!Number.isInteger(stage) || stage < 0 || stage >= STAGE_COUNT) throw new EngineError(400, "Bad stage");
  const store = getStore();
  const p = await store.getPlay(playId);
  if (!p || p.done) throw new EngineError(404, "Play not found or already finished");
  if (stage !== p.stage) throw new EngineError(409, "Wrong stage");
  if (!(await store.lockStage(playId, stage))) throw new EngineError(409, "Stage already played");
  return p;
}

export async function stopStage(playId: string, stage: number): Promise<StopResponse> {
  const store = getStore();
  const p = await claimStage(playId, stage);
  const target = CATS[stage].key;

  if (Date.now() > p.deadline) {
    await store.savePlay({ ...p, done: true });
    return { stage, win: false, landOn: wrongImage(target), finished: true, reason: "late" };
  }

  const win = secureRandom() < p.pStage;
  if (!win) {
    await store.savePlay({ ...p, done: true });
    return { stage, win: false, landOn: wrongImage(target), finished: true, reason: "miss" };
  }

  await store.addClear(p.day, stage);

  if (stage + 1 < STAGE_COUNT) {
    await store.savePlay({
      ...p,
      stage: stage + 1,
      deadline: Date.now() + TRANSITION_MS + STAGE_SECONDS * 1000 + GRACE_MS,
    });
    return { stage, win: true, landOn: target, finished: false };
  }

  // Final stage cleared: take one prize off the shared counter (atomic in the store).
  await store.savePlay({ ...p, stage: STAGE_COUNT, done: true });
  const winner: Winner = { code: claimCode(), kioskId: p.kioskId, day: p.day, at: new Date().toISOString() };
  if (!(await store.awardPrize(winner))) return { stage, win: true, landOn: target, finished: true, soldOut: true };
  return { stage, win: true, landOn: target, finished: true, prize: { code: winner.code } };
}

export async function timeoutStage(playId: string, stage: number): Promise<StopResponse> {
  const p = await claimStage(playId, stage);
  await getStore().savePlay({ ...p, done: true });
  return { stage, win: false, landOn: wrongImage(CATS[stage].key), finished: true, reason: "timeout" };
}

/* ---------------- admin ---------------- */

export async function adminView(): Promise<AdminView> {
  const store = getStore();
  const [s, c, recent] = await Promise.all([store.settings(), store.counts(), store.recentWinners(25)]);
  const { day, inEvent } = dayInfo(s);
  const p = overallP(s, c, day);
  return {
    settings: s,
    dayIndex: day,
    dayLabel: DAYS[day],
    inEvent,
    plays: c.plays,
    winners: c.winners,
    clears: c.clears,
    quota: QUOTA,
    prizesLeft: prizesLeftOf(c),
    currentP: p,
    currentStageP: Math.cbrt(p),
    recentWinners: recent,
    storage: store.kind,
    venueNow: venueClock(s.timeZone).label,
  };
}

export async function updateSettings(patch: Partial<Settings>): Promise<AdminView> {
  const store = getStore();
  const s = await store.settings();
  if (patch.mode === "adaptive" || patch.mode === "fixed") s.mode = patch.mode;
  if (typeof patch.fixedStageP === "number" && patch.fixedStageP >= 0 && patch.fixedStageP <= 1) s.fixedStageP = patch.fixedStageP;
  if (typeof patch.eventStart === "string" && /^\d{4}-\d{2}-\d{2}$/.test(patch.eventStart)) s.eventStart = patch.eventStart;
  if (typeof patch.openHour === "number" && patch.openHour >= 0 && patch.openHour < 24) s.openHour = Math.floor(patch.openHour);
  if (typeof patch.closeHour === "number" && patch.closeHour > 0 && patch.closeHour <= 24) s.closeHour = Math.floor(patch.closeHour);
  if (typeof patch.timeZone === "string" && validTimeZone(patch.timeZone.trim())) s.timeZone = patch.timeZone.trim();
  if (typeof patch.enabled === "boolean") s.enabled = patch.enabled;
  await store.saveSettings(s);
  return adminView();
}

export async function resetCounters(): Promise<AdminView> {
  await getStore().reset();
  return adminView();
}

export function checkPin(pin: string | null): boolean {
  const expected = process.env.ADMIN_PIN || "1234";
  return typeof pin === "string" && pin === expected;
}
