import { SYNC_CONFIG, type SyncConfig } from "../shared/config";
import type { ErrorCode } from "../shared/health";
import { newId, SCHEMA_VERSION } from "../shared/utils";
import { db } from "../storage/db";
import { getHealth, health } from "./health";

export interface SyncDeps {
  config?: SyncConfig;
  fetchImpl?: typeof fetch;
  /** Wywoływane przed wysyłką, np. żeby zapisać zdarzenia czekające w buforze. */
  beforeFlush?: () => Promise<void>;
}

export type SyncResult =
  | { status: "disabled" | "no-consent" | "nothing-to-send" }
  | { status: "ok"; sent: number; rejected: number }
  | { status: "failed"; code: ErrorCode };

let running: Promise<SyncResult> | null = null;

/**
 * Wysyła zakolejkowane rekordy partiami. Zasady:
 * - rekord opuszcza kolejkę dopiero po potwierdzeniu przez serwer,
 * - ponowna wysyłka jest bezpieczna (serwer nadpisuje rekord o tym samym identyfikatorze),
 * - przy błędzie dane zostają w kolejce i idą przy następnej próbie.
 * Równoległe wywołania łączą się w jedno uruchomienie.
 */
export function flushOutbox(deps: SyncDeps = {}): Promise<SyncResult> {
  if (running) return running;
  running = doFlush(deps).finally(() => {
    running = null;
  });
  return running;
}

async function ensureSeeded(): Promise<void> {
  const { outboxSeeded } = await chrome.storage.local.get("outboxSeeded");
  if (outboxSeeded) return;
  await db.seedOutbox();
  await chrome.storage.local.set({ outboxSeeded: true });
}

async function request(
  config: SyncConfig,
  fetchImpl: typeof fetch,
  path: string,
  init: RequestInit
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  try {
    return await fetchImpl(`${config.endpoint}${path}`, {
      ...init,
      signal: controller.signal,
      headers: { "content-type": "application/json", "x-study-code": config.studyCode }
    });
  } finally {
    clearTimeout(timer);
  }
}

function codeForStatus(status: number): ErrorCode {
  if (status === 401 || status === 403) return "SYNC_BAD_STUDY_CODE";
  if (status >= 500) return "SYNC_SERVER_ERROR";
  return "SYNC_REJECTED";
}

async function doFlush(deps: SyncDeps): Promise<SyncResult> {
  const config = deps.config ?? SYNC_CONFIG;
  const fetchImpl = deps.fetchImpl ?? fetch;
  if (!config.enabled) return { status: "disabled" };

  const { participantId } = await chrome.storage.local.get("participantId");
  if (!participantId) return { status: "no-consent" };

  await ensureSeeded();
  if (deps.beforeFlush) await deps.beforeFlush();

  let sent = 0;
  let rejected = 0;

  for (let i = 0; i < config.maxBatchesPerRun; i++) {
    const entries = await db.getOutboxBatch(config.batchSize);
    if (entries.length === 0) break;

    const records = await db.loadRecords(entries);
    const state = await getHealth();
    const body = {
      batchId: newId(),
      participantId,
      schemaVersion: SCHEMA_VERSION,
      sentAt: Date.now(),
      records,
      // Tylko kody i liczniki: badacz widzi, że wtyczka ma problem, ale nie widzi nic o uczestniku.
      health: {
        ...state,
        pending: await db.outboxCount(),
        extensionVersion: chrome.runtime.getManifest().version
      }
    };

    let response: Response;
    try {
      response = await request(config, fetchImpl, "/v1/batches", { method: "POST", body: JSON.stringify(body) });
    } catch {
      await health.reportSyncFailure("SYNC_UNREACHABLE");
      return { status: "failed", code: "SYNC_UNREACHABLE" };
    }

    if (!response.ok) {
      const code = codeForStatus(response.status);
      await health.reportSyncFailure(code);
      return { status: "failed", code };
    }

    let result: { ok?: boolean; rejected?: unknown[] };
    try {
      result = await response.json();
    } catch {
      await health.reportSyncFailure("SYNC_SERVER_ERROR");
      return { status: "failed", code: "SYNC_SERVER_ERROR" };
    }
    if (!result.ok) {
      await health.reportSyncFailure("SYNC_REJECTED");
      return { status: "failed", code: "SYNC_REJECTED" };
    }

    // Rekordy odrzucone przez serwer nie przejdą przy ponowieniu, więc też opuszczają kolejkę;
    // ich liczba trafia do dziennika stanu, żeby badacz mógł zbadać przyczynę.
    await db.ackOutbox(entries);
    sent += entries.length;
    rejected += Array.isArray(result.rejected) ? result.rejected.length : 0;
  }

  if (sent === 0) return { status: "nothing-to-send" };
  await health.reportSyncOk(rejected);
  return { status: "ok", sent, rejected };
}

/** Budzik wysyłki: zakładany przy każdym starcie service workera (budziki mogą zniknąć po restarcie przeglądarki). */
export async function ensureSyncAlarm(config: SyncConfig = SYNC_CONFIG): Promise<void> {
  if (!config.enabled) return;
  const existing = await chrome.alarms.get("rcl-sync");
  if (!existing) chrome.alarms.create("rcl-sync", { periodInMinutes: config.intervalMinutes });
}
