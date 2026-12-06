import type {
  ContentMeta,
  DiagnosticRecord,
  ExtensionMessage,
  Impression,
  InjectionRecord,
  Mode,
  RecordingState,
  Session,
  TrackedEvent
} from "../shared/types";
import { newId, now, sanitizeEventData, isValidEvent, SCHEMA_VERSION } from "../shared/utils";
import { db } from "../storage/db";
import { health } from "./health";
import { ensureSyncAlarm, flushOutbox } from "./sync";

const CONSENT_VERSION = "1.0";
const SESSION_TIMEOUT_MS = 30 * 60 * 1000; // 30 min bezczynności kończy sesję
const FLUSH_INTERVAL_MS = 5000;
const EAGER_FLUSH_SIZE = 20; // tyle zdarzeń w buforze wymusza natychmiastowy zapis
const MAX_BUFFERED_EVENTS = 500; // limit bufora, gdy zapis do bazy ciągle zawodzi



let eventBuffer: TrackedEvent[] = [];
let flushTimer: ReturnType<typeof setInterval> | null = null;

async function getState(): Promise<RecordingState> {
  const stored = await chrome.storage.local.get([
    "participantId",
    "isRecording",
    "sessionId",
    "eventCount",
    "mode"
  ]);
  return {
    hasConsent: Boolean(stored.participantId),
    isRecording: Boolean(stored.isRecording),
    sessionId: stored.sessionId ?? null,
    eventCount: stored.eventCount ?? 0,
    mode: (stored.mode as Mode | undefined) ?? "passive"
  };
}


async function registerParticipant(): Promise<void> {
  const participantId = newId();
  await db.saveParticipant({
    participantId,
    consentTimestamp: now(),
    consentVersion: CONSENT_VERSION,
    extensionVersion: chrome.runtime.getManifest().version
  });
  await chrome.storage.local.set({ participantId });
  try {
    await navigator.storage?.persist?.();
  } catch {
    // brak wsparcia: dane i tak są zapisane
  }
  await ensureSyncAlarm();
  await health.refreshBadge();
}


async function notifyTabsToStopTracking(): Promise<void> {
  const tabs = await chrome.tabs.query({ url: "https://www.youtube.com/*" });
  await Promise.all(
    tabs.map((tab) =>
      tab.id
        ? chrome.tabs.sendMessage(tab.id, { type: "STOP_TRACKING" }).catch(() => {
            
          })
        : Promise.resolve()
    )
  );
}

async function setRecording(value: boolean): Promise<void> {
  const { participantId, mode } = await chrome.storage.local.get(["participantId", "mode"]);
  if (!participantId) return; // bramka: bez zgody nic się nie włączy

  if (value) {
    const sessionId = newId();
    const session: Session = {
      sessionId,
      participantId,
      mode: (mode as Mode | undefined) ?? "passive",
      startTime: now(),
      endTime: null,
      deviceType: "desktop"
    };
    try {
      await db.saveSession(session);
    } catch {
      await health.reportError("SESSION_START_FAILED");
      return;
    }
    await health.clearFatal();
    await chrome.storage.local.set({
      isRecording: true,
      sessionId,
      lastActivity: now(),
      eventCount: 0
    });
    chrome.alarms.create("session-timeout-check", { periodInMinutes: 1 });
    await health.refreshBadge();
  } else {
    await notifyTabsToStopTracking(); // czekamy, aż karty domkną watch_end...
    await endCurrentSession(); // ...dopiero teraz wyłączamy nagrywanie
  }
}

async function endCurrentSession(): Promise<void> {
  await flushBuffer();
  const { sessionId } = await chrome.storage.local.get("sessionId");
  if (sessionId) {
    const all = await db.getAllForExport();
    const session = all.sessions.find((s) => s.sessionId === sessionId);
    if (session) {
      session.endTime = now();
      await db.saveSession(session);
    }
  }
  await chrome.storage.local.set({ isRecording: false, sessionId: null });
  chrome.alarms.clear("session-timeout-check");
  await health.refreshBadge();
  // Koniec sesji to dobry moment na wysyłkę. Nie czekamy na nią: okno wtyczki ma odpowiadać od razu.
  void flushOutbox({ beforeFlush: flushBuffer });
}


