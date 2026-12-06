/**
 * Walidacja rekordów przyjmowanych od wtyczki. To druga linia obrony po
 * białej liście w wtyczce: serwer przyjmuje wyłącznie znane pola o znanych
 * typach i odrzuca resztę, więc nadmiarowe dane nie trafią do bazy, nawet
 * jeśli wtyczka kiedyś zacznie je wysyłać przez pomyłkę.
 *
 * Lista kluczy zdarzeń musi być identyczna z ALLOWED_EVENT_DATA_KEYS w
 * ../../src/shared/utils.ts (pilnuje tego test).
 */
export const EVENT_DATA_KEYS = [
  "watchedSeconds",
  "duration",
  "completed",
  "currentTime",
  "position",
  "surface",
  "endReason",
  "active",
  "hadImpression",
  "targetVideoId"
];

export const COLLECTIONS = [
  "participants",
  "sessions",
  "impressions",
  "events",
  "contents",
  "injections"
];

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

const T = {
  id: (v) => (typeof v === "string" && /^[\w.-]{1,64}$/.test(v) ? v : undefined),
  idOrNull: (v) => (v === null ? null : T.id(v)),
  num: (v) => (isNum(v) ? v : undefined),
  numOrNull: (v) => (v === null ? null : T.num(v)),
  str: (v) => (typeof v === "string" ? v.slice(0, 300) : undefined),
  strOrNull: (v) => (v === null ? null : T.str(v)),
  oneOf: (...values) => (v) => (values.includes(v) ? v : undefined),
  data: (v) => {
    if (v === null || typeof v !== "object" || Array.isArray(v)) return undefined;
    const clean = {};
    for (const key of EVENT_DATA_KEYS) {
      const value = v[key];
      if (typeof value === "string") clean[key] = value.slice(0, 100);
      else if (isNum(value) || typeof value === "boolean" || value === null) clean[key] = value;
    }
    return clean;
  }
};

const SURFACE = T.oneOf("home", "sidebar", "endscreen", "search", "other");
const PAGE = T.oneOf("home", "watch", "search", "other");
const opt = (fn) => ({ fn, optional: true });
const req = (fn) => ({ fn, optional: false });

/** key = pole będące identyfikatorem rekordu. */
const SPECS = {
  participants: {
    key: "participantId",
    fields: {
      participantId: req(T.id),
      consentTimestamp: req(T.num),
      consentVersion: req(T.str),
      extensionVersion: req(T.str)
    }
  },
  sessions: {
    key: "sessionId",
    fields: {
      sessionId: req(T.id),
      participantId: req(T.id),
      mode: req(T.oneOf("passive", "active")),
      startTime: req(T.num),
      endTime: req(T.numOrNull),
      deviceType: req(T.oneOf("desktop", "mobile"))
    }
  },
  impressions: {
    key: "impressionId",
    fields: {
      impressionId: req(T.id),
      sessionId: req(T.id),
      timestamp: req(T.num),
      contentId: req(T.str),
      contentKind: opt(T.oneOf("video", "mix", "playlist", "other")),
      surface: req(SURFACE),
      position: req(T.num),
      origin: req(T.oneOf("algorithm", "injected")),
      pageContext: req(PAGE),
      injectionId: req(T.idOrNull)
    }
  },
  events: {
    key: "eventId",
    fields: {
      eventId: req(T.id),
      sessionId: req(T.id),
      timestamp: req(T.num),
      eventType: req(
        T.oneOf("impression", "click", "play", "pause", "seek", "watch_end", "like", "dislike", "navigation")
      ),
      contentId: req(T.strOrNull),
      impressionId: req(T.idOrNull),
      data: req(T.data)
    }
  },
  contents: {
    key: "contentId",
    fields: {
      contentId: req(T.str),
      title: req(T.str),
      channelName: req(T.str),
      category: req(T.strOrNull),
      durationSec: req(T.numOrNull),
      publishedDate: req(T.strOrNull),
      fetchedAt: req(T.num)
    }
  },
  injections: {
    key: "injectionId",
    fields: {
      injectionId: req(T.id),
      sessionId: req(T.id),
      timestamp: req(T.num),
      pageType: req(PAGE),
      surface: req(SURFACE),
      strategy: req(T.str),
      seed: req(T.num),
      poolSize: req(T.num),
      candidateCount: req(T.num),
      contentId: req(T.strOrNull),
      category: req(T.strOrNull),
      targetPosition: req(T.numOrNull),
      status: req(T.oneOf("inserted", "failed")),
      reason: req(T.strOrNull)
    }
  }
};

/** Nazwa pola z identyfikatorem rekordu w danej kolekcji. */
export const keyOf = (collection) => SPECS[collection]?.key;

/** @returns {{ok: true, doc: object, id: string} | {ok: false, reason: string}} */
export function validateRecord(collection, raw) {
  const spec = SPECS[collection];
  if (!spec) return { ok: false, reason: "unknown-collection" };
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, reason: "not-an-object" };
  }
  const doc = {};
  for (const [name, { fn, optional }] of Object.entries(spec.fields)) {
    const value = fn(raw[name]);
    if (value === undefined) {
      if (!optional) return { ok: false, reason: `bad-field:${name}` };
      continue;
    }
    doc[name] = value;
  }
  return { ok: true, doc, id: doc[spec.key] };
}

const HEALTH_NUMBERS = [
  "lastSyncOkAt",
  "lastSyncAttemptAt",
  "consecutiveFailures",
  "lastErrorAt",
  "fatalAt",
  "pending",
  "rejectedRecords"
];

/** Raport stanu wtyczki: tylko kody i liczniki, bez adresów i treści. */
export function sanitizeHealth(raw) {
  const out = {};
  if (raw === null || typeof raw !== "object") return out;
  for (const key of HEALTH_NUMBERS) if (isNum(raw[key])) out[key] = raw[key];
  for (const key of ["lastErrorCode", "fatalCode", "extensionVersion", "schemaVersion"]) {
    if (typeof raw[key] === "string") out[key] = raw[key].slice(0, 40);
  }
  if (typeof raw.recording === "boolean") out.recording = raw.recording;
  if (raw.errorCounts && typeof raw.errorCounts === "object") {
    out.errorCounts = {};
    for (const [code, count] of Object.entries(raw.errorCounts).slice(0, 20)) {
      if (/^[A-Z_]{1,40}$/.test(code) && isNum(count)) out.errorCounts[code] = count;
    }
  }
  return out;
}
