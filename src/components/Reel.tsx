"use client";

import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { CATS, type CatKey } from "@/lib/config";

const SEQ_LEN = 36;
const FAST = 8.5; // tiles per second while playing
const SLOW = 1.2; // tiles per second on the attract screen
const IMG: Record<CatKey, string> = Object.fromEntries(CATS.map((c) => [c.key, c.img])) as Record<CatKey, string>;

export interface ReelHandle {
  spin(): void;
  idle(): void;
  /** Decelerate and land with one full `key` image centred in the window. */
  stopOn(key: CatKey): Promise<void>;
}

function makeSeq(): CatKey[] {
  const seq: CatKey[] = [];
  for (let k = 0; k < SEQ_LEN; k++) {
    let pick: CatKey;
    do pick = CATS[Math.floor(Math.random() * CATS.length)].key;
    while (k > 0 && pick === seq[k - 1]);
    seq.push(pick);
  }
  // Ensure the wrap-around seam has no adjacent duplicate either.
  if (seq[0] === seq[SEQ_LEN - 1]) seq[SEQ_LEN - 1] = CATS.find((c) => c.key !== seq[0] && c.key !== seq[SEQ_LEN - 2])!.key;
  return seq;
}

export default function Reel({ ref, initial = "idle" }: { ref?: Ref<ReelHandle>; initial?: "idle" | "spin" }) {
  const [seq, setSeq] = useState<CatKey[] | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const [tileW, setTileW] = useState(200);
  const [fast, setFast] = useState(initial === "spin");

  const pos = useRef(0); // in tiles, 0..SEQ_LEN
  const speed = useRef(initial === "spin" ? FAST : SLOW);
  const easing = useRef<null | { from: number; to: number; t0: number; dur: number; done: () => void }>(null);
  const seqRef = useRef<CatKey[]>([]);
  const tileWRef = useRef(tileW);

  // Random sequence is generated on the client only (avoids hydration mismatch).
  useEffect(() => {
    const s = makeSeq();
    seqRef.current = s;
    pos.current = Math.random() * SEQ_LEN;
    setSeq(s);
  }, []);

  // Tile width follows reel height so the reel scales on any kiosk screen.
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      // Keep ~2–3 neighbours visible on each side so it reads as a moving reel.
      const w = Math.round(Math.min(el.clientHeight * 1.3, el.clientWidth * 0.36));
      tileWRef.current = w;
      setTileW(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let raf = 0;
    let last = 0;
    const frame = (t: number) => {
      const dt = last ? Math.min(0.05, (t - last) / 1000) : 0.016;
      last = t;
      const e = easing.current;
      if (e) {
        const k = Math.min(1, (t - e.t0) / e.dur);
        const eased = 1 - Math.pow(1 - k, 3);
        pos.current = e.from + (e.to - e.from) * eased;
        if (k >= 1) {
          easing.current = null;
          speed.current = 0;
          e.done();
        }
      } else {
        pos.current += speed.current * dt;
      }
      pos.current = ((pos.current % SEQ_LEN) + SEQ_LEN) % SEQ_LEN;
      const box = boxRef.current, track = trackRef.current;
      if (box && track) {
        const w = tileWRef.current;
        // Track renders the sequence 3×; offset by one copy so tiles exist on both sides.
        const x = box.clientWidth / 2 - w / 2 - (pos.current + SEQ_LEN) * w;
        track.style.transform = `translate3d(${x}px,0,0)`;
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  useImperativeHandle(ref, () => ({
    spin() {
      easing.current = null;
      speed.current = FAST;
      setFast(true);
    },
    idle() {
      easing.current = null;
      speed.current = SLOW;
      setFast(false);
    },
    stopOn(key) {
      return new Promise<void>((resolve) => {
        const s = seqRef.current;
        const from = pos.current;
        // Search forward (at least 2 tiles ahead) so the reel visibly decelerates.
        let idx = Math.ceil(from) + 2;
        for (let i = 0; i < SEQ_LEN && s[((idx % SEQ_LEN) + SEQ_LEN) % SEQ_LEN] !== key; i++) idx++;
        easing.current = {
          from,
          to: idx,
          t0: performance.now(),
          dur: 650 + (idx - from) * 90,
          done: () => {
            setFast(false);
            resolve();
          },
        };
      });
    },
  }));

  const tiles = seq ? [...seq, ...seq, ...seq] : [];

  return (
    <div
      ref={boxRef}
      className={`relative h-full w-full overflow-hidden rounded-2xl bg-reel ${fast ? "reel-blur" : ""}`}
    >
      <div ref={trackRef} className="reel-track absolute inset-y-0 left-0 flex will-change-transform">
        {tiles.map((k, i) => (
          <div key={i} className="h-full shrink-0 p-1" style={{ width: tileW }}>
            <div className="h-full w-full rounded-xl bg-cover bg-center" style={{ backgroundImage: `url(${IMG[k]})` }} />
          </div>
        ))}
      </div>
      {/* Centre window with darkened surroundings */}
      <div
        className="pointer-events-none absolute inset-y-0 left-1/2 rounded-2xl border-[5px] border-lime shadow-[0_0_0_9999px_rgba(0,0,0,0.42)]"
        style={{ width: tileW, marginLeft: -tileW / 2 }}
      />
      <div className="pointer-events-none absolute left-1/2 top-0 -translate-x-1/2 border-x-[14px] border-t-[14px] border-x-transparent border-t-lime" />
      <div className="pointer-events-none absolute bottom-0 left-1/2 -translate-x-1/2 border-x-[14px] border-b-[14px] border-x-transparent border-b-lime" />
    </div>
  );
}
