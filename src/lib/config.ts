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
/** Seconds the result screen stays before returning to the start screen. */
export const RESULT_SECONDS = 12;

/** Defaults the organiser can change on the staff screen. */
export const DEFAULT_WIN_RATE = 0.06; // 6% of players win (≈39.1% per stage)
export const DEFAULT_PRIZE_LIMIT = 600;

/** Staff screen PIN. Set NEXT_PUBLIC_ADMIN_PIN in Vercel to change it. */
export const ADMIN_PIN = process.env.NEXT_PUBLIC_ADMIN_PIN || "1234";
