import type { PlatformAdapter, RecommendationTile } from "./adapters/youtube";
import type { InjectionRecord } from "../shared/types";
import { newId, now } from "../shared/utils";
import { buildInjectedTile, INJECTED_ATTR } from "./tile";
import {
  buildProfile,
  deriveSeed,
  selectUnrelated,
  type PoolItem,
  type WatchedContent
} from "../active/algorithm";
import { POOL, POOL_ISSUES } from "../active/pool";
import { ACTIVE_DEFAULTS } from "../active/defaults";

type FetchWatched = () => Promise<WatchedContent[]>;
type EmitInjection = (record: InjectionRecord) => void;

const POLL_MS = 500; // jak często sprawdzamy, czy panel boczny jest gotowy
const MAX_POLLS = 16; // ok. 8 s, potem rezygnujemy
const MIN_TILES = 3; // tyle natywnych kafelków musi być, żeby wstrzykiwać
const VERIFY_DELAY_MS = 1500; // po tym czasie sprawdzamy, czy wstawiony kafelek przetrwał
const GUARD_MS = 8000; // tyle jeszcze pilnujemy, czy YouTube go nie usunął
const GUARD_POLL_MS = 500;

export class InjectionController {
  private adapter: PlatformAdapter;
  private sessionId: string;
  private fetchWatched: FetchWatched;
  private emit: EmitInjection;

  private pollTimer: number | null = null;
  private verifyTimers: number[] = [];
  private guardTimers: number[] = [];
  private staleSnapshot = new WeakMap<Element, string>();
  private polls = 0;
  private round = 0;
  private generation = 0;

  constructor(
    adapter: PlatformAdapter,
    sessionId: string,
    fetchWatched: FetchWatched,
    emit: EmitInjection
  ) {
    this.adapter = adapter;
    this.sessionId = sessionId;
    this.fetchWatched = fetchWatched;
    this.emit = emit;
  }

  start(): void {
    if (POOL_ISSUES.length > 0) {
      console.warn(`[rcl] pula treści: ${POOL_ISSUES.length} uwag (szczegóły w popupie wtyczki)`);
    }
    this.schedule();
  }

  stop(): void {
    this.cancel();
    this.removeInjected();
  }

  /** Przed zmianą strony usuwamy własne kafelki, żeby nie zostały na nowej stronie. */
  onNavigateStart(): void {
    this.takeStaleSnapshot();
    this.cancel();
    this.removeInjected();
  }

  private takeStaleSnapshot(): void {
    this.staleSnapshot = new WeakMap();
    for (const t of this.adapter.getRecommendationTiles()) {
      if (!t.element.hasAttribute(INJECTED_ATTR)) this.staleSnapshot.set(t.element, t.contentId);
    }
  }

  private freshTiles(): RecommendationTile[] {
    return this.adapter
      .getRecommendationTiles()
      .filter(
        (t) => !t.element.hasAttribute(INJECTED_ATTR) && this.staleSnapshot.get(t.element) !== t.contentId
      );
  }

  private nextRound(): number {
    const KEY = "rcl_injection_round";
    try {
      const saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as {
        sessionId?: string;
        round?: number;
      } | null;
      const round =
        saved?.sessionId === this.sessionId && typeof saved.round === "number" ? saved.round : 0;
      sessionStorage.setItem(KEY, JSON.stringify({ sessionId: this.sessionId, round: round + 1 }));
      return round;
    } catch {
      return this.round++;
    }
  }

  onNavigate(): void {
    this.schedule();
  }

  private schedule(): void {
    this.cancel();
    if (this.adapter.getPageType() !== "watch") return; // na razie tylko panel boczny
    this.polls = 0;
    this.pollTimer = window.setInterval(() => this.poll(), POLL_MS);
  }

  private cancel(): void {
    this.generation++;
    if (this.pollTimer !== null) window.clearInterval(this.pollTimer);
    this.pollTimer = null;
    this.verifyTimers.forEach((t) => window.clearTimeout(t));
    this.verifyTimers = [];
    this.guardTimers.forEach((t) => window.clearInterval(t));
    this.guardTimers = [];
  }

  private removeInjected(): void {
    document.querySelectorAll(`[${INJECTED_ATTR}]`).forEach((e) => e.remove());
  }

  private poll(): void {
    this.polls++;
    if (this.freshTiles().length >= MIN_TILES) {
      const gen = this.generation;
      if (this.pollTimer !== null) window.clearInterval(this.pollTimer);
      this.pollTimer = null;
      void this.inject(gen);
    } else if (this.polls >= MAX_POLLS) {
      this.cancel();
    }
  }

