import "server-only";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { CATS, DAYS, FORECAST, P_MAX, PRIZES, QUOTA, STAGE_COUNT, STAGE_SECONDS, TOTAL_PLAYERS, type CatKey } from "./config";
import type { AdminView, PersistedState, Settings, StartResponse, StopResponse, Winner } from "./types";

/*
 * Kiosk game engine. Runs on ONE server on the venue LAN; every kiosk talks to it.
 * - Outcomes come from a secure RNG on the server, never from tap timing.
 * - All mutations are synchronous inside a single Node process, so the prize
 *   counter decrement is atomic and can never go past PRIZES.
 */

const DATA_DIR = path.join(process.cwd(), "data");
const STATE_FILE = path.join(DATA_DIR, "state.json");
/** Allowance for network latency / reel animation after the 10 s timer. */
const GRACE_MS = 2500;
/** Client shows a "stage cleared" transition before the next stage starts. */
const TRANSITION_MS = 1800;
const PLAY_TTL_MS = 3 * 60_000;

const DEFAULT_SETTINGS: Settings = {
  mode: "adaptive",
  fixedStageP: 0.391,
  eventStart: "2026-12-11",
  openHour: 10,
  closeHour: 21,
  enabled: true,
};

interface Play {
  id: string;
  kioskId: string;
  day: number;
  pStage: number;
  stage: number;
  deadline: number;
  done: boolean;
  createdAt: number;
}

interface EngineGlobal {
  state: PersistedState;
  plays: Map<string, Play>;
}

function freshState(settings: Settings = DEFAULT_SETTINGS): PersistedState {
  return {
    settings: { ...settings },
    plays: DAYS.map(() => 0),
    winners: DAYS.map(() => 0),
    clears: DAYS.map(() => Array(STAGE_COUNT).fill(0)),
    winnerLog: [],
  };
}

function load(): PersistedState {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) as PersistedState;
    return { ...freshState(), ...raw, settings: { ...DEFAULT_SETTINGS, ...raw.settings } };
  } catch {
    return freshState();
  }
}

function persist() {
  const g = engine();
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = STATE_FILE + "." + process.pid + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(g.state, null, 2));
  fs.renameSync(tmp, STATE_FILE);
}

// Keep one engine across Next.js dev hot-reloads.
const G = globalThis as unknown as { __hairKiosk?: EngineGlobal };
function engine(): EngineGlobal {
  if (!G.__hairKiosk) G.__hairKiosk = { state: load(), plays: new Map() };
  return G.__hairKiosk;
}

/* ---------------- helpers ---------------- */

/** Uniform float in [0,1) from a secure RNG. */
function secureRandom(): number {
  return randomBytes(4).readUInt32BE(0) / 4294967296;
}

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);

export function prizesLeft(): number {
  return Math.max(0, PRIZES - sum(engine().state.winners));
}

/** Event day index for "now" (clamped to 0..9) and whether we're inside the event. */
function dayInfo(now = new Date()): { day: number; inEvent: boolean } {
  const [y, m, d] = engine().state.settings.eventStart.split("-").map(Number);
  const start = new Date(y, (m || 1) - 1, d || 1);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = Math.round((today.getTime() - start.getTime()) / 86_400_000);
  return { day: Math.min(DAYS.length - 1, Math.max(0, diff)), inEvent: diff >= 0 && diff < DAYS.length };
}

/** Fraction of today's opening hours that has elapsed (0..0.95). */
function dayFraction(now = new Date()): number {
  const { openHour, closeHour } = engine().state.settings;
  const h = now.getHours() + now.getMinutes() / 60;
  const span = Math.max(1, closeHour - openHour);
  return Math.min(0.95, Math.max(0, (h - openHour) / span));
}

/**
 * Overall win probability for the next play.
 *   p(t) = clamp( Q_rem(t) / N̂_rem(t), 0, p_max )
 * Q_rem = cumulative quota up to today (unused quota rolls over) minus winners so far.
 * N̂_rem = forecast remaining players today, blended with the live play count.
 */
