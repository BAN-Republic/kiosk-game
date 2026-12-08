import type { CatKey } from "./config";

export type Mode = "adaptive" | "fixed";

export interface Settings {
  /** adaptive = time-sliced quota controller; fixed = constant per-stage probability */
  mode: Mode;
  /** Per-stage probability used in fixed mode (0..1). 0.391 ≈ 6% overall. */
  fixedStageP: number;
  /** First event day, YYYY-MM-DD (local time of the server). */
  eventStart: string;
  /** Venue opening hours (24h), used to estimate how much of today has elapsed. */
  openHour: number;
  closeHour: number;
  /** When false all kiosks show a "paused" screen. */
  enabled: boolean;
}

export interface Winner {
  code: string;
  kioskId: string;
  day: number;
  at: string;
}

export interface PersistedState {
  settings: Settings;
  /** Plays started per event day. */
  plays: number[];
  /** Winners per event day. */
  winners: number[];
  /** Stage clears per day: [day][stage]. */
  clears: number[][];
  winnerLog: Winner[];
}

export interface StartResponse {
  playId: string;
  stageSeconds: number;
  prizesLeft: number;
}

export interface StopResponse {
  stage: number;
  win: boolean;
  /** Image the reel must land on. */
  landOn: CatKey;
  /** True when the play is over (miss, timeout or all stages cleared). */
  finished: boolean;
  /** Set only when all stages are cleared and a prize was secured. */
  prize?: { code: string };
  /** True if the player cleared all stages but the prize pool was empty. */
  soldOut?: boolean;
  reason?: "miss" | "timeout" | "late";
}

export interface StatusResponse {
  enabled: boolean;
  prizesLeft: number;
  prizesTotal: number;
}

export interface AdminView {
  settings: Settings;
  dayIndex: number;
  dayLabel: string;
  inEvent: boolean;
  plays: number[];
  winners: number[];
  clears: number[][];
  quota: number[];
  prizesLeft: number;
  currentP: number;
  currentStageP: number;
  recentWinners: Winner[];
}