  private async inject(gen: number): Promise<void> {
    const tiles = this.adapter.getRecommendationTiles();
    const fresh = this.freshTiles();
    // Wzorzec: świeży kafelek z już wczytaną miniaturą. Kafelki poniżej linii widoku
    // ładują obrazki dopiero przy przewinięciu, a klon takiego kafelka był bez miniatury.
    const template = (
      fresh.find((t) => t.element.querySelector("img.ytCoreImageLoaded")) ?? fresh[0]
    )?.element;
    if (!template) return;

    const seed = deriveSeed(ACTIVE_DEFAULTS.baseSeed, this.sessionId, this.nextRound());
    const fail = (reason: string, extra: Partial<InjectionRecord> = {}): void => {
      this.emit({
        injectionId: newId(),
        sessionId: this.sessionId,
        timestamp: now(),
        pageType: "watch",
        surface: "sidebar",
        strategy: ACTIVE_DEFAULTS.strategy,
        seed,
        poolSize: POOL.length,
        candidateCount: 0,
        contentId: null,
        category: null,
        targetPosition: null,
        status: "failed",
        reason,
        ...extra
      });
    };

    if (POOL.length === 0) {
      fail("pool-empty");
      return;
    }

    let watched: WatchedContent[];
    try {
      watched = await this.fetchWatched();
    } catch {
      // Bez profilu nie da się ocenić, co jest "niezwiązane": nie wstrzykujemy.
      if (gen === this.generation) fail("profile-unavailable");
      return;
    }
    if (gen !== this.generation) return; // użytkownik zdążył przejść dalej

    const profile = buildProfile(watched, POOL);
    const excludeIds = new Set<string>([...profile.watchedIds, ...tiles.map((t) => t.contentId)]);
    const currentId = this.adapter.getCurrentContentId();
    if (currentId) excludeIds.add(currentId);

    const positions = [...ACTIVE_DEFAULTS.sidebarPositions].sort((a, b) => a - b);
    const count = Math.min(ACTIVE_DEFAULTS.perPage, positions.length);
    const { chosen, candidateCount } = selectUnrelated(
      POOL,
      profile.categories,
      excludeIds,
      count,
      seed
    );
    if (chosen.length === 0) {
      fail("no-candidates", { candidateCount });
      return;
    }


    chosen.forEach((item, i) => this.insertOne(template, item, positions[i], seed, candidateCount));
  }

  private insertOne(
    template: Element,
    item: PoolItem,
    position: number,
    seed: number,
    candidateCount: number
  ): void {
    const injectionId = newId();
    const record = {
      injectionId,
      sessionId: this.sessionId,
      timestamp: now(),
      pageType: "watch" as const,
      surface: "sidebar" as const,
      strategy: ACTIVE_DEFAULTS.strategy,
      seed,
      poolSize: POOL.length,
      candidateCount,
      contentId: item.contentId,
      category: item.category,
      targetPosition: position
    };

    const anchor = this.adapter.getRecommendationTiles()[position];
    if (!anchor) {
      this.emit({ ...record, status: "failed", reason: "position-out-of-range" });
      return;
    }
    const el = buildInjectedTile(template, item, injectionId);
    if (!el) {
      this.emit({ ...record, status: "failed", reason: "template-structure-unexpected" });
      return;
    }

    anchor.element.before(el);

    const isIntact = (): boolean =>
      el.isConnected &&
      el.querySelector(`a[href*="/watch?v=${item.contentId}"]`) !== null &&
      (el.textContent ?? "").includes(item.title.slice(0, 12));


    const verify = window.setTimeout(() => {
      if (!isIntact()) {
        el.remove();
        this.emit({ ...record, status: "failed", reason: "render-check-failed" });
        return;
      }
      this.emit({ ...record, status: "inserted", reason: null });

      const watchSince = now();
      const guard = window.setInterval(() => {
        if (!isIntact()) {
          window.clearInterval(guard);
          el.remove();
          this.emit({ ...record, status: "failed", reason: "removed-after-insert" });
        } else if (now() - watchSince > GUARD_MS) {
          window.clearInterval(guard);
        }
      }, GUARD_POLL_MS);
      this.guardTimers.push(guard);
    }, VERIFY_DELAY_MS);
    this.verifyTimers.push(verify);
  }
}
