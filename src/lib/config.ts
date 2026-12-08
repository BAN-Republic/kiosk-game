// Shared game configuration (safe to import from client and server).

export type CatKey = "hf" | "dm" | "dl";

export interface Category {
  key: CatKey;
  name: string;
  img: string;
}

export const CATS: Category[] = [
  { key: "hf", name: "HAIR FALL", img: "/images/hf.jpg" },
  { key: "dm", name: "DAMAGE", img: "/images/dm.jpg" },
  { key: "dl", name: "DULLNESS", img: "/images/dl.jpg" },
];

export const STAGE_COUNT = CATS.length;
export const STAGE_SECONDS = 10;

/** Expected crowd and hard prize cap. */
export const TOTAL_PLAYERS = 10_000;
export const PRIZES = 600;

/** 10 event days, weekends get a bigger share of the forecast crowd. */
export const DAYS = ["Fri 11", "Sat 12", "Sun 13", "Mon 14", "Tue 15", "Wed 16", "Thu 17", "Fri 18", "Sat 19", "Sun 20"];
export const WEEKEND = [false, true, true, false, false, false, false, false, true, true];
/** % of crowd per day; sums to 100. */
export const FORECAST = [8, 15, 15, 6, 6, 6, 7, 9, 14, 14];
/** Prize quota per day derived from the forecast share. */
export const QUOTA = FORECAST.map((s) => Math.round((PRIZES * s) / 100));

/** Upper bound for overall win probability under the adaptive controller. */
export const P_MAX = 0.5;

/** Seconds the result screen stays before returning to the attract screen. */
export const RESULT_SECONDS = 12;
