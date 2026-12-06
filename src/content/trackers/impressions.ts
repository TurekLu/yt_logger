import type { PlatformAdapter } from "../adapters/youtube";
import type {
  DiagnosticRecord,
  Impression,
  TileDiagnostic
} from "../../shared/types";
import { classifyContentId, newId, now } from "../../shared/utils";

type EmitImpression = (impression: Impression) => void;
type EmitDiagnostic = (record: DiagnosticRecord) => void;

const DIAGNOSTIC_DELAYS_MS = [3000, 10000];
const DIAGNOSTIC_MAX_TILES = 15;

function visibleRatioOf(rect: DOMRect): number {
  if (rect.width <= 0 || rect.height <= 0) return 0;
  const w = Math.max(0, Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0));
  const h = Math.max(0, Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0));
  return (w * h) / (rect.width * rect.height);
}

const MIN_VISIBLE_RATIO = 0.5; // kafelek musi być widoczny w co najmniej 50%...
const DWELL_MS = 1000; // ...i to nieprzerwanie przez co najmniej 1 s
const SCAN_MS = 500; // jak często szukamy nowych lub przerysowanych kafelków


export class ImpressionsTracker {
  private adapter: PlatformAdapter;
  private sessionId: string;
  private emit: EmitImpression;

  private io: IntersectionObserver | null = null;
  private scanTimer: number | null = null;

  private visible = new Set<Element>();
  private dwellTimers = new Map<Element, number>();
  private reported = new Map<string, Impression>();
  private staleSnapshot = new WeakMap<Element, string>();
  private snapshotTaken = false;
  private navigating = false;
  private firstFinishHandled = false;
  private navigateStartEvents = 0;
  private emitDiagnostic?: EmitDiagnostic;
  private diagnosticTimers: number[] = [];

  constructor(
    adapter: PlatformAdapter,
    sessionId: string,
    emit: EmitImpression,
    emitDiagnostic?: EmitDiagnostic
  ) {
    this.adapter = adapter;
    this.sessionId = sessionId;
    this.emit = emit;
    this.emitDiagnostic = emitDiagnostic;
  }

  start(): void {
    this.io = new IntersectionObserver((entries) => this.onIntersect(entries), {
      threshold: [0, MIN_VISIBLE_RATIO]
    });
    this.rescan();
    this.scanTimer = window.setInterval(() => this.rescan(), SCAN_MS);
    this.scheduleDiagnostics();
  }

  stop(): void {
    this.io?.disconnect();
    this.io = null;
    if (this.scanTimer !== null) window.clearInterval(this.scanTimer);
    this.scanTimer = null;
    this.clearDiagnosticTimers();
    this.clearDwellTimers();
    this.visible.clear();
    this.reported.clear();
  }

  /** Tuż PRZED zmianą strony: DOM zawiera jeszcze starą stronę. */
  onNavigateStart(): void {
    this.navigateStartEvents++;
    this.navigating = true;
    this.clearDwellTimers();
    this.takeStaleSnapshot();
    this.snapshotTaken = true;
  }

  /** Po zmianie strony. */
  onNavigate(): void {

    const isInitialLoad = !this.firstFinishHandled && !this.snapshotTaken;
    if (!this.snapshotTaken && !isInitialLoad) this.takeStaleSnapshot();
    this.firstFinishHandled = true;
    this.snapshotTaken = false;
    this.navigating = false;

    this.clearDwellTimers();
    this.reported.clear();
 
    this.io?.disconnect();
    this.visible.clear();
    this.rescan();
    this.scheduleDiagnostics();
  }

  private scheduleDiagnostics(): void {
    this.clearDiagnosticTimers();
    if (!this.emitDiagnostic) return;
    for (const delay of DIAGNOSTIC_DELAYS_MS) {
      this.diagnosticTimers.push(window.setTimeout(() => this.captureDiagnostic(), delay));
    }
  }

  private clearDiagnosticTimers(): void {
    this.diagnosticTimers.forEach((t) => window.clearTimeout(t));
    this.diagnosticTimers = [];
  }

  private captureDiagnostic(): void {
    const pageType = this.adapter.getPageType();
    if (this.navigating || (pageType !== "home" && pageType !== "watch")) return;

    const raw = this.adapter.getRawTileElements();
    const rankByElement = new Map<Element, number>();
    for (const t of this.adapter.getRecommendationTiles()) {
      rankByElement.set(t.element, t.position);
    }
    const likes = pageType === "watch" ? this.adapter.countLikeButtons() : null;

    this.emitDiagnostic?.({
      diagnosticId: newId(),
      sessionId: this.sessionId,
      timestamp: now(),
      pageType,
      tilesFound: raw.length,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      likeButtons: likes?.all ?? null,
      likeButtonsInVideoActions: likes?.inVideoActions ?? null,
      navigateStartEvents: this.navigateStartEvents,
      tiles: raw
        .slice(0, DIAGNOSTIC_MAX_TILES)
        .map((el, index) => this.diagnoseTile(el, index, rankByElement.get(el) ?? null))
    });
  }

