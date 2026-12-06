import type { ContentKind, TrackedEvent } from "./types";

export const SCHEMA_VERSION = "1.2"; // 1.1: tryb aktywny; 1.2: impressions.contentKind (video/mix/playlist), click.targetVideoId

export function newId(): string {
  return crypto.randomUUID();
}

export function now(): number {
  return Date.now();
}


export const ALLOWED_EVENT_DATA_KEYS = new Set([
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
]);

export function sanitizeEventData(
  data: Record<string, unknown>
): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const key of Object.keys(data)) {
    if (ALLOWED_EVENT_DATA_KEYS.has(key)) {
      clean[key] = data[key];
    }
  }
  return clean;
}

export function isValidEvent(event: TrackedEvent): boolean {
  return Boolean(
    event.eventId &&
      event.sessionId &&
      typeof event.timestamp === "number" &&
      event.eventType
  );
}

export function classifyContentId(id: string): ContentKind {
  if (/^[\w-]{11}$/.test(id)) return "video";
  if (/^RD[\w-]{11,}$/.test(id)) return "mix";
  if (/^(PL|UU|OL|LL|FL|WL)[\w-]{11,}$/.test(id)) return "playlist";
  return "other";
}
