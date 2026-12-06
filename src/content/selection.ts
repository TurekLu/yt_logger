
const PENDING_TTL_MS = 15000; // po tym czasie kliknięcie uznajemy za niezwiązane z oglądaniem
const STORAGE_KEY = "rcl_pending_selection";

interface Pending {
  contentId: string;
  impressionId: string | null;
  at: number;
}

let pending: Pending | null = null;
let active: { contentId: string; impressionId: string | null } | null = null;

export function setPendingSelection(contentId: string, impressionId: string | null): void {
  pending = { contentId, impressionId, at: Date.now() };
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(pending));
  } catch {
    // brak dostępu do sessionStorage: zostaje sama pamięć skryptu
  }
}

function readPending(): Pending | null {
  if (pending) return pending;
  try {
    const parsed = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "null") as Pending | null;
    return parsed && typeof parsed.contentId === "string" && typeof parsed.at === "number"
      ? parsed
      : null;
  } catch {
    return null;
  }
}


export function activateWatch(contentId: string): string | null {
  const p = readPending();
  const fromClick =
    p && p.contentId === contentId && Date.now() - p.at < PENDING_TTL_MS ? p.impressionId : null;
  pending = null;
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // jak wyżej
  }
  active = { contentId, impressionId: fromClick };
  return fromClick;
}

/** impressionId aktualnie oglądanego filmu (dla polubień i innych zdarzeń). */
export function getActiveImpressionId(contentId: string): string | null {
  return active && active.contentId === contentId ? active.impressionId : null;
}
