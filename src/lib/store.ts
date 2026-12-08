import "server-only";
import fs from "node:fs";
import path from "node:path";
import { Redis } from "@upstash/redis";
import { DAYS, PRIZES, STAGE_COUNT } from "./config";
import { EngineError } from "./errors";
import type { Settings, StorageKind, Winner } from "./types";

/*
 * Storage for the kiosk engine. Two backends:
 *  - FileStore:  one Node server on the venue LAN; state in memory + data/state.json.
 *  - RedisStore: serverless hosting (Vercel); state in Upstash Redis. The prize cap is
 *                enforced by an atomic Lua script, so it holds across all instances.
 * Redis is used whenever its env vars are present; otherwise the file store.
 */

export interface PlayRec {
  id: string;
  kioskId: string;
  day: number;
  pStage: number;
  stage: number;
  deadline: number;
  done: boolean;
  createdAt: number;
}

export interface Counts {
  plays: number[];
  winners: number[];
  clears: number[][];
  awarded: number;
}

export interface Store {
  kind: StorageKind;
  settings(): Promise<Settings>;
  saveSettings(s: Settings): Promise<void>;
  counts(): Promise<Counts>;
  /** Saves a new play and counts it against its day. */
  addPlay(p: PlayRec): Promise<void>;
  getPlay(id: string): Promise<PlayRec | null>;
  savePlay(p: PlayRec): Promise<void>;
  /** True only for the first caller per (play, stage): blocks double/replayed STOPs. */
  lockStage(id: string, stage: number): Promise<boolean>;
  addClear(day: number, stage: number): Promise<void>;
  /** Atomically takes one prize if any are left. False when sold out. */
  awardPrize(w: Winner): Promise<boolean>;
  recentWinners(n: number): Promise<Winner[]>;
  /** Clears plays, winners and codes. Settings are kept. */
  reset(): Promise<void>;
}

const PLAY_TTL_S = 300;

function serverTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function defaultSettings(): Settings {
  return {
    mode: "adaptive",
    fixedStageP: 0.391,
    eventStart: "2026-12-11",
    openHour: 10,
    closeHour: 21,
    timeZone: process.env.EVENT_TIMEZONE || serverTimeZone(),
    enabled: true,
  };
}

const zeros = () => DAYS.map(() => 0);
const zeroClears = () => DAYS.map(() => Array(STAGE_COUNT).fill(0) as number[]);
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);

/* ======================= File store (venue LAN) ======================= */

interface FileState {
  settings: Settings;
  plays: number[];
  winners: number[];
  clears: number[][];
  winnerLog: Winner[];
}

class FileStore implements Store {
  kind = "file" as const;
  private file = path.join(process.cwd(), "data", "state.json");
  private state: FileState;
  private plays = new Map<string, PlayRec>();
  private locks = new Set<string>();

  constructor() {
    this.state = this.load();
  }

  private fresh(settings = defaultSettings()): FileState {
    return { settings, plays: zeros(), winners: zeros(), clears: zeroClears(), winnerLog: [] };
  }

  private load(): FileState {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, "utf8")) as FileState;
      return { ...this.fresh(), ...raw, settings: { ...defaultSettings(), ...raw.settings } };
    } catch {
      return this.fresh();
    }
  }

  private writeQueued = false;

  /**
   * Memory is the source of truth (one process, so updates are atomic); the file is a
   * backup for restarts. Writes are coalesced and never fail a player's request:
   * on Windows the rename can hit EPERM while antivirus/indexer briefly holds the file.
   */
  private persist() {
    if (this.writeQueued) return;
    this.writeQueued = true;
    setTimeout(() => {
      this.writeQueued = false;
      this.writeNow();
    }, 50);
  }

  private writeNow(attempt = 0) {
    const json = JSON.stringify(this.state, null, 2);
    const tmp = `${this.file}.${process.pid}.tmp`;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(tmp, json);
      fs.renameSync(tmp, this.file);
    } catch (e) {
      if (attempt < 5) {
        setTimeout(() => this.writeNow(attempt + 1), 40 * (attempt + 1));
        return;
      }
      try {
        fs.writeFileSync(this.file, json); // last resort: non-atomic overwrite
      } catch {
        console.error("Could not save kiosk state", e);
      }
    }
  }

  private sweep() {
    const now = Date.now();
    for (const [id, p] of this.plays)
      if (now - p.createdAt > PLAY_TTL_S * 1000) {
        this.plays.delete(id);
        for (let s = 0; s < STAGE_COUNT; s++) this.locks.delete(`${id}:${s}`);
      }
  }

  async settings() {
    return { ...this.state.settings };
  }
  async saveSettings(s: Settings) {
    this.state.settings = { ...s };
    this.persist();
  }
  async counts(): Promise<Counts> {
    const { plays, winners, clears } = this.state;
    return { plays: [...plays], winners: [...winners], clears: clears.map((c) => [...c]), awarded: sum(winners) };
  }
  async addPlay(p: PlayRec) {
    this.sweep();
    this.plays.set(p.id, { ...p });
    this.state.plays[p.day]++;
    this.persist();
  }
  async getPlay(id: string) {
    const p = this.plays.get(id);
    return p ? { ...p } : null;
  }
  async savePlay(p: PlayRec) {
    this.plays.set(p.id, { ...p });
  }
  async lockStage(id: string, stage: number) {
    const k = `${id}:${stage}`;
    if (this.locks.has(k)) return false;
    this.locks.add(k);
    return true;
  }
  async addClear(day: number, stage: number) {
    this.state.clears[day][stage]++;
    this.persist();
  }
  async awardPrize(w: Winner) {
    // Synchronous check-and-increment inside one Node process = atomic.
    if (sum(this.state.winners) >= PRIZES) return false;
    this.state.winners[w.day]++;
    this.state.winnerLog.push(w);
    this.persist();
    return true;
  }
  async recentWinners(n: number) {
    return this.state.winnerLog.slice(-n).reverse();
  }
  async reset() {
    this.state = this.fresh(this.state.settings);
    this.plays.clear();
    this.locks.clear();
    this.persist();
  }
}

