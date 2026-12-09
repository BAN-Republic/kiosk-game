"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Reel, { type ReelHandle } from "./Reel";
import { CATS, STAGE_COUNT, STAGE_SECONDS, type CatKey } from "@/lib/config";
import { prizesLeft, rand, recordPlay, rollStage, takePrize } from "@/lib/game";
import { sfx } from "@/lib/sfx";

type Phase = "attract" | "playing" | "stopping" | "between" | "result";
type StageRes = "ok" | "no" | undefined;

interface Outcome {
  win: boolean;
  title: string;
  detail: string;
}

function wrongImage(stage: number): CatKey {
  const others = CATS.filter((_, i) => i !== stage);
  return others[Math.floor(rand() * others.length)].key;
}

export default function KioskGame() {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("attract");
  const [stage, setStage] = useState(0);
  const [results, setResults] = useState<StageRes[]>([]);
  const [timeLeft, setTimeLeft] = useState(STAGE_SECONDS);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [soldOut, setSoldOut] = useState(false);
  const [stageFlash, setStageFlash] = useState<"won" | "lost" | null>(null);

  const reel = useRef<ReelHandle>(null);
  const phaseRef = useRef<Phase>("attract");
  const deadline = useRef(0);
  const lastTick = useRef(99);

  const go = useCallback((p: Phase) => {
    phaseRef.current = p;
    setPhase(p);
  }, []);

  useEffect(() => setSoldOut(prizesLeft() === 0), []);

  /* ---------- keep the kiosk screen awake, block right-click menu ---------- */
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    const req = async () => {
      try {
        lock = await navigator.wakeLock?.request("screen");
      } catch {}
    };
    void req();
    const onVis = () => document.visibilityState === "visible" && void req();
    document.addEventListener("visibilitychange", onVis);
    const noMenu = (e: Event) => e.preventDefault();
    document.addEventListener("contextmenu", noMenu);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      document.removeEventListener("contextmenu", noMenu);
      void lock?.release().catch(() => {});
    };
  }, []);

  const finish = useCallback(
    (o: Outcome) => {
      setOutcome(o);
      go("result");
      if (o.win) sfx.win();
      else sfx.lose();
    },
    [go],
  );

  /* ---------- stage lifecycle ---------- */
  const beginStage = useCallback(
    (i: number) => {
      setStage(i);
      setStageFlash(null);
      setTimeLeft(STAGE_SECONDS);
      lastTick.current = 99;
      deadline.current = performance.now() + STAGE_SECONDS * 1000;
      go("playing");
    },
    [go],
  );

  /** Lands the reel, then moves on: next stage, win or game over. */
  const settle = useCallback(
    async (i: number, win: boolean, timedOut = false) => {
      go("stopping");
      await reel.current?.stopOn(win ? CATS[i].key : wrongImage(i));
      setResults((r) => {
        const n = [...r];
        n[i] = win ? "ok" : "no";
        return n;
      });
      setStageFlash(win ? "won" : "lost");

      if (!win) {
        setTimeout(
          () =>
            finish({
              win: false,
              title: timedOut ? "Time up!" : "So close!",
              detail: timedOut ? `The timer ran out on Stage ${i + 1}.` : `Stage ${i + 1} landed on the wrong image.`,
            }),
          900,
        );
        return;
      }
      if (i + 1 < STAGE_COUNT) {
        sfx.clear();
        go("between");
        setTimeout(() => phaseRef.current === "between" && beginStage(i + 1), 1600);
        return;
      }
      const won = takePrize();
      setTimeout(
        () =>
          finish(
            won
              ? {
                  win: true,
                  title: "WINNER!",
                  detail: "You're eligible for a complimentary hair spa treatment!",
                }
              : {
                  win: false,
                  title: "Great play!",
                  detail: "You matched all 3 stages, but all prizes have been claimed. Thank you for playing!",
                },
          ),
        700,
      );
    },
    [go, finish, beginStage],
  );

  const onStop = useCallback(() => {
    if (phaseRef.current !== "playing") return;
    sfx.tap();
    void settle(stage, rollStage());
  }, [stage, settle]);

  /* ---------- stage timer ---------- */
  useEffect(() => {
    if (phase !== "playing") return;
    const t = setInterval(() => {
      const left = Math.max(0, (deadline.current - performance.now()) / 1000);
      setTimeLeft(left);
      const whole = Math.ceil(left);
      if (whole <= 3 && whole > 0 && whole !== lastTick.current) {
        lastTick.current = whole;
        sfx.tick();
      }
      if (left <= 0 && phaseRef.current === "playing") void settle(stage, false, true);
    }, 100);
    return () => clearInterval(t);
  }, [phase, stage, settle]);

  /* ---------- HOME button → back to start screen ---------- */
  const toAttract = useCallback(() => {
    setOutcome(null);
    setResults([]);
    setStage(0);
    setStageFlash(null);
    setSoldOut(prizesLeft() === 0);
    go("attract");
  }, [go]);

  /* ---------- start ---------- */
  const startGame = useCallback(() => {
    if (phaseRef.current !== "attract") return;
    sfx.tap();
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
    recordPlay();
    setResults([]);
    setOutcome(null);
    beginStage(0);
  }, [beginStage]);

  /* ---------- hidden staff screen: 5 taps in the top-left corner ---------- */
  const taps = useRef<number[]>([]);
  const onSecretTap = () => {
    const now = Date.now();
    taps.current = [...taps.current.filter((t) => now - t < 2500), now];
    if (taps.current.length >= 5) {
      taps.current = [];
      router.push("/admin");
    }
  };

  const inPlay = phase === "playing" || phase === "stopping" || phase === "between";

  return (
    <main className="kiosk relative flex h-dvh w-full flex-col overflow-hidden bg-g800 text-white">
      {/* glow */}
      <div className="pointer-events-none absolute -right-40 -top-40 size-[34rem] rounded-full bg-[radial-gradient(circle,rgba(166,226,46,.26),transparent_70%)]" />
      <button
        aria-label="Staff"
        onClick={onSecretTap}
        className="absolute left-0 top-0 z-50 size-20 opacity-0"
        tabIndex={-1}
      />

      <header className="relative z-10 flex items-center justify-between gap-4 px-[4vmin] pt-[3vmin]">
        <span className="rounded-full border-2 border-lime px-4 py-1.5 text-[clamp(.75rem,1.6vmin,1.1rem)] font-bold tracking-[.14em] text-lime">
          QUICK CHALLENGE
        </span>
      </header>

      <section className="relative z-10 flex min-h-0 flex-1 flex-col items-center justify-center px-[4vmin] py-[2vmin]">
        {phase === "attract" && <Attract onStart={startGame} soldOut={soldOut} />}

        {inPlay && (
          <PlayScreen
            stage={stage}
            results={results}
            timeLeft={timeLeft}
            phase={phase}
            flash={stageFlash}
            reelRef={reel}
            onStop={onStop}
          />
        )}

        {phase === "result" && outcome && (
          <Result outcome={outcome} results={results} onHome={toAttract} />
        )}
      </section>
    </main>
  );
}