async function clearLocalData(): Promise<void> {
  await notifyTabsToStopTracking();
  eventBuffer = [];
  if (flushTimer) {
    clearInterval(flushTimer);
    flushTimer = null;
  }
  chrome.alarms.clear("session-timeout-check");
  await db.clearAll();
  await chrome.storage.local.set({
    participantId: null,
    isRecording: false,
    sessionId: null,
    eventCount: 0,
    lastActivity: 0
  });
  await health.clearFatal();
  await health.refreshBadge();
}


async function newParticipant(): Promise<void> {
  await clearLocalData();
  await registerParticipant();
}

async function handleIncomingEvent(rawEvent: TrackedEvent): Promise<void> {
  const state = await getState();
  if (!state.hasConsent || !state.isRecording) return; // bramka zgody

  const cleanEvent: TrackedEvent = {
    ...rawEvent,
    data: sanitizeEventData(rawEvent.data) // przycięcie do dozwolonych pól
  };
  if (!isValidEvent(cleanEvent)) return;

  eventBuffer.push(cleanEvent);
  await chrome.storage.local.set({
    lastActivity: now(),
    eventCount: state.eventCount + 1
  });

  if (!flushTimer) {
    flushTimer = setInterval(flushBuffer, FLUSH_INTERVAL_MS);
  }
  if (cleanEvent.eventType === "watch_end" || eventBuffer.length >= EAGER_FLUSH_SIZE) {
    await flushBuffer();
  }
}

async function guardedSave(save: () => Promise<void>): Promise<void> {
  try {
    await save();
    await health.clearFatal("DB_WRITE_FAILED");
  } catch {
    await health.reportError("DB_WRITE_FAILED");
  }
}

async function handleIncomingImpression(impression: Impression): Promise<void> {
  const state = await getState();
  if (!state.hasConsent || !state.isRecording) return; // ta sama bramka zgody
  await guardedSave(() => db.saveImpression(impression));
}

async function handleIncomingContentMeta(meta: ContentMeta): Promise<void> {
  const state = await getState();
  if (!state.hasConsent || !state.isRecording) return; // ta sama bramka zgody
  await guardedSave(() => db.saveContentMeta(meta));
}

interface PlayerSnapshot {
  videoId: string | null;
  title: string | null;
  channelName: string | null;
  category: string | null;
  lengthSeconds: number | null;
  publishDate: string | null;
}


function readPlayerSnapshot(): PlayerSnapshot | null {
  const player = document.getElementById("movie_player") as
    | (HTMLElement & { getPlayerResponse?: () => any })
    | null;
  const response = player?.getPlayerResponse?.();
  if (!response) return null;

  const details = response.videoDetails ?? {};
  const micro = response.microformat?.playerMicroformatRenderer ?? {};
  const length = Number(details.lengthSeconds ?? micro.lengthSeconds);

  return {
    videoId: details.videoId ?? null,
    title: details.title ?? null,
    channelName: details.author ?? micro.ownerChannelName ?? null,
    category: micro.category ?? null,
    lengthSeconds: Number.isFinite(length) && length > 0 ? length : null,
    publishDate: micro.publishDate ?? micro.uploadDate ?? null
  };
}


async function fetchContentMetaFromPlayer(
  contentId: string,
  tabId: number | undefined
): Promise<{ saved: boolean }> {
  const state = await getState();
  if (!state.hasConsent || !state.isRecording || tabId === undefined) {
    return { saved: false };
  }

  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const [injection] = await chrome.scripting.executeScript({
        target: { tabId },
        world: "MAIN",
        func: readPlayerSnapshot
      });
      const snap = injection?.result as PlayerSnapshot | null | undefined;
      if (snap && snap.videoId === contentId) {
        await guardedSave(() =>
          db.saveContentMeta({
            contentId,
            title: snap.title ?? "",
            channelName: snap.channelName ?? "",
            category: snap.category,
            durationSec: snap.lengthSeconds,
            publishedDate: snap.publishDate,
            fetchedAt: now()
          })
        );
        return { saved: true };
      }
    } catch {
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return { saved: false };
}

async function setMode(value: Mode): Promise<void> {
  const { isRecording } = await chrome.storage.local.get("isRecording");
  if (isRecording) return;
  await chrome.storage.local.set({ mode: value });
}

