
export const CATEGORY_NAMES = {
  1: "Film & Animation",
  2: "Autos & Vehicles",
  10: "Music",
  15: "Pets & Animals",
  17: "Sports",
  19: "Travel & Events",
  20: "Gaming",
  22: "People & Blogs",
  23: "Comedy",
  24: "Entertainment",
  25: "News & Politics",
  26: "Howto & Style",
  27: "Education",
  28: "Science & Technology",
  29: "Nonprofits & Activism"
};

const ID = /^[\w-]{11}$/;

export function parseVideoId(input) {
  const text = String(input ?? "").trim();
  if (ID.test(text)) return text;
  let url;
  try {
    url = new URL(text.includes("://") ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\.|^m\./, "");
  let candidate = null;
  if (host === "youtu.be") candidate = url.pathname.split("/")[1];
  else if (host === "youtube.com" || host === "music.youtube.com") {
    if (url.pathname === "/watch") candidate = url.searchParams.get("v");
    else {
      const m = /^\/(?:shorts|embed|live|v)\/([\w-]{11})/.exec(url.pathname);
      candidate = m?.[1] ?? null;
    }
  }
  return candidate && ID.test(candidate) ? candidate : null;
}


export function parseLinksFile(text) {
  const entries = [];
  const problems = [];
  const seen = new Map();
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    const [link, category, hint] = line.split(";").map((part) => part.trim());
    const id = parseVideoId(link);
    if (!id) {
      problems.push({ line: index + 1, text: link, problem: "nie rozpoznano linku do filmu" });
      return;
    }
    if (seen.has(id)) {
      problems.push({ line: index + 1, text: link, problem: `duplikat (linia ${seen.get(id)})` });
      return;
    }
    seen.set(id, index + 1);
    entries.push({
      line: index + 1,
      id,
      categoryOverride: category || null,
      titleHint: hint || null
    });
  });
  return { entries, problems };
}

/** ISO 8601 (np. PT4M13S, PT1H2M, P1DT2H) -> sekundy. */
export function parseIsoDuration(value) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(value ?? ""));
  if (!m) return null;
  const [, d = 0, h = 0, min = 0, s = 0] = m;
  return Number(d) * 86400 + Number(h) * 3600 + Number(min) * 60 + Number(s);
}

function plPlural(n, one, few, many) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (n === 1) return one;
  if (mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14)) return few;
  return many;
}

/** Wyświetlenia w stylu YouTube po polsku: "660 tys. wyświetleń", "1,7 mld wyświetleń". */
export function formatViewsPl(count) {
  const n = Math.max(0, Math.round(Number(count)));
  if (!Number.isFinite(n)) return null;
  const compact = (value, unit) => {
    const rounded = value < 10 ? Math.round(value * 10) / 10 : Math.round(value);
    return `${String(rounded).replace(".", ",")} ${unit} wyświetleń`;
  };
  if (n >= 1e9) return compact(n / 1e9, "mld");
  if (n >= 1e6) return compact(n / 1e6, "mln");
  if (n >= 1e3) return compact(n / 1e3, "tys.");
  return `${n} ${plPlural(n, "wyświetlenie", "wyświetlenia", "wyświetleń")}`;
}

/** Wiek filmu w stylu YouTube po polsku: "9 mies. temu", "2 lata temu". */
export function formatAgePl(published, now = new Date()) {
  const ms = new Date(now).getTime() - new Date(published).getTime();
  if (!Number.isFinite(ms) || ms < 0) return null;
  const minutes = Math.floor(ms / 60000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days < 1) return hours < 1 ? `${Math.max(1, minutes)} min temu` : `${hours} godz. temu`;
  if (days < 7) return days === 1 ? "1 dzień temu" : `${days} dni temu`;
  if (days < 30) return `${Math.floor(days / 7)} tyg. temu`;
  const months = Math.floor(days / 30.44);
  if (months < 12) return `${months} mies. temu`;
  const years = Math.floor(days / 365.25);
  return `${years} ${plPlural(years, "rok", "lata", "lat")} temu`;
}

/** Odpowiedź YouTube Data API (videos.list) -> wspólny kształt metadanych. */
export function fromApiItem(item) {
  const snippet = item?.snippet ?? {};
  if (snippet.liveBroadcastContent && snippet.liveBroadcastContent !== "none") {
    return { id: item.id, error: "transmisja na żywo lub zapowiedź" };
  }
  return {
    id: item.id,
    title: snippet.title,
    channelName: snippet.channelTitle,
    category: CATEGORY_NAMES[Number(snippet.categoryId)] ?? null,
    categoryId: snippet.categoryId,
    durationSec: parseIsoDuration(item.contentDetails?.duration),
    viewCount: item.statistics?.viewCount !== undefined ? Number(item.statistics.viewCount) : null,
    publishedAt: snippet.publishedAt ?? null
  };
}

/** Wynik `yt-dlp --dump-json` -> wspólny kształt metadanych. */
export function fromYtdlp(json) {
  if (json?.is_live || json?.live_status === "is_live" || json?.live_status === "is_upcoming") {
    return { id: json?.id, error: "transmisja na żywo lub zapowiedź" };
  }
  const d = String(json?.upload_date ?? "");
  return {
    id: json?.id,
    title: json?.title,
    channelName: json?.channel ?? json?.uploader,
    category: Array.isArray(json?.categories) ? (json.categories[0] ?? null) : null,
    durationSec: typeof json?.duration === "number" ? Math.round(json.duration) : null,
    viewCount: typeof json?.view_count === "number" ? json.view_count : null,
    publishedAt: /^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : null
  };
}

const normalize = (text) => String(text ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

export function titleMatchesHint(title, hint) {
  if (!hint) return true;
  const a = normalize(title);
  const b = normalize(hint);
  return a.includes(b) || b.includes(a);
}


export function buildPoolItem(meta, entry, now = new Date()) {
  if (!meta) return { error: "YouTube nie zwrócił danych (film prywatny, usunięty lub błędny link)" };
  if (meta.error) return { error: meta.error };
  const category = entry.categoryOverride ?? meta.category;
  if (!meta.title) return { error: "brak tytułu w odpowiedzi" };
  if (!meta.channelName) return { error: "brak nazwy kanału w odpowiedzi" };
  if (!category) {
    return { error: `nieznana kategoria${meta.categoryId ? ` (numer ${meta.categoryId})` : ""}: podaj ją w pliku po średniku` };
  }
  if (!Number.isFinite(meta.durationSec) || meta.durationSec <= 0) return { error: "brak długości filmu" };

  const warnings = [];
  if (!titleMatchesHint(meta.title, entry.titleHint)) {
    warnings.push(`tytuł „${meta.title}” nie pasuje do oczekiwanego „${entry.titleHint}”: sprawdź link`);
  }
  const item = {
    contentId: entry.id,
    title: meta.title,
    channelName: meta.channelName,
    category,
    durationSec: meta.durationSec
  };
  const views = meta.viewCount !== null && meta.viewCount !== undefined ? formatViewsPl(meta.viewCount) : null;
  const age = meta.publishedAt ? formatAgePl(meta.publishedAt, now) : null;
  if (views) item.viewsLabel = views;
  if (age) item.ageLabel = age;
  return { item, warnings };
}