/* ================= sub-screens ================= */

function Attract({ onStart, soldOut }: { onStart: () => void; soldOut: boolean }) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onStart}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onStart()}
      className="flex h-full w-full cursor-pointer flex-col items-center justify-center gap-[3.5vmin] text-center animate-pop"
    >
      <h1 className="text-[clamp(2.2rem,7.5vmin,6rem)] font-black leading-[1.05]">
        Hair <span className="text-lime">Challenge</span>
      </h1>
      <p className="max-w-[40ch] text-[clamp(1rem,2.6vmin,1.8rem)] text-lime-soft">
        Stop each reel on the matching image. Clear all <b className="text-lime">3 stages</b> to win a{" "}
        <b className="text-lime">free hair spa treat!</b>
      </p>

      <div className="flex flex-wrap items-stretch justify-center gap-[2.5vmin]">
        {CATS.map((c, i) => (
          <div
            key={c.key}
            className="animate-float rounded-2xl bg-g900 p-[1.2vmin] ring-2 ring-lime/50"
            style={{ animationDelay: `${i * 0.4}s` }}
          >
            <div
              className="h-[16vmin] w-[22vmin] rounded-xl bg-cover bg-center"
              style={{ backgroundImage: `url(${c.img})` }}
            />
            <div className="mt-[1vmin] text-[clamp(.75rem,1.8vmin,1.2rem)] font-extrabold tracking-[.08em]">
              <span className="mr-2 inline-grid size-[1.6em] place-items-center rounded-full bg-lime text-g900">{i + 1}</span>
              {c.name}
            </div>
          </div>
        ))}
      </div>

      <div className="h-[18vmin] w-[min(90vw,80vmin)]">
        <Reel />
      </div>

      <div className="animate-pulse-ring rounded-full bg-lime px-[6vmin] py-[2.2vmin] text-[clamp(1.4rem,4.4vmin,3.4rem)] font-black tracking-wide text-g900 shadow-xl">
        {soldOut ? "TAP TO PLAY FOR FUN" : "TAP TO PLAY"}
      </div>
    </div>
  );
}

