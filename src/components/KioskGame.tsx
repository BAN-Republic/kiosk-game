"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Reel, { type ReelHandle } from "./Reel";
import { CATS, RESULT_SECONDS, STAGE_COUNT, STAGE_SECONDS } from "@/lib/config";
import { api, getKioskId, sfx } from "@/lib/client";
import type { StopResponse } from "@/lib/types";

type Phase = "attract" | "starting" | "playing" | "stopping" | "between" | "result" | "error" | "paused";
type StageRes = "ok" | "no" | undefined;

interface Outcome {
  win: boolean;
  title: string;
  detail: string;
  code?: string;
}

export default function KioskGame() {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("attract");
  const [stage, setStage] = useState(0);
  const [results, setResults] = useState<StageRes[]>([]);
  const [timeLeft, setTimeLeft] = useState(STAGE_SECONDS);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [countdown, setCountdown] = useState(RESULT_SECONDS);
  const [prizesLeft, setPrizesLeft] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [stageFlash, setStageFlash] = useState<"won" | "lost" | null>(null);

  const reel = useRef<ReelHandle>(null);
  const phaseRef = useRef<Phase>("attract");
  const playId = useRef<string>("");
  const deadline = useRef(0);
  const lastTick = useRef(99);

  const go = useCallback((p: Phase) => {
    phaseRef.current = p;
    setPhase(p);
  }, []);

  /* ---------- status polling (prizes left / paused) ---------- */
  const refreshStatus = useCallback(async () => {
    try {
      const s = await api.status();
      setPrizesLeft(s.prizesLeft);
      if (!s.enabled && phaseRef.current === "attract") go("paused");
      if (s.enabled && (phaseRef.current === "paused" || phaseRef.current === "error")) go("attract");
    } catch {
      if (phaseRef.current === "attract") {
        setErrorMsg("Connecting to game server…");
        go("error");
      }
    }
  }, [go]);

  useEffect(() => {
    void refreshStatus();
    const t = setInterval(() => {
      if (["attract", "paused", "error"].includes(phaseRef.current)) void refreshStatus();
    }, 8000);
    return () => clearInterval(t);
  }, [refreshStatus]);

  /* ---------- keep the kiosk screen awake ---------- */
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

  /* ---------- finish ---------- */
  const finish = useCallback(
    (o: Outcome) => {
      setOutcome(o);
      setCountdown(RESULT_SECONDS);
      go("result");
      if (o.win) sfx.win();
      else sfx.lose();
      void refreshStatus();
    },
    [go, refreshStatus],
  );

  const failNetwork = useCallback(() => {
    setErrorMsg("Connection lost. Please try again in a moment.");
    go("error");
  }, [go]);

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

  const resolveStop = useCallback(
    async (res: StopResponse) => {
      await reel.current?.stopOn(res.landOn);
      const i = res.stage;
      setResults((r) => {
        const n = [...r];
        n[i] = res.win ? "ok" : "no";
        return n;
      });
      setStageFlash(res.win ? "won" : "lost");

      if (!res.win) {
        const title = res.reason === "timeout" || res.reason === "late" ? "Time up!" : "So close!";
        const detail =
          res.reason === "timeout" || res.reason === "late"
            ? `The timer ran out on Stage ${i + 1}.`
            : `Stage ${i + 1} landed on the wrong image.`;
        setTimeout(() => finish({ win: false, title, detail }), 900);
        return;
      }
      if (!res.finished) {
        sfx.clear();
        go("between");
        setTimeout(() => {
          if (phaseRef.current === "between") beginStage(i + 1);
        }, 1600);
        return;
      }
      if (res.prize) {
        setTimeout(
          () =>
            finish({
              win: true,
              title: "WINNER!",
              detail: "All 3 stages matched. Show this code at the counter to claim your free hair spa treat.",
              code: res.prize!.code,
            }),
          700,
        );
      } else {
        setTimeout(
          () =>
            finish({
              win: false,
              title: "Great play!",
              detail: "You matched all 3 stages, but today's prizes have all been claimed. Thank you for playing!",
            }),
          700,
        );
      }
    },
    [beginStage, finish, go],
  );

  const onTimeout = useCallback(async () => {
    go("stopping");
    try {
      const res = await api.timeout(playId.current, stage);
      await resolveStop(res);
    } catch {
      failNetwork();
    }
  }, [go, stage, resolveStop, failNetwork]);

  const onStop = useCallback(async () => {
    if (phaseRef.current !== "playing") return;
    sfx.tap();
    go("stopping");
    try {
      const res = await api.stop(playId.current, stage);
      await resolveStop(res);
    } catch {
      failNetwork();
    }
  }, [go, stage, resolveStop, failNetwork]);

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
      if (left <= 0 && phaseRef.current === "playing") void onTimeout();
    }, 100);
    return () => clearInterval(t);
  }, [phase, onTimeout]);

  /* ---------- result countdown → back to attract ---------- */
  const toAttract = useCallback(() => {
    setOutcome(null);
    setResults([]);
    setStage(0);
    setStageFlash(null);
    go("attract");
    void refreshStatus();
  }, [go, refreshStatus]);

  useEffect(() => {
    if (phase !== "result" && phase !== "error") return;
    const secs = phase === "error" ? 6 : RESULT_SECONDS;
    setCountdown(secs);
    const t = setInterval(() => {
      setCountdown((c) => {
        if (c <= 1) {
          clearInterval(t);
          if (phaseRef.current === "result" || phaseRef.current === "error") setTimeout(toAttract, 0);
          return 0;
        }
        return c - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [phase, toAttract]);

  /* ---------- start ---------- */
  const startGame = useCallback(async () => {
    if (phaseRef.current !== "attract") return;
    sfx.tap();
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen?.().catch(() => {});
    } catch {}
    go("starting");
    setResults([]);
    setOutcome(null);
    try {
      const s = await api.start(getKioskId());
      playId.current = s.playId;
      setPrizesLeft(s.prizesLeft);
      beginStage(0);
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (status === 503) go("paused");
      else failNetwork();
    }
  }, [go, beginStage, failNetwork]);

  /* ---------- hidden admin hotspot: 5 taps in the top-left corner ---------- */
  const taps = useRef<number[]>([]);
  const onSecretTap = () => {
    const now = Date.now();
    taps.current = [...taps.current.filter((t) => now - t < 2500), now];
    if (taps.current.length >= 5) {
      taps.current = [];
      router.push("/admin");
    }
  };

  const inPlay = phase === "playing" || phase === "stopping" || phase === "between" || phase === "starting";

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
        {phase === "attract" && <Attract onStart={startGame} soldOut={prizesLeft === 0} />}
        {phase === "paused" && (
          <Notice icon="⏸" title="Game paused" text="This kiosk will be back shortly. Please ask our staff for help." />
        )}
        {phase === "error" && (
          <Notice icon="📡" title="Please wait" text={errorMsg} foot={`Retrying in ${countdown}s`} />
        )}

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
          <Result outcome={outcome} results={results} countdown={countdown} onDone={toAttract} />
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
    phase === "starting"
      ? "GET READY…"
      : phase === "between"
        ? `STAGE ${stage + 1} CLEARED! NEXT STAGE…`
        : `STAGE ${stage + 1} OF ${STAGE_COUNT} · STOP ON ${cat.name}`;

  return (
    <div className="flex h-full w-full max-w-[min(100%,110vmin)] flex-col gap-[2vmin]">
      <div className="flex items-center justify-between gap-[2vmin]">
        <TimerRing left={phase === "starting" ? STAGE_SECONDS : timeLeft} />
        <div
          className={`flex-1 rounded-full border-2 border-lime bg-g900 px-[2.5vmin] py-[1.4vmin] text-center text-[clamp(.85rem,2.4vmin,1.7rem)] font-extrabold tracking-[.08em] ${phase === "between" ? "text-lime" : ""}`}
        >
          {instr}
        </div>
      </div>

      <Progress results={results} stage={stage} active={phase !== "starting"} />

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
          {phase !== "starting" && <Reel key={stage} ref={reelRef} initial="spin" />}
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

function Result({
  outcome,
  results,
  countdown,
  onDone,
}: {
  outcome: Outcome;
  results: StageRes[];
  countdown: number;
  onDone: () => void;
}) {
  return (
    <div className="relative flex h-full w-full flex-col items-center justify-center gap-[3vmin] text-center">
      {outcome.win && <Confetti />}
      <div className="animate-pop text-[clamp(4rem,16vmin,11rem)] leading-none">{outcome.win ? "🎉" : "💚"}</div>
      <h2
        className={`animate-pop text-[clamp(2.4rem,10vmin,7rem)] font-black leading-none ${outcome.win ? "text-lime" : "text-white"}`}
      >
        {outcome.title}
      </h2>
      <p className="max-w-[36ch] text-[clamp(1rem,3vmin,2rem)] text-lime-soft">{outcome.detail}</p>

      {outcome.code && (
        <div className="animate-pop rounded-3xl border-4 border-dashed border-lime bg-g900 px-[6vmin] py-[3vmin]">
          <small className="block text-[clamp(.8rem,2vmin,1.3rem)] font-bold tracking-[.16em] text-lime-soft">
            YOUR PRIZE CODE
          </small>
          <b className="font-mono text-[clamp(2.6rem,10vmin,7rem)] tracking-[.18em] text-lime">{outcome.code}</b>
        </div>
      )}

      <Progress results={results} stage={-1} active={false} />

      <button
        onClick={onDone}
        className="rounded-full bg-lime px-[6vmin] py-[1.8vmin] text-[clamp(1.1rem,3.4vmin,2.4rem)] font-black text-g900"
      >
        {outcome.win ? "DONE" : "PLAY AGAIN"} <span className="opacity-60">({countdown})</span>
      </button>
    </div>
  );
}

function Notice({ icon, title, text, foot }: { icon: string; title: string; text: string; foot?: string }) {
  return (
    <div className="flex flex-col items-center gap-[2.5vmin] text-center animate-pop">
      <div className="text-[clamp(3rem,12vmin,8rem)]">{icon}</div>
      <h2 className="text-[clamp(2rem,7vmin,5rem)] font-black">{title}</h2>
      <p className="max-w-[36ch] text-[clamp(1rem,2.8vmin,1.8rem)] text-lime-soft">{text}</p>
      {foot && <p className="text-[clamp(.8rem,2vmin,1.2rem)] text-lime-soft/70">{foot}</p>}
    </div>
  );
}

const CONFETTI_COLORS = ["#A6E22E", "#D9F2B4", "#FFFFFF", "#FFC857", "#3E9B45"];
function Confetti() {
  const [pieces] = useState(() =>
    Array.from({ length: 70 }, (_, i) => ({
      left: Math.random() * 100,
      size: 8 + Math.random() * 10,
      color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
      dur: 2.4 + Math.random() * 2.2,
      delay: -Math.random() * 4,
      drift: (Math.random() - 0.5) * 30,
      round: Math.random() > 0.6,
    })),
  );
  return (
    <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
      {pieces.map((p, i) => (
        <span
          key={i}
          className="absolute top-0 animate-confetti"
          style={
            {
              left: `${p.left}%`,
              width: p.size,
              height: p.size * (p.round ? 1 : 0.45),
              background: p.color,
              borderRadius: p.round ? "50%" : 2,
              "--dur": `${p.dur}s`,
              "--delay": `${p.delay}s`,
              "--drift": `${p.drift}vw`,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
}
