"use client";

import type { StartResponse, StatusResponse, StopResponse } from "./types";

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const res = await fetch(url, {
      ...init,
      cache: "no-store",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error ?? `HTTP ${res.status}`), { status: res.status });
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

const post = <T,>(url: string, body: unknown) => call<T>(url, { method: "POST", body: JSON.stringify(body) });

export const api = {
  status: () => call<StatusResponse>("/api/status"),
  start: (kioskId: string) => post<StartResponse>("/api/play/start", { kioskId }),
  stop: (playId: string, stage: number) => post<StopResponse>("/api/play/stop", { playId, stage }),
  timeout: (playId: string, stage: number) => post<StopResponse>("/api/play/timeout", { playId, stage }),
};

export function getKioskId(): string {
  try {
    let id = localStorage.getItem("kioskId");
    if (!id) {
      id = "kiosk-" + Math.random().toString(36).slice(2, 6).toUpperCase();
      localStorage.setItem("kioskId", id);
    }
    return id;
  } catch {
    return "kiosk";
  }
}

export function setKioskId(id: string) {
  try {
    localStorage.setItem("kioskId", id);
  } catch {}
}

/* ---- tiny WebAudio sound effects (no asset files needed) ---- */
let ctx: AudioContext | null = null;
function tone(freq: number, dur: number, when = 0, type: OscillatorType = "square", vol = 0.08) {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    const t = ctx.currentTime + when;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + dur);
  } catch {}
}

export const sfx = {
  tap: () => tone(660, 0.08),
  tick: () => tone(1200, 0.05, 0, "sine", 0.05),
  clear: () => [523, 659, 784].forEach((f, i) => tone(f, 0.18, i * 0.09, "triangle", 0.12)),
  lose: () => [330, 262].forEach((f, i) => tone(f, 0.28, i * 0.2, "sawtooth", 0.06)),
  win: () => [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, 0.22, i * 0.12, "triangle", 0.13)),
};