function Progress({ results, stage, active }: { results: StageRes[]; stage: number; active: boolean }) {
  return (
    <div className="flex flex-wrap justify-center gap-[1.4vmin]">
      {CATS.map((c, i) => {
        const r = results[i];
        const cls =
          r === "ok"
            ? "bg-lime border-lime text-g900"
            : r === "no"
              ? "bg-bad border-bad text-white"
              : active && i === stage
                ? "border-lime text-lime"
                : "border-white/25 text-lime-soft/70";
        return (
          <span
            key={c.key}
            className={`rounded-full border-2 px-[2vmin] py-[.7vmin] text-[clamp(.7rem,1.7vmin,1.15rem)] font-bold tracking-[.06em] ${cls}`}
          >
            {i + 1} · {c.name}
            {r === "ok" ? " ✓" : r === "no" ? " ✗" : ""}
          </span>
        );
      })}
    </div>
  );
}

function TimerRing({ left }: { left: number }) {
  const R = 44;
  const C = 2 * Math.PI * R;
  const frac = Math.max(0, Math.min(1, left / STAGE_SECONDS));
  const warn = left <= 3;
  return (
    <div className="relative size-[clamp(5rem,14vmin,10rem)] shrink-0">
      <svg viewBox="0 0 100 100" className="size-full -rotate-90">
        <circle cx="50" cy="50" r={R} fill="#0B3A22" stroke="rgba(255,255,255,.12)" strokeWidth="8" />
        <circle
          cx="50"
          cy="50"
          r={R}
          fill="none"
          stroke={warn ? "#FFC857" : "#A6E22E"}
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={C}
          strokeDashoffset={C * (1 - frac)}
          style={{ transition: "stroke-dashoffset .1s linear" }}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center leading-none">
        <div>
          <b className={`block text-[clamp(1.8rem,5.5vmin,4rem)] tabular-nums ${warn ? "text-warn" : ""}`}>
            {String(Math.ceil(left)).padStart(2, "0")}
          </b>
          <small className="text-[clamp(.6rem,1.4vmin,.95rem)] font-bold tracking-[.12em] text-lime">SEC</small>
        </div>
      </div>
    </div>
  );
}