async function handleIncomingInjection(record: InjectionRecord): Promise<void> {
  const state = await getState();
  if (!state.hasConsent || !state.isRecording) return; // ta sama bramka zgody
  await guardedSave(() => db.saveInjection(record));
}

async function handleIncomingDiagnostic(record: DiagnosticRecord): Promise<void> {
  const state = await getState();
  if (!state.hasConsent || !state.isRecording) return; // ta sama bramka zgody
  await db.saveDiagnostic({
    ...record,
    tiles: Array.isArray(record.tiles) ? record.tiles.slice(0, 30) : []
  });
}

async function flushBuffer(): Promise<void> {
  if (eventBuffer.length === 0) return;
  const toSave = eventBuffer;
  eventBuffer = [];
  try {
    await db.saveEventsBatch(toSave);
    await health.clearFatal("DB_WRITE_FAILED");
  } catch {
    eventBuffer = [...toSave, ...eventBuffer].slice(-MAX_BUFFERED_EVENTS);
    await health.reportError("DB_WRITE_FAILED");
  }
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === "rcl-sync") {
    await flushOutbox({ beforeFlush: flushBuffer });
    return;
  }
  if (alarm.name !== "session-timeout-check") return;
  const { lastActivity, isRecording } = await chrome.storage.local.get([
    "lastActivity",
    "isRecording"
  ]);
  if (isRecording && now() - (lastActivity ?? 0) > SESSION_TIMEOUT_MS) {
    await endCurrentSession();
  }
});


void ensureSyncAlarm();
void health.refreshBadge();
chrome.runtime.onStartup.addListener(() => {
  void ensureSyncAlarm();
  void health.refreshBadge();
});
chrome.runtime.onInstalled.addListener(() => {
  void ensureSyncAlarm();
  void health.refreshBadge();
});
// Najlepsza próba zapisania bufora tuż przed uśpieniem workera.
chrome.runtime.onSuspend.addListener(() => {
  void flushBuffer();
});

// --- Router wiadomości ---
chrome.runtime.onMessage.addListener((message: ExtensionMessage, sender, sendResponse) => {
  (async () => {
    switch (message.type) {
      case "EVENT":
        await handleIncomingEvent(message.payload);
        sendResponse({ ok: true });
        break;
      case "IMPRESSION":
        await handleIncomingImpression(message.payload);
        sendResponse({ ok: true });
        break;
      case "CONTENT_META":
        await handleIncomingContentMeta(message.payload);
        sendResponse({ ok: true });
        break;
      case "INJECTION":
        await handleIncomingInjection(message.payload);
        sendResponse({ ok: true });
        break;
      case "SET_MODE":
        await setMode(message.value);
        sendResponse(await getState());
        break;
      case "GET_PROFILE": {
        // Kategorie obejrzanych filmów: podstawa profilu zainteresowań.
        const state = await getState();
        const contents = state.hasConsent ? await db.getAllContents() : [];
        sendResponse({
          watched: contents.map((c) => ({ contentId: c.contentId, category: c.category }))
        });
        break;
      }
      case "DIAGNOSTIC":
        await handleIncomingDiagnostic(message.payload);
        sendResponse({ ok: true });
        break;
      case "FETCH_CONTENT_META":
        sendResponse(
          await fetchContentMetaFromPlayer(message.contentId, sender.tab?.id)
        );
        break;
      case "GET_STATE":
        sendResponse(await getState());
        break;
      case "GET_HEALTH":
        sendResponse(await health.getReport());
        break;
      case "SYNC_NOW": {
        const result = await flushOutbox({ beforeFlush: flushBuffer });
        sendResponse({ result, report: await health.getReport() });
        break;
      }
      case "NEW_PARTICIPANT":
        await newParticipant();
        sendResponse(await getState());
        break;
      case "END_STUDY":
        await clearLocalData();
        sendResponse(await getState());
        break;
      case "SET_RECORDING":
        await setRecording(message.value);
        sendResponse(await getState());
        break;
      case "EXPORT":
        await flushBuffer();
        sendResponse({
          schemaVersion: SCHEMA_VERSION,
          exportedAt: now(),
          ...(await db.getAllForExport())
        });
        break;
    }
  })();
  return true; // odpowiedź asynchroniczna
});