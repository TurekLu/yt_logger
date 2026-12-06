import raw from "./pool.json";
import type { PoolItem } from "./algorithm";


const KNOWN_CATEGORIES = new Set([
  "film & animation",
  "autos & vehicles",
  "music",
  "pets & animals",
  "sports",
  "travel & events",
  "gaming",
  "people & blogs",
  "comedy",
  "entertainment",
  "news & politics",
  "howto & style",
  "education",
  "science & technology",
  "nonprofits & activism"
]);

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

export interface PoolIssue {
  /** Numer pozycji w pliku, od 0 (-1 = problem z całym plikiem). */
  index: number;
  /** Stały komunikat (nigdy tekst z pliku, bo trafia do popupu). */
  problem: string;
  /** true = pozycja pominięta; false = ostrzeżenie (pozycja zostaje). */
  fatal: boolean;
}

export function validatePool(input: unknown): { valid: PoolItem[]; issues: PoolIssue[] } {
  const valid: PoolItem[] = [];
  const issues: PoolIssue[] = [];
  if (!Array.isArray(input)) {
    return { valid, issues: [{ index: -1, problem: "items nie jest listą", fatal: true }] };
  }

  const seen = new Set<string>();
  const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

  input.forEach((entry, index) => {
    const e = (entry ?? {}) as Record<string, unknown>;
    const contentId = text(e.contentId);
    const title = text(e.title);
    const channelName = text(e.channelName);
    const category = text(e.category);
    const durationSec = typeof e.durationSec === "number" ? e.durationSec : NaN;

    let problem: string | null = null;
    if (!VIDEO_ID.test(contentId)) problem = "zły contentId";
    else if (seen.has(contentId)) problem = "duplikat";
    else if (!title) problem = "brak tytułu";
    else if (!channelName) problem = "brak kanału";
    else if (!category) problem = "brak kategorii";
    else if (!Number.isFinite(durationSec) || durationSec <= 0) problem = "zła długość";
    if (problem) {
      issues.push({ index, problem, fatal: true });
      return;
    }

    seen.add(contentId);
  
    if (!KNOWN_CATEGORIES.has(category.toLowerCase())) {
      issues.push({ index, problem: "nieznana kategoria", fatal: false });
    }
    const viewsLabel = text(e.viewsLabel);
    const ageLabel = text(e.ageLabel);
    valid.push({
      contentId,
      title,
      channelName,
      category,
      durationSec: Math.round(durationSec),
      ...(viewsLabel ? { viewsLabel } : {}),
      ...(ageLabel ? { ageLabel } : {})
    });
  });

  return { valid, issues };
}

const loaded = validatePool((raw as { items: unknown }).items);
export const POOL: PoolItem[] = loaded.valid;
export const POOL_ISSUES: PoolIssue[] = loaded.issues;
