"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ADMIN_PIN, STAGE_COUNT } from "@/lib/config";
import { loadSettings, loadStats, resetStats, saveSettings, stageChance, type Settings, type Stats } from "@/lib/game";

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

export default function AdminPanel() {
  const [pin, setPin] = useState("");
  const [authed, setAuthed] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [settings, setSettings] = useState<Settings | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [confirmReset, setConfirmReset] = useState("");

  useEffect(() => {
    setSettings(loadSettings());
    setStats(loadStats());
  }, []);

  if (!authed) {
    const login = () => (pin === ADMIN_PIN ? setAuthed(true) : (setErr("Wrong PIN"), setPin("")));
    return (
      <main className="grid min-h-dvh place-items-center bg-g800 p-6 text-white">
        <div className="w-full max-w-sm rounded-3xl bg-g900 p-8 ring-2 ring-lime">
          <h1 className="text-2xl font-black">Staff access</h1>
          <p className="mt-1 text-sm text-lime-soft">Enter the staff PIN.</p>
          <div className="mt-5 rounded-xl bg-reel px-4 py-3 text-center font-mono text-3xl tracking-[.4em]">
            {pin.replace(/./g, "•") || <span className="text-white/30">····</span>}
          </div>
          <div className="mt-4 grid grid-cols-3 gap-3">
            {["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "OK"].map((k) => (
              <button
                key={k}
                onClick={() => (k === "C" ? setPin("") : k === "OK" ? login() : setPin((p) => (p + k).slice(0, 8)))}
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

  if (!settings || !stats) return null;
  const left = Math.max(0, settings.prizeLimit - stats.winners);

  return (
    <main className="min-h-dvh bg-mint text-ink">
      <header className="bg-g800 px-5 py-5 text-white">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs font-bold tracking-[.14em] text-lime">STAFF · THIS KIOSK</div>
            <h1 className="text-2xl font-black">Hair Challenge settings</h1>
          </div>
          <Link href="/" className="rounded-full bg-lime px-5 py-2.5 font-bold text-g900">
            ▶ Back to game
          </Link>
        </div>
      </header>

      <div className="mx-auto max-w-3xl space-y-5 px-5 py-6">
        {msg && <div className="rounded-xl bg-lime-soft px-4 py-3 font-semibold text-g800">{msg}</div>}

        <div className="grid grid-cols-3 gap-3">
          <Kpi big={String(stats.plays)} label="plays" />
          <Kpi big={String(stats.winners)} label="winners" />
          <Kpi big={String(left)} label={`prizes left of ${settings.prizeLimit}`} />
        </div>

        <Panel title="Game settings">
          <div className="space-y-5">
            <label className="block">
              <span className="mb-1 block text-sm text-muted">
                Win rate: <b className="text-ink">{pct(settings.winRate)}</b> of players win (each stage{" "}
                {pct(stageChance(settings))}, {STAGE_COUNT} stages)
              </span>
              <input
                type="range"
                min={0.5}
                max={50}
                step={0.5}
                value={settings.winRate * 100}
                onChange={(e) => setSettings({ ...settings, winRate: +e.target.value / 100 })}
                className="w-full accent-g600"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm text-muted">
                Prize limit for this kiosk (for example, 600 prizes ÷ number of kiosks)
              </span>
              <input
                type="number"
                min={0}
                value={settings.prizeLimit}
                onChange={(e) => setSettings({ ...settings, prizeLimit: Math.max(0, Math.floor(+e.target.value || 0)) })}
                className="w-40 rounded-lg border border-line bg-white px-3 py-2"
              />
            </label>
            <button
              onClick={() => {
                saveSettings(settings);
                setMsg("Settings saved.");
              }}
              className="rounded-full bg-g800 px-6 py-2.5 font-bold text-white"
            >
              Save settings
            </button>
          </div>
        </Panel>

        <Panel title="Prize codes (check at the counter)">
          {stats.codes.length === 0 ? (
            <p className="text-muted">No winners yet.</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {[...stats.codes].reverse().map((c) => (
                <div key={c.code + c.at} className="flex items-center justify-between rounded-xl bg-mint px-3 py-2">
                  <b className="font-mono text-lg tracking-widest text-g800">{c.code}</b>
                  <span className="text-xs text-muted">{new Date(c.at).toLocaleString()}</span>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel title="Reset counters">
          <p className="text-sm text-muted">
            Clears plays, winners and prize codes on this kiosk. Settings are kept. Type RESET to enable.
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
                resetStats();
                setStats(loadStats());
                setConfirmReset("");
                setMsg("Counters reset.");
              }}
              className="rounded-full bg-bad px-5 font-bold text-white disabled:opacity-40"
            >
              Reset
            </button>
          </div>
        </Panel>
      </div>
    </main>
  );
}

function Kpi({ big, label }: { big: string; label: string }) {
  return (
    <div className="rounded-2xl border border-line bg-white p-4">
      <b className="block text-2xl tabular-nums text-g800">{big}</b>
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
