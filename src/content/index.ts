import { youtubeAdapter } from "./adapters/youtube";
import { PlaybackTracker } from "./trackers/playback";
import { ImpressionsTracker } from "./trackers/impressions";
import { ClicksTracker } from "./trackers/clicks";
import { LikesTracker } from "./trackers/likes";
import { InjectionController } from "./injector";
import type { WatchedContent } from "../active/algorithm";
import { extractContentMetadata } from "./metadata";
import type {
  ExtensionMessage,
  RecordingState,
  TrackedEvent,
  Impression,
  ContentMeta,
  DiagnosticRecord,
  InjectionRecord
} from "../shared/types";


const ENABLE_DIAGNOSTICS = false;

let playbackTracker: PlaybackTracker | null = null;
let impressionsTracker: ImpressionsTracker | null = null;
let clicksTracker: ClicksTracker | null = null;
let likesTracker: LikesTracker | null = null;
let injectionController: InjectionController | null = null;

function stopAllTrackers(reason: "stopped" | "unload" = "stopped"): void {
  injectionController?.stop(); // usuwa wstrzyknięte kafelki
  playbackTracker?.stop(reason);
  clicksTracker?.stop();
  likesTracker?.stop();
  impressionsTracker?.stop();
  playbackTracker = null;
  clicksTracker = null;
  likesTracker = null;
  impressionsTracker = null;
  injectionController = null;
}

let orphaned = false;

function isExtensionContextValid(): boolean {
  try {
    return Boolean(chrome.runtime?.id);
  } catch {
    return false;
  }
}

function shutdownOrphanedScript(): void {
  if (orphaned) return; // flaga najpierw: stop() niżej też wywoła sendMessage
  orphaned = true;
  stopAllTrackers();
}

function sendMessage<T = unknown>(message: ExtensionMessage): Promise<T> {
  if (orphaned || !isExtensionContextValid()) {
    shutdownOrphanedScript();
    return Promise.resolve(undefined as T);
  }
  try {
    return chrome.runtime.sendMessage(message);
  } catch {
    shutdownOrphanedScript();
    return Promise.resolve(undefined as T);
  }
}


function emitEvent(event: TrackedEvent): void {
  sendMessage({ type: "EVENT", payload: event }).catch(() => {});
}

function emitImpression(impression: Impression): void {
  sendMessage({ type: "IMPRESSION", payload: impression }).catch(() => {});
}

function emitDiagnostic(record: DiagnosticRecord): void {
  sendMessage({ type: "DIAGNOSTIC", payload: record }).catch(() => {});
}

function emitInjection(record: InjectionRecord): void {
  sendMessage({ type: "INJECTION", payload: record }).catch(() => {});
}

/** Kategorie obejrzanych dotąd filmów (profil zainteresowań dla trybu aktywnego). */
async function fetchWatched(): Promise<WatchedContent[]> {
  const response = await sendMessage<{ watched: WatchedContent[] }>({ type: "GET_PROFILE" });
  if (!response || !Array.isArray(response.watched)) throw new Error("profile unavailable");
  return response.watched;
}

function emitContentMeta(meta: ContentMeta): void {
  sendMessage({ type: "CONTENT_META", payload: meta }).catch(() => {});
}


const capturedContentIds = new Set<string>();

async function maybeCaptureMetadata(): Promise<void> {
  if (youtubeAdapter.getPageType() !== "watch") return;

  const contentId = youtubeAdapter.getCurrentContentId();
  if (!contentId || capturedContentIds.has(contentId)) return;
  capturedContentIds.add(contentId);


  try {
    const result = await sendMessage<{ saved: boolean }>({
      type: "FETCH_CONTENT_META",
      contentId
    });
    if (result?.saved) return;
  } catch {
 
  }

  const video = youtubeAdapter.getPlayer();
  const durationSec =
    video && Number.isFinite(video.duration) ? Math.round(video.duration) : null;

  emitContentMeta(extractContentMetadata(contentId, durationSec));
}

async function bootstrap(): Promise<void> {
  const state = await sendMessage<RecordingState>({ type: "GET_STATE" });
  if (!state || !state.hasConsent || !state.isRecording || !state.sessionId) {
    return; 
  }

  playbackTracker = new PlaybackTracker(youtubeAdapter, state.sessionId, emitEvent);
  impressionsTracker = new ImpressionsTracker(
    youtubeAdapter,
    state.sessionId,
    emitImpression,
    ENABLE_DIAGNOSTICS ? emitDiagnostic : undefined
  );

  clicksTracker = new ClicksTracker(
    youtubeAdapter,
    state.sessionId,
    emitEvent,
    (contentId) => impressionsTracker?.getImpression(contentId) ?? null
  );
  likesTracker = new LikesTracker(youtubeAdapter, state.sessionId, emitEvent);

  playbackTracker.start();
  impressionsTracker.start();
  clicksTracker.start();
  likesTracker.start();

  // Tryb aktywny: własny algorytm wstawia treści do panelu bocznego.
  if (state.mode === "active") {
    injectionController = new InjectionController(
      youtubeAdapter,
      state.sessionId,
      fetchWatched,
      emitInjection
    );
    injectionController.start();
  }
  maybeCaptureMetadata(); // na wypadek, gdy sesja startuje już na stronie watch

  // YouTube to SPA: po nawigacji trackery muszą się "przypiąć" na nowo.
  youtubeAdapter.onNavigateStart(() => {
    impressionsTracker?.onNavigateStart();
    injectionController?.onNavigateStart();
  });
  youtubeAdapter.onNavigate(() => {
    playbackTracker?.onNavigate();
    impressionsTracker?.onNavigate();
    injectionController?.onNavigate();
    maybeCaptureMetadata();
  });

  // "unload": zamknięcie lub przeładowanie strony, a nie zatrzymanie nagrywania.
  window.addEventListener("beforeunload", () => stopAllTrackers("unload"));
}


chrome.runtime.onMessage.addListener((message: ExtensionMessage, _sender, sendResponse) => {
  if (message.type !== "STOP_TRACKING") return;

  stopAllTrackers();


  setTimeout(() => sendResponse({ ok: true }), 150);
  return true; // odpowiedź asynchroniczna
});

bootstrap();
