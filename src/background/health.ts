import { SYNC_CONFIG } from "../shared/config";
import {
  EMPTY_HEALTH,
  computeStatus,
  type ErrorCode,
  type HealthReport,
  type HealthState
} from "../shared/health";
import { db } from "../storage/db";

const KEY = "health";
const FATAL_CODES: ErrorCode[] = ["DB_WRITE_FAILED", "SESSION_START_FAILED"];


export async function getHealth(): Promise<HealthState> {
  const stored = await chrome.storage.local.get(KEY);
  return { ...EMPTY_HEALTH, ...((stored[KEY] as Partial<HealthState> | undefined) ?? {}) };
}

async function update(change: (health: HealthState) => void): Promise<void> {
  const health = await getHealth();
  change(health);
  await chrome.storage.local.set({ [KEY]: health });
}

function countError(health: HealthState, code: ErrorCode, at: number): void {
  health.lastErrorCode = code;
  health.lastErrorAt = at;
  health.errorCounts = { ...health.errorCounts, [code]: (health.errorCounts[code] ?? 0) + 1 };
}

export const health = {
  async reportError(code: ErrorCode): Promise<void> {
    const at = Date.now();
    await update((h) => {
      countError(h, code, at);
      if (FATAL_CODES.includes(code)) {
        h.fatalCode = code;
        h.fatalAt = at;
      }
    });
    await health.refreshBadge();
  },

  async reportSyncFailure(code: ErrorCode): Promise<void> {
    const at = Date.now();
    await update((h) => {
      h.lastSyncAttemptAt = at;
      h.consecutiveFailures += 1;
      countError(h, code, at);
    });
    await health.refreshBadge();
  },

  async reportSyncOk(rejected: number): Promise<void> {
    const at = Date.now();
    await update((h) => {
      h.lastSyncAttemptAt = at;
      h.lastSyncOkAt = at;
      h.consecutiveFailures = 0;
      if (rejected > 0) {
        h.rejectedRecords += rejected;
        countError(h, "SYNC_REJECTED", at);
      }
    });
    await health.refreshBadge();
  },

  async clearFatal(code?: ErrorCode): Promise<void> {
    const current = await getHealth();
    if (!current.fatalCode || (code && current.fatalCode !== code)) return;
    await update((h) => {
      h.fatalCode = null;
      h.fatalAt = null;
    });
    await health.refreshBadge();
  },

  async getReport(): Promise<HealthReport> {
    const [h, pending] = await Promise.all([
      getHealth(),
      SYNC_CONFIG.enabled ? db.outboxCount() : Promise.resolve(0)
    ]);
    return {
      syncEnabled: SYNC_CONFIG.enabled,
      status: computeStatus(h, pending, SYNC_CONFIG.enabled),
      pending,
      health: h
    };
  },

 
  async refreshBadge(): Promise<void> {
    try {
      const [report, stored] = await Promise.all([
        health.getReport(),
        chrome.storage.local.get("isRecording")
      ]);
      if (report.status === "error") {
        await chrome.action.setBadgeText({ text: "!" });
        await chrome.action.setBadgeBackgroundColor({ color: "#c62828" });
      } else if (report.status === "warn") {
        await chrome.action.setBadgeText({ text: "…" });
        await chrome.action.setBadgeBackgroundColor({ color: "#ef6c00" });
      } else if (stored.isRecording) {
        await chrome.action.setBadgeText({ text: "REC" });
        await chrome.action.setBadgeBackgroundColor({ color: "#2e7d32" });
      } else {
        await chrome.action.setBadgeText({ text: "" });
      }
    } catch {
    }
  }
};
