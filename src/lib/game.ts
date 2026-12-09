"use client";

import { DEFAULT_PRIZE_LIMIT, DEFAULT_WIN_RATE, STAGE_COUNT } from "./config";

/*
 * All game logic runs in the kiosk browser. Settings and counters are kept in this
 * kiosk's localStorage, so each kiosk has its own prize limit.
 */

export interface Settings {
  /** Overall chance a player clears all 3 stages (0..1). */
  winRate: number;
  /** Prizes this kiosk may give out. */
  prizeLimit: number;
}

export interface Stats {
  plays: number;
  winners: number;
}

const SETTINGS_KEY = "hairChallenge.settings";
const STATS_KEY = "hairChallenge.stats";

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

export const loadSettings = () =>
  read<Settings>(SETTINGS_KEY, { winRate: DEFAULT_WIN_RATE, prizeLimit: DEFAULT_PRIZE_LIMIT });
export const saveSettings = (s: Settings) => write(SETTINGS_KEY, s);
export const loadStats = () => read<Stats>(STATS_KEY, { plays: 0, winners: 0 });
export const resetStats = () => write(STATS_KEY, { plays: 0, winners: 0 });

/** Chance to clear one stage, so that 3 stages together give the overall win rate. */
export const stageChance = (s: Settings) => Math.pow(s.winRate, 1 / STAGE_COUNT);

export function prizesLeft(): number {
  return Math.max(0, loadSettings().prizeLimit - loadStats().winners);
}

/** Secure random number in [0,1). */
export function rand(): number {
  try {
    const a = new Uint32Array(1);
    crypto.getRandomValues(a);
    return a[0] / 4294967296;
  } catch {
    return Math.random();
  }
}

export function recordPlay() {
  const st = loadStats();
  write(STATS_KEY, { ...st, plays: st.plays + 1 });
}

/** Each stage is an independent random draw; tap timing has no effect. */
export function rollStage(): boolean {
  return rand() < stageChance(loadSettings());
}

/** Counts a winner if this kiosk still has prizes. False when its prize limit is reached. */
export function takePrize(): boolean {
  if (prizesLeft() <= 0) return false;
  const st = loadStats();
  write(STATS_KEY, { plays: st.plays, winners: st.winners + 1 });
  return true;
}
