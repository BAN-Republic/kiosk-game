"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { DAYS, FORECAST, PRIZES, STAGE_COUNT, TOTAL_PLAYERS, WEEKEND } from "@/lib/config";
import { getKioskId, setKioskId } from "@/lib/client";
import type { AdminView, Settings } from "@/lib/types";

const pct = (v: number, d = 1) => `${(v * 100).toFixed(d)}%`;
const fmt = (n: number) => n.toLocaleString("en-US");

export default function AdminPanel() {
  const [pin, setPin] = useState("");
  const [authed, setAuthed] = useState(false);
  const [view, setView] = useState<AdminView | null>(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [kiosk, setKiosk] = useState("");
  const [confirmReset, setConfirmReset] = useState("");
  const [draft, setDraft] = useState<Settings | null>(null);

  useEffect(() => setKiosk(getKioskId()), []);

  const load = useCallback(
    async (p = pin) => {
      const res = await fetch("/api/admin", { headers: { "x-admin-pin": p }, cache: "no-store" });
      if (!res.ok) throw new Error(res.status === 401 ? "Wrong PIN" : `HTTP ${res.status}`);
      const v = (await res.json()) as AdminView;
      setView(v);
      setDraft((d) => d ?? v.settings);
      return v;
    },
    [pin],
  );

  useEffect(() => {
    if (!authed) return;
    const t = setInterval(() => void load().catch(() => {}), 5000);
    return () => clearInterval(t);
  }, [authed, load]);

  const login = async () => {
    setErr("");
    try {
      await load(pin);
      setAuthed(true);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const post = async (payload: unknown, ok: string) => {
    setErr("");
    setMsg("");
    const res = await fetch("/api/admin", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-admin-pin": pin },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return setErr(data.error ?? `HTTP ${res.status}`);
    setView(data as AdminView);
    setDraft((data as AdminView).settings);
    setMsg(ok);
  };

  if (!authed) {
    return (
      <main className="grid min-h-dvh place-items-center bg-g800 p-6 text-white">
        <div className="w-full max-w-sm rounded-3xl bg-g900 p-8 ring-2 ring-lime">
          <h1 className="text-2xl font-black">Staff access</h1>
          <p className="mt-1 text-sm text-lime-soft">Enter the admin PIN.</p>
          <div className="mt-5 rounded-xl bg-reel px-4 py-3 text-center font-mono text-3xl tracking-[.4em]">
            {pin.replace(/./g, "•") || <span className="text-white/30">····</span>}
          </div>
          <div className="mt-4 grid grid-cols-3 gap-3">
            {["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "OK"].map((k) => (
              <button
                key={k}
                onClick={() => (k === "C" ? setPin("") : k === "OK" ? void login() : setPin((p) => (p + k).slice(0, 8)))}
                className={`h-16 rounded-2xl text-2xl font-bold ${k === "OK" ? "bg-lime text-g900" : "bg-g700 active:bg-g600"}`}
              >
                {k}
              </button>
            ))}
          </div>
          {err && <p className="mt-3 text-center font-bold text-[#FFB3B0]">{err}</p>}
          <Link href="/" className="mt-5 block text-center text-sm text-lime-soft underline">
            ← Back to game
          </Link>
        </div>
      </main>
    );
  }

  if (!view || !draft) return null;
  const totalPlays = view.plays.reduce((a, b) => a + b, 0);
  const totalWins = view.winners.reduce((a, b) => a + b, 0);

  return (
    <main className="min-h-dvh bg-mint text-ink">
      <header className="bg-g800 px-5 py-5 text-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs font-bold tracking-[.14em] text-lime">STAFF CONSOLE</div>
            <h1 className="text-2xl font-black">Hair Challenge · Kiosk engine</h1>
            <p className="text-sm text-lime-soft">
              Storage: {view.storage === "redis" ? "Upstash Redis (shared, cloud)" : "local file on this server"}
            </p>
          </div>
          <Link href="/" className="rounded-full bg-lime px-5 py-2.5 font-bold text-g900">
            ▶ Back to game
          </Link>
        </div>
      </header>

      <div className="mx-auto max-w-6xl space-y-5 px-5 py-6">
        {(err || msg) && (
          <div className={`rounded-xl px-4 py-3 font-semibold ${err ? "bg-bad text-white" : "bg-lime-soft text-g800"}`}>
            {err || msg}
          </div>
        )}

        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Kpi big={fmt(view.prizesLeft)} label={`prizes left of ${PRIZES}`} good />
          <Kpi big={fmt(totalPlays)} label={`plays so far (forecast ${fmt(TOTAL_PLAYERS)})`} />
          <Kpi big={fmt(totalWins)} label={`winners · ${totalPlays ? pct(totalWins / totalPlays) : "–"} win rate`} />
          <Kpi
            big={`${pct(view.currentP)} / ${pct(view.currentStageP)}`}
            label={`current p(win) / p(stage) · ${view.dayLabel}${view.inEvent ? "" : " (outside event dates)"}`}
          />
        </div>

        <div className="grid gap-5 lg:grid-cols-2">
          <Panel title="Engine settings">
            <div className="space-y-4">
              <Field label="Kiosk on/off">
                <Toggle
                  on={draft.enabled}
                  labels={["Paused", "Live"]}
                  onChange={(v) => setDraft({ ...draft, enabled: v })}
                />
              </Field>
              <Field label="Probability mode">
                <div className="flex gap-2">
                  {(["adaptive", "fixed"] as const).map((m) => (
                    <button
                      key={m}
                      onClick={() => setDraft({ ...draft, mode: m })}
                      className={`rounded-full px-4 py-2 font-bold capitalize ${draft.mode === m ? "bg-g800 text-white" : "bg-white ring-1 ring-line"}`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </Field>
              {draft.mode === "fixed" && (
                <Field label={`Per-stage chance: ${pct(draft.fixedStageP)} → overall ${pct(Math.pow(draft.fixedStageP, STAGE_COUNT))}`}>
                  <input
                    type="range"
                    min={5}
                    max={95}
                    step={0.1}
                    value={draft.fixedStageP * 100}
                    onChange={(e) => setDraft({ ...draft, fixedStageP: +e.target.value / 100 })}
                    className="w-full accent-g600"
                  />
                </Field>
              )}
              <div className="grid grid-cols-3 gap-3">
                <Field label="Event start (day 1)">
                  <input
                    type="date"
                    value={draft.eventStart}
                    onChange={(e) => setDraft({ ...draft, eventStart: e.target.value })}
                    className="w-full rounded-lg border border-line bg-white px-2 py-1.5"
                  />
                </Field>
                <Field label="Opens (hour)">
                  <input
                    type="number"
                    min={0}
                    max={23}
                    value={draft.openHour}
                    onChange={(e) => setDraft({ ...draft, openHour: +e.target.value })}
                    className="w-full rounded-lg border border-line bg-white px-2 py-1.5"
                  />
                </Field>
                <Field label="Closes (hour)">
                  <input
                    type="number"
                    min={1}
                    max={24}
                    value={draft.closeHour}
                    onChange={(e) => setDraft({ ...draft, closeHour: +e.target.value })}
                    className="w-full rounded-lg border border-line bg-white px-2 py-1.5"
                  />
                </Field>
              </div>
              <Field label={`Venue time zone (IANA name, e.g. Asia/Colombo) · venue time now: ${view.venueNow}`}>
                <input
                  value={draft.timeZone}
                  onChange={(e) => setDraft({ ...draft, timeZone: e.target.value })}
                  className="w-full rounded-lg border border-line bg-white px-3 py-1.5"
                />
              </Field>
              <button
                onClick={() => void post({ action: "settings", settings: draft }, "Settings saved.")}
                className="rounded-full bg-g800 px-6 py-2.5 font-bold text-white"
              >
                Save settings
              </button>
              <p className="text-sm text-muted">
                Adaptive: p(t) = clamp(Q<sub>rem</sub> / N̂<sub>rem</sub>, 0, 0.5), p(stage) = p<sup>1/3</sup>. Unused
                daily quota rolls over; the shared counter never passes {PRIZES}.
              </p>
            </div>
          </Panel>

          <Panel title="This device">
            <div className="space-y-4">
              <Field label="Kiosk ID (stored on this screen, sent with each play)">
                <div className="flex gap-2">
                  <input
                    value={kiosk}
                    onChange={(e) => setKiosk(e.target.value.slice(0, 40))}
                    className="flex-1 rounded-lg border border-line bg-white px-3 py-2"
                  />
                  <button
                    onClick={() => {
                      setKioskId(kiosk);
                      setMsg(`Kiosk ID set to ${kiosk}.`);
                    }}
                    className="rounded-full bg-g800 px-4 font-bold text-white"
                  >
                    Save
                  </button>
                </div>
              </Field>
              <div className="rounded-xl border-2 border-dashed border-bad/50 p-4">
                <h3 className="font-bold text-bad">Reset all counters</h3>
                <p className="text-sm text-muted">
                  Clears every play, winner and prize code and restores {PRIZES} prizes. Type RESET to enable.
                </p>
                <div className="mt-2 flex gap-2">
                  <input
                    value={confirmReset}
                    onChange={(e) => setConfirmReset(e.target.value)}
                    placeholder="RESET"
                    className="flex-1 rounded-lg border border-line bg-white px-3 py-2"
                  />
                  <button
                    disabled={confirmReset !== "RESET"}
                    onClick={() => {
                      void post({ action: "reset", confirm: "RESET" }, "All counters reset.");
                      setConfirmReset("");
                    }}
                    className="rounded-full bg-bad px-4 font-bold text-white disabled:opacity-40"
                  >
                    Reset
                  </button>
                </div>
              </div>
            </div>
          </Panel>
        </div>

        <Panel title="Daily quota and live results">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wider text-muted">
                  <th className="py-2">Day</th>
                  <th className="text-right">Forecast</th>
                  <th className="text-right">Plays</th>
                  {Array.from({ length: STAGE_COUNT }, (_, s) => (
                    <th key={s} className="text-right">
                      Stage {s + 1} clears
                    </th>
                  ))}
                  <th className="text-right">Quota</th>
                  <th className="text-right">Winners</th>
                </tr>
              </thead>
              <tbody>
                {DAYS.map((d, i) => (
                  <tr
                    key={d}
                    className={`border-t border-line ${i === view.dayIndex ? "bg-lime-soft font-semibold" : WEEKEND[i] ? "bg-mint" : ""}`}
                  >
                    <td className="py-2">
                      {d}
                      {WEEKEND[i] && <b className="ml-2 text-[10px] text-g600">WEEKEND</b>}
                      {i === view.dayIndex && <b className="ml-2 text-[10px] text-g800">TODAY</b>}
                    </td>
                    <td className="text-right tabular-nums">{fmt((TOTAL_PLAYERS * FORECAST[i]) / 100)}</td>
                    <td className="text-right tabular-nums">{fmt(view.plays[i])}</td>
                    {view.clears[i].map((c, s) => (
                      <td key={s} className="text-right tabular-nums">
                        {fmt(c)}
                      </td>
                    ))}
                    <td className="text-right tabular-nums">{view.quota[i]}</td>
                    <td className="text-right font-bold tabular-nums text-g600">{view.winners[i]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel title="Recent prize codes (verify at the counter)">
          {view.recentWinners.length === 0 ? (
            <p className="text-muted">No winners yet.</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {view.recentWinners.map((w) => (
                <div key={w.code + w.at} className="flex items-center justify-between rounded-xl bg-mint px-3 py-2">
                  <b className="font-mono text-lg tracking-widest text-g800">{w.code}</b>
                  <span className="text-right text-xs text-muted">
                    {w.kioskId}
                    <br />
                    {new Date(w.at).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>
    </main>
  );
}

function Kpi({ big, label, good }: { big: string; label: string; good?: boolean }) {
  return (
    <div className="rounded-2xl border border-line bg-white p-4">
      <b className={`block text-2xl tabular-nums ${good ? "text-g600" : "text-g800"}`}>{big}</b>
      <small className="text-muted">{label}</small>
    </div>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-line bg-white p-5">
      <h2 className="mb-3 text-lg font-bold text-g800">{title}</h2>
      {children}
    </section>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm text-muted">{label}</span>
      {children}
    </label>
  );
}

function Toggle({ on, labels, onChange }: { on: boolean; labels: [string, string]; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      onClick={() => onChange(!on)}
      className={`rounded-full px-5 py-2 font-bold ${on ? "bg-lime text-g900" : "bg-bad text-white"}`}
    >
      {on ? labels[1] : labels[0]}
    </button>
  );
}