function PlayScreen({
  stage,
  results,
  timeLeft,
  phase,
  flash,
  reelRef,
  onStop,
}: {
  stage: number;
  results: StageRes[];
  timeLeft: number;
  phase: Phase;
  flash: "won" | "lost" | null;
  reelRef: React.RefObject<ReelHandle | null>;
  onStop: () => void;
}) {
  const cat = CATS[stage];
  const border = flash === "won" ? "border-lime" : flash === "lost" ? "border-bad animate-shake" : "border-lime/70";
  const instr =
    phase === "between"
        ? `STAGE ${stage + 1} CLEARED! NEXT STAGE…`
        : `STAGE ${stage + 1} OF ${STAGE_COUNT} · STOP ON ${cat.name}`;

  return (
    <div className="flex h-full w-full max-w-[min(100%,110vmin)] flex-col gap-[2vmin]">
      <div className="flex items-center justify-between gap-[2vmin]">
        <TimerRing left={timeLeft} />
        <div
          className={`flex-1 rounded-full border-2 border-lime bg-g900 px-[2.5vmin] py-[1.4vmin] text-center text-[clamp(.85rem,2.4vmin,1.7rem)] font-extrabold tracking-[.08em] ${phase === "between" ? "text-lime" : ""}`}
        >
          {instr}
        </div>
      </div>

      <Progress results={results} stage={stage} active />

      <div
        key={stage}
        className={`relative flex min-h-0 flex-1 flex-col gap-[1.6vmin] rounded-3xl border-4 bg-g900 p-[2vmin] animate-pop ${border}`}
      >
        {flash && (
          <div
            className={`absolute -right-3 -top-5 z-10 grid size-[clamp(3rem,8vmin,5.5rem)] place-items-center rounded-full border-4 border-g800 text-[clamp(1.5rem,4.5vmin,3rem)] font-black animate-pop ${flash === "won" ? "bg-lime text-g900" : "bg-bad text-white"}`}
          >
            {flash === "won" ? "✓" : "✗"}
          </div>
        )}
        <div className="flex items-center justify-between pr-[7vmin] text-[clamp(.75rem,1.8vmin,1.2rem)] font-bold tracking-[.08em] text-lime-soft">
          <span className="grid size-[2em] place-items-center rounded-full bg-lime font-black text-g900">{stage + 1}</span>
          <span>STAGE {stage + 1}</span>
        </div>

        <div className="h-[clamp(8rem,30vmin,24rem)] shrink-0">
          <Reel key={stage} ref={reelRef} initial="spin" />
        </div>

        <div className="text-center text-[clamp(.7rem,1.6vmin,1.1rem)] font-bold tracking-[.12em] text-lime">
          ▲ FAST REEL · ▼ MATCH THIS IMAGE
        </div>

        <div className="flex min-h-0 flex-1 items-center gap-[2.5vmin] rounded-2xl bg-g800 p-[1.6vmin]">
          <div
            className="aspect-[3/2] h-full max-h-[32vmin] rounded-xl border-4 border-lime-soft bg-cover bg-center"
            style={{ backgroundImage: `url(${cat.img})` }}
          />
          <div className="leading-tight">
            <small className="block text-[clamp(.7rem,1.7vmin,1.1rem)] font-semibold tracking-[.08em] text-lime-soft">
              MATCH THIS
            </small>
            <span className="text-[clamp(1.4rem,4.6vmin,3.4rem)] font-black">{cat.name}</span>
          </div>
        </div>

        <button
          onPointerDown={(e) => {
            e.preventDefault();
            onStop();
          }}
          disabled={phase !== "playing"}
          className="h-[clamp(4.5rem,13vmin,9rem)] w-full shrink-0 rounded-full bg-lime text-[clamp(2rem,7vmin,5rem)] font-black tracking-[.1em] text-g900 shadow-[0_8px_0_#5f8f12] transition active:translate-y-[6px] active:shadow-[0_2px_0_#5f8f12] disabled:opacity-40 disabled:shadow-none"
        >
          {phase === "stopping" ? "…" : "STOP"}
        </button>
      </div>
    </div>
  );
}

