/**
 * Własny algorytm rekomendacji (tryb aktywny). 
 */

export interface PoolItem {
  contentId: string;
  title: string;
  channelName: string;
  /** Kategoria nadana przez badacza, spójna z kategoriami YouTube (np. "Music"). */
  category: string;
  durationSec: number;
  /** Opcjonalnie: tekst wyświetleń dokładnie tak, jak pokazuje YouTube, np. "660 tys. wyświetleń". */
  viewsLabel?: string;
  /** Opcjonalnie: wiek filmu jak na YouTube, np. "9 mies. temu". */
  ageLabel?: string;
}

export interface WatchedContent {
  contentId: string;
  category: string | null;
}

export interface Profile {
  /** Kategorie (małymi literami) filmów obejrzanych przez użytkownika. */
  categories: Set<string>;
  watchedIds: Set<string>;
}

/** Deterministyczny generator pseudolosowy (mulberry32): to samo ziarno daje ten sam ciąg. */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}


export function buildProfile(watched: WatchedContent[], pool: PoolItem[]): Profile {
  const poolIds = new Set(pool.map((p) => p.contentId));
  const categories = new Set<string>();
  for (const w of watched) {
    if (w.category && !poolIds.has(w.contentId)) categories.add(w.category.toLowerCase());
  }
  return { categories, watchedIds: new Set(watched.map((w) => w.contentId)) };
}


export function deriveSeed(baseSeed: number, sessionId: string, round: number): number {
  let h = 0x811c9dc5;
  for (const ch of `${baseSeed}:${sessionId}:${round}`) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export interface Selection {
  chosen: PoolItem[];
  candidateCount: number;
}


export function selectUnrelated(
  pool: PoolItem[],
  profileCategories: ReadonlySet<string>,
  excludeIds: ReadonlySet<string>,
  count: number,
  seed: number
): Selection {
  const candidates = pool.filter(
    (p) => !profileCategories.has(p.category.toLowerCase()) && !excludeIds.has(p.contentId)
  );
  const rng = createRng(seed);
  const shuffled = [...candidates];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return { chosen: shuffled.slice(0, Math.max(0, count)), candidateCount: candidates.length };
}
