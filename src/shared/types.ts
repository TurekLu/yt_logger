
export type Platform = "youtube";
export type Mode = "passive" | "active";

export type PageType = "home" | "watch" | "search" | "other";
export type Surface = "home" | "sidebar" | "endscreen" | "search" | "other";
export type Origin = "algorithm" | "injected";


export type ContentKind = "video" | "mix" | "playlist" | "other";

export type EventType =
  | "impression"
  | "click"
  | "play"
  | "pause"
  | "seek"
  | "watch_end"
  | "like"
  | "dislike"
  | "navigation";

export interface Participant {
  participantId: string; // losowy UUID, NIE powiązany z kontem Google
  consentTimestamp: number; // ms epoch
  consentVersion: string;
  extensionVersion: string;
}

/** Jedna sesja korzystania z platformy. */
export interface Session {
  sessionId: string;
  participantId: string;
  mode: Mode;
  startTime: number;
  endTime: number | null;
  deviceType: "desktop" | "mobile";
}

export interface Impression {
  impressionId: string;
  sessionId: string;
  timestamp: number;
  contentId: string; // dla video: ID filmu; dla mix/playlist: ID listy z kafelka
  contentKind: ContentKind;
  surface: Surface;
  position: number; // pozycja w liście/siatce rekomendacji
  origin: Origin; // "algorithm" (pasywny) lub "injected" (aktywny)
  pageContext: PageType;
  injectionId: string | null; // dla origin "injected": powiązany rekord InjectionRecord
}


export interface TrackedEvent {
  eventId: string;
  sessionId: string;
  timestamp: number;
  eventType: EventType;
  contentId: string | null;
  impressionId: string | null; // powiązanie z konkretną ekspozycją, jeśli dotyczy
  data: Record<string, unknown>; // pola specyficzne dla eventType
}


export interface InjectionRecord {
  injectionId: string;
  sessionId: string;
  timestamp: number;
  pageType: PageType;
  surface: Surface;
  strategy: string;
  seed: number; // ziarno użyte w tym wyborze (pozwala powtórzyć losowanie)
  poolSize: number;
  candidateCount: number; // ile pozycji puli spełniało kryterium "niezwiązane"
  contentId: string | null; // null, gdy wybór się nie odbył (np. brak kandydatów)
  category: string | null;
  targetPosition: number | null; // zamierzona pozycja wśród widocznych kafelków, od 0
  status: "inserted" | "failed";
  reason: string | null; // powód niepowodzenia
}

/** Stan jednego kafelka rekomendacji w chwili diagnostyki. */
export interface TileDiagnostic {
  index: number; // numer elementu w DOM (liczy też ukryte i niebędące filmami)
  position: number | null; // pozycja zapisywana w danych; null = kafelek nieliczony (ukryty lub bez filmu)
  contentId: string | null;
  element: string; // znacznik dopasowanego elementu
  kind: string | null; // pierwszy element potomny będący własnym znacznikiem 
  hasBox: boolean; // czy element ma wymiary na ekranie (ukryty = false)
  visibleRatio: number; // jaka część elementu mieści się w oknie (0-1)
  status:
    | "reported"
    | "no-content-id"
    | "hidden"
    | "current-video"
    | "stale"
    | "below-fold"
    | "waiting";
}


export interface DiagnosticRecord {
  diagnosticId: string;
  sessionId: string;
  timestamp: number;
  pageType: PageType;
  tilesFound: number;
  viewport: { width: number; height: number };
  likeButtons: number | null; 
  likeButtonsInVideoActions: number | null; 
  navigateStartEvents: number; 
  tiles: TileDiagnostic[];
}


export interface ContentMeta {
  contentId: string;
  title: string;
  channelName: string;
  category: string | null;
  durationSec: number | null;
  publishedDate: string | null;
  fetchedAt: number;
}


export type ExtensionMessage =
  | { type: "EVENT"; payload: TrackedEvent }
  | { type: "IMPRESSION"; payload: Impression }
  | { type: "CONTENT_META"; payload: ContentMeta }
  | { type: "FETCH_CONTENT_META"; contentId: string }
  | { type: "DIAGNOSTIC"; payload: DiagnosticRecord }
  | { type: "INJECTION"; payload: InjectionRecord }
  | { type: "SET_MODE"; value: Mode }
  | { type: "GET_PROFILE" }
  | { type: "GET_STATE" }
  | { type: "SET_RECORDING"; value: boolean }
  | { type: "EXPORT"; format: "json" | "csv" }
  | { type: "GET_HEALTH" }
  | { type: "SYNC_NOW" }
  | { type: "NEW_PARTICIPANT" } 
  | { type: "END_STUDY" } 
  | { type: "STOP_TRACKING" }; 


export interface ExportBundle {
  schemaVersion: string;
  exportedAt: number; // ms epoch UTC
  participants: Participant[];
  sessions: Session[];
  impressions: Impression[];
  events: TrackedEvent[];
  contents: ContentMeta[];
  injections: InjectionRecord[];
  diagnostics: DiagnosticRecord[];
}

export interface RecordingState {
  hasConsent: boolean;
  isRecording: boolean;
  sessionId: string | null;
  eventCount: number;
  mode: Mode; 
}