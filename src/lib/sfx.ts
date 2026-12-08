"use client";

/* Tiny WebAudio sound effects (no asset files needed). */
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