function Result({ outcome, results, onHome }: { outcome: Outcome; results: StageRes[]; onHome: () => void }) {
  return (
    <div className="relative flex h-full w-full flex-col items-center justify-center gap-[3vmin] text-center">
      {outcome.win && <Fireworks />}
      <div className="animate-pop text-[clamp(4rem,16vmin,11rem)] leading-none">{outcome.win ? "🎉" : "💚"}</div>
      <h2
        className={`animate-pop text-[clamp(2.4rem,10vmin,7rem)] font-black leading-none ${outcome.win ? "text-lime" : "text-white"}`}
      >
        {outcome.title}
      </h2>
      <p className="max-w-[36ch] text-[clamp(1rem,3vmin,2rem)] text-lime-soft">{outcome.detail}</p>

      <Progress results={results} stage={-1} active={false} />

      <p className="animate-pop text-[clamp(1.8rem,6vmin,4.5rem)] font-black text-lime">Thank you!</p>
      <button
        onClick={onHome}
        className="rounded-full bg-lime px-[7vmin] py-[1.8vmin] text-[clamp(1.1rem,3.4vmin,2.4rem)] font-black tracking-wide text-g900"
      >
        🏠 HOME
      </button>
    </div>
  );
}

const SPARK_COLORS = ["#FFC857", "#FFB13B", "#FF8A3D", "#FFF1B8", "#A6E22E", "#FFFFFF"];

interface Rocket {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
}
interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  color: string;
  size: number;
}

/** Fireworks: rockets rise from the bottom and burst into falling sparks. */
function Fireworks() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    let w = 0;
    let h = 0;
    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);

    const rockets: Rocket[] = [];
    const sparks: Spark[] = [];
    const pick = () => SPARK_COLORS[Math.floor(Math.random() * SPARK_COLORS.length)];

    const launch = () => {
      const x = w * (0.12 + Math.random() * 0.76);
      const peak = h * (0.12 + Math.random() * 0.3); // burst height
      rockets.push({ x, y: h, vx: (Math.random() - 0.5) * 1.5, vy: -Math.sqrt(2 * 0.12 * (h - peak)), color: pick() });
    };

    const burst = (r: Rocket) => {
      const n = 70 + Math.floor(Math.random() * 40);
      const power = Math.min(w, h) / 160;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + Math.random() * 0.2;
        const sp = power * (0.4 + Math.random() * 0.9);
        const max = 55 + Math.random() * 45;
        sparks.push({
          x: r.x,
          y: r.y,
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp,
          life: max,
          max,
          color: Math.random() < 0.7 ? r.color : pick(),
          size: 1.4 + Math.random() * 1.8,
        });
      }
    };

    let raf = 0;
    let last = performance.now();
    let nextLaunch = 0;
    launch();
    setTimeout(launch, 250);

    const frame = (t: number) => {
      const k = Math.min(3, (t - last) / 16.67); // frame-rate independent
      last = t;

      // Fade the previous frame to leave short glowing trails (keeps the canvas transparent).
      ctx.globalCompositeOperation = "destination-out";
      ctx.fillStyle = "rgba(0,0,0,0.22)";
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = "lighter";

      if (t > nextLaunch) {
        launch();
        nextLaunch = t + 450 + Math.random() * 650;
      }

      for (let i = rockets.length - 1; i >= 0; i--) {
        const r = rockets[i];
        r.x += r.vx * k;
        r.y += r.vy * k;
        r.vy += 0.12 * k;
        ctx.fillStyle = r.color;
        ctx.beginPath();
        ctx.arc(r.x, r.y, 2.4, 0, Math.PI * 2);
        ctx.fill();
        if (r.vy >= -0.5) {
          burst(r);
          rockets.splice(i, 1);
        }
      }

      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.vx *= Math.pow(0.97, k);
        s.vy = s.vy * Math.pow(0.97, k) + 0.05 * k;
        s.x += s.vx * k;
        s.y += s.vy * k;
        s.life -= k;
        if (s.life <= 0) {
          sparks.splice(i, 1);
          continue;
        }
        const fade = s.life / s.max;
        ctx.globalAlpha = fade * (0.7 + Math.random() * 0.3); // slight flicker
        ctx.fillStyle = s.color;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.size * (0.5 + fade * 0.5), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    };
  }, []);

  return <canvas ref={ref} aria-hidden className="pointer-events-none fixed inset-0 -z-10 h-full w-full" />;
}