function overallP(day: number): number {
  const s = engine().state;
  if (s.settings.mode === "fixed") return Math.pow(s.settings.fixedStageP, STAGE_COUNT);

  const cumQuota = sum(QUOTA.slice(0, day + 1));
  const qRem = Math.min(prizesLeft(), Math.max(0, cumQuota - sum(s.winners.slice(0, day + 1))));
  if (qRem <= 0) return 0;

  const fc = (TOTAL_PLAYERS * FORECAST[day]) / 100;
  const j = s.plays[day];
  const frac = dayFraction();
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

function sweep() {
  const now = Date.now();
  for (const [id, p] of engine().plays) if (now - p.createdAt > PLAY_TTL_MS) engine().plays.delete(id);
}

function wrongImage(target: CatKey): CatKey {
  const others = CATS.filter((c) => c.key !== target);
  return others[randomInt(others.length)].key;
}

/* ---------------- public API ---------------- */

export class EngineError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function isEnabled() {
  return engine().state.settings.enabled;
}

export function startPlay(kioskId: string): StartResponse {
  sweep();
  const g = engine();
  if (!g.state.settings.enabled) throw new EngineError(503, "Game is paused");
  const { day } = dayInfo();
  const pStage = Math.cbrt(overallP(day));
  const play: Play = {
    id: randomUUID(),
    kioskId: kioskId.slice(0, 40) || "kiosk",
    day,
    pStage,
    stage: 0,
    deadline: Date.now() + STAGE_SECONDS * 1000 + GRACE_MS,
    done: false,
    createdAt: Date.now(),
  };
  g.plays.set(play.id, play);
  g.state.plays[day]++;
  persist();
  return { playId: play.id, stageSeconds: STAGE_SECONDS, prizesLeft: prizesLeft() };
}

function getPlay(playId: string, stage: number): Play {
  const p = engine().plays.get(playId);
  if (!p || p.done) throw new EngineError(404, "Play not found or already finished");
  if (stage !== p.stage) throw new EngineError(409, "Wrong stage");
  return p;
}

export function stopStage(playId: string, stage: number): StopResponse {
  const g = engine();
  const p = getPlay(playId, stage);
  const target = CATS[stage].key;

  if (Date.now() > p.deadline) {
    p.done = true;
    return { stage, win: false, landOn: wrongImage(target), finished: true, reason: "late" };
  }

  const win = secureRandom() < p.pStage;
  if (!win) {
    p.done = true;
    return { stage, win: false, landOn: wrongImage(target), finished: true, reason: "miss" };
  }

  g.state.clears[p.day][stage]++;
  p.stage++;

  if (p.stage < STAGE_COUNT) {
    p.deadline = Date.now() + TRANSITION_MS + STAGE_SECONDS * 1000 + GRACE_MS;
    persist();
    return { stage, win: true, landOn: target, finished: false };
  }

  // Final stage cleared: take one prize off the shared counter (atomic in this process).
  p.done = true;
  if (prizesLeft() <= 0) {
    persist();
    return { stage, win: true, landOn: target, finished: true, soldOut: true };
  }
  const winner: Winner = { code: claimCode(), kioskId: p.kioskId, day: p.day, at: new Date().toISOString() };
  g.state.winners[p.day]++;
  g.state.winnerLog.push(winner);
  persist();
  return { stage, win: true, landOn: target, finished: true, prize: { code: winner.code } };
}

export function timeoutStage(playId: string, stage: number): StopResponse {
  const p = getPlay(playId, stage);
  p.done = true;
  return { stage, win: false, landOn: wrongImage(CATS[stage].key), finished: true, reason: "timeout" };
}

/* ---------------- admin ---------------- */

export function adminView(): AdminView {
  const s = engine().state;
  const { day, inEvent } = dayInfo();
  const p = overallP(day);
  return {
    settings: s.settings,
    dayIndex: day,
    dayLabel: DAYS[day],
    inEvent,
    plays: s.plays,
    winners: s.winners,
    clears: s.clears,
    quota: QUOTA,
    prizesLeft: prizesLeft(),
    currentP: p,
    currentStageP: Math.cbrt(p),
    recentWinners: s.winnerLog.slice(-25).reverse(),
  };
}

export function updateSettings(patch: Partial<Settings>): AdminView {
  const s = engine().state.settings;
  if (patch.mode === "adaptive" || patch.mode === "fixed") s.mode = patch.mode;
  if (typeof patch.fixedStageP === "number" && patch.fixedStageP >= 0 && patch.fixedStageP <= 1) s.fixedStageP = patch.fixedStageP;
  if (typeof patch.eventStart === "string" && /^\d{4}-\d{2}-\d{2}$/.test(patch.eventStart)) s.eventStart = patch.eventStart;
  if (typeof patch.openHour === "number" && patch.openHour >= 0 && patch.openHour < 24) s.openHour = Math.floor(patch.openHour);
  if (typeof patch.closeHour === "number" && patch.closeHour > 0 && patch.closeHour <= 24) s.closeHour = Math.floor(patch.closeHour);
  if (typeof patch.enabled === "boolean") s.enabled = patch.enabled;
  persist();
  return adminView();
}

/** Clears all plays, winners and claim codes. Settings are kept. */
export function resetCounters(): AdminView {
  const g = engine();
  g.state = freshState(g.state.settings);
  g.plays.clear();
  persist();
  return adminView();
}

export function checkPin(pin: string | null): boolean {
  const expected = process.env.ADMIN_PIN || "1234";
  return typeof pin === "string" && pin === expected;
}