  private diagnoseTile(el: Element, index: number, position: number | null): TileDiagnostic {
    const contentId = this.adapter.extractContentId(el) || null;
    const rect = el.getBoundingClientRect();
    const hasBox = rect.width > 0 && rect.height > 0;
    const ratio = visibleRatioOf(rect);

    let status: TileDiagnostic["status"];
    if (!contentId) status = "no-content-id";
    else if (!hasBox) status = "hidden";
    else if (this.reported.has(contentId)) status = "reported";
    else if (contentId === this.adapter.getCurrentContentId()) status = "current-video";
    else if (this.staleSnapshot.get(el) === contentId) status = "stale";
    else if (ratio < MIN_VISIBLE_RATIO) status = "below-fold";
    else status = "waiting";

    const custom = Array.from(el.querySelectorAll("*")).find((n) => n.tagName.includes("-"));
    return {
      index,
      position,
      contentId,
      element: el.tagName,
      kind: custom?.tagName ?? null,
      hasBox,
      visibleRatio: Math.round(ratio * 100) / 100,
      status
    };
  }

  private takeStaleSnapshot(): void {
    this.staleSnapshot = new WeakMap();
    for (const tile of this.adapter.getRecommendationTiles()) {
      if (tile.contentId) this.staleSnapshot.set(tile.element, tile.contentId);
    }
  }

  private clearDwellTimers(): void {
    this.dwellTimers.forEach((timer) => window.clearTimeout(timer));
    this.dwellTimers.clear();
  }

  private rescan(): void {
    if (!this.io) return;
    for (const tile of this.adapter.getRecommendationTiles()) {
      this.io.observe(tile.element); // wielokrotne observe tego samego elementu jest bezpieczne
    }
    for (const el of this.visible) {
      if (!el.isConnected) {
        this.visible.delete(el);
        this.cancelDwell(el);
      } else {
        this.startDwell(el); 
      }
    }
  }

  private onIntersect(entries: IntersectionObserverEntry[]): void {
    for (const entry of entries) {
      if (entry.isIntersecting && entry.intersectionRatio >= MIN_VISIBLE_RATIO) {
        this.visible.add(entry.target);
        this.startDwell(entry.target);
      } else {
        this.visible.delete(entry.target);
        this.cancelDwell(entry.target);
      }
    }
  }


  private freshContentId(el: Element): string | null {
    const id = this.adapter.extractContentId(el);
    if (!id) return null;
    if (id === this.adapter.getCurrentContentId()) return null;
    if (this.staleSnapshot.get(el) === id) return null;
    return id;
  }

  private startDwell(el: Element): void {
    if (this.navigating || this.dwellTimers.has(el)) return;
    const idAtStart = this.freshContentId(el);
    if (!idAtStart) return;

    const shownAt = now();
    const timer = window.setTimeout(() => {
      this.dwellTimers.delete(el);
      if (this.navigating || !el.isConnected || !this.visible.has(el)) return;
      if (this.freshContentId(el) !== idAtStart) return; // kafelek zmienił zawartość
      this.report(el, idAtStart, shownAt);
    }, DWELL_MS);
    this.dwellTimers.set(el, timer);
  }

  private cancelDwell(el: Element): void {
    const timer = this.dwellTimers.get(el);
    if (timer !== undefined) window.clearTimeout(timer);
    this.dwellTimers.delete(el);
  }

  private report(el: Element, contentId: string, shownAt: number): void {
    if (this.reported.has(contentId)) return;
    const tile = this.adapter.getRecommendationTiles().find((t) => t.element === el);
    if (!tile) return;
    const injectionId = el.getAttribute("data-rcl-injection-id");
    const impression: Impression = {
      impressionId: newId(),
      sessionId: this.sessionId,
      timestamp: shownAt, // moment, w którym kafelek stał się widoczny
      contentId,
      contentKind: classifyContentId(contentId),
      surface: tile.surface,
      position: tile.position,
      origin: injectionId ? "injected" : "algorithm",
      pageContext: this.adapter.getPageType(),
      injectionId
    };
    this.reported.set(contentId, impression);
    this.emit(impression);
  }

  getImpression(contentId: string): Impression | null {
    return this.reported.get(contentId) ?? null;
  }
}