/* ======================= Redis store (Vercel / serverless) ======================= */

const K = {
  settings: "hk:settings",
  plays: "hk:plays",
  winners: "hk:winners",
  clears: "hk:clears",
  awarded: "hk:awarded",
  log: "hk:winnerlog",
  play: (id: string) => `hk:play:${id}`,
  lock: (id: string, s: number) => `hk:lock:${id}:${s}`,
};

// Check-and-take one prize atomically: the cap can never be exceeded, even with
// many serverless instances handling STOPs at the same moment.
const AWARD_LUA = `
local a = tonumber(redis.call('GET', KEYS[1]) or '0')
if a >= tonumber(ARGV[1]) then return 0 end
redis.call('INCR', KEYS[1])
redis.call('HINCRBY', KEYS[2], ARGV[2], 1)
redis.call('LPUSH', KEYS[3], ARGV[3])
return 1`;

function hashToArray(h: Record<string, unknown> | null, len: number): number[] {
  const out = Array(len).fill(0) as number[];
  if (h) for (const [k, v] of Object.entries(h)) if (+k >= 0 && +k < len) out[+k] = Number(v) || 0;
  return out;
}

class RedisStore implements Store {
  kind = "redis" as const;
  constructor(private r: Redis) {}

  async settings() {
    const s = await this.r.get<Settings>(K.settings);
    return { ...defaultSettings(), ...(s ?? {}) };
  }
  async saveSettings(s: Settings) {
    await this.r.set(K.settings, s);
  }
  async counts(): Promise<Counts> {
    const [plays, winners, clears, awarded] = await Promise.all([
      this.r.hgetall<Record<string, number>>(K.plays),
      this.r.hgetall<Record<string, number>>(K.winners),
      this.r.hgetall<Record<string, number>>(K.clears),
      this.r.get<number>(K.awarded),
    ]);
    const c = zeroClears();
    if (clears)
      for (const [k, v] of Object.entries(clears)) {
        const [d, s] = k.split(":").map(Number);
        if (c[d] && s >= 0 && s < STAGE_COUNT) c[d][s] = Number(v) || 0;
      }
    return {
      plays: hashToArray(plays, DAYS.length),
      winners: hashToArray(winners, DAYS.length),
      clears: c,
      awarded: Number(awarded) || 0,
    };
  }
  async addPlay(p: PlayRec) {
    const tx = this.r.multi();
    tx.set(K.play(p.id), p, { ex: PLAY_TTL_S });
    tx.hincrby(K.plays, String(p.day), 1);
    await tx.exec();
  }
  async getPlay(id: string) {
    return (await this.r.get<PlayRec>(K.play(id))) ?? null;
  }
  async savePlay(p: PlayRec) {
    await this.r.set(K.play(p.id), p, { ex: PLAY_TTL_S });
  }
  async lockStage(id: string, stage: number) {
    return (await this.r.set(K.lock(id, stage), 1, { nx: true, ex: PLAY_TTL_S })) === "OK";
  }
  async addClear(day: number, stage: number) {
    await this.r.hincrby(K.clears, `${day}:${stage}`, 1);
  }
  async awardPrize(w: Winner) {
    const res = await this.r.eval(AWARD_LUA, [K.awarded, K.winners, K.log], [String(PRIZES), String(w.day), JSON.stringify(w)]);
    return Number(res) === 1;
  }
  async recentWinners(n: number) {
    const rows = await this.r.lrange<Winner | string>(K.log, 0, n - 1);
    return rows.map((x) => (typeof x === "string" ? (JSON.parse(x) as Winner) : x));
  }
  async reset() {
    await this.r.del(K.plays, K.winners, K.clears, K.awarded, K.log);
  }
}

/* ======================= selection ======================= */

const G = globalThis as unknown as { __hairStore?: Store };

export function getStore(): Store {
  if (G.__hairStore) return G.__hairStore;
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) {
    G.__hairStore = new RedisStore(new Redis({ url, token }));
  } else if (process.env.VERCEL) {
    // Vercel's filesystem is read-only and instances don't share memory: refuse to run
    // rather than hand out prizes from a counter that isn't shared.
    throw new EngineError(
      503,
      "Database not configured. Add Upstash Redis to this Vercel project (Storage tab), then redeploy.",
    );
  } else {
    G.__hairStore = new FileStore();
  }
  return G.__hairStore;
}
