import type { PageType, Surface } from "../../shared/types";

/** Link do filmu, w który użytkownik kliknął. */
export interface ClickedContent {
  contentId: string;
  link: Element;
  surface: Surface;
}

/** Kliknięcie w przycisk polubienia lub niepolubienia. */
export interface LikeAction {
  kind: "like" | "dislike";
  button: HTMLElement;
}

export interface RecommendationTile {
  element: Element;
  contentId: string;
  surface: Surface;
  position: number;
}


export const youtubeAdapter = {
  platform: "youtube" as const,

  getPageType(): PageType {
    const path = window.location.pathname;
    if (path === "/") return "home";
    if (path === "/watch") return "watch";
    if (path === "/results") return "search";
    return "other";
  },

  getCurrentContentId(): string | null {
    return new URLSearchParams(window.location.search).get("v");
  },

  getPlayer(): HTMLVideoElement | null {
    return document.querySelector("video.html5-main-video");
  },

  
  findLikeAction(target: EventTarget | null): LikeAction | null {
    if (!(target instanceof Element)) return null;
    const like = target.closest<HTMLElement>("ytd-watch-metadata like-button-view-model button");
    if (like) return { kind: "like", button: like };
    const dislike = target.closest<HTMLElement>("ytd-watch-metadata dislike-button-view-model button");
    if (dislike) return { kind: "dislike", button: dislike };
    return null;
  },

  countLikeButtons(): { all: number; inVideoActions: number } {
    const buttons = "like-button-view-model button, dislike-button-view-model button";
    return {
      all: document.querySelectorAll(buttons).length,
      inVideoActions: document.querySelectorAll(
        "ytd-watch-metadata like-button-view-model button, ytd-watch-metadata dislike-button-view-model button"
      ).length
    };
  },

  findClickedContent(target: EventTarget | null): ClickedContent | null {
    if (!(target instanceof Element)) return null;
    const link = target.closest<HTMLAnchorElement>('a[href*="/watch?v="]');
    if (!link) return null;
    const contentId = new URLSearchParams(link.search).get("v");
    if (!contentId) return null;
    return { contentId, link, surface: this.getSurfaceOf(link) };
  },

  getSurfaceOf(el: Element): Surface {
    if (el.closest("ytd-watch-next-secondary-results-renderer")) return "sidebar";
    if (el.closest(".ytp-endscreen-content, .ytp-ce-element, .ytp-autonav-endscreen-upnext-container")) {
      return "endscreen";
    }
    const pageType = this.getPageType();
    if (pageType === "home") return "home";
    if (pageType === "search") return "search";
    return "other";
  },


  getRawTileElements(): Element[] {
    const selector =
      this.getPageType() === "watch"
        ? "ytd-watch-next-secondary-results-renderer yt-lockup-view-model"
        : "ytd-rich-item-renderer";
    return Array.from(document.querySelectorAll(selector));
  },


  getRecommendationTiles(): RecommendationTile[] {
    const surface: Surface = this.getPageType() === "watch" ? "sidebar" : "home";
    const tiles: RecommendationTile[] = [];
    for (const element of this.getRawTileElements()) {
      const contentId = this.extractContentId(element);
      if (!contentId) continue;
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      tiles.push({ element, contentId, surface, position: tiles.length });
    }
    return tiles;
  },


  extractContentId(element: Element): string {
    const hostWithId = element.querySelector('[class*="content-id-"]');
    const match = hostWithId?.className.match(/content-id-([\w-]+)/);
    if (match) return match[1];

    const link = element.querySelector<HTMLAnchorElement>(
      'a[href*="/watch?v="]'
    );
    return new URLSearchParams(link?.search ?? "").get("v") ?? "";
  },

  onNavigateStart(cb: () => void): void {
    window.addEventListener("yt-navigate-start", cb);
  },

  onNavigate(cb: () => void): void {
    window.addEventListener("yt-navigate-finish", cb);
  }
};

export type PlatformAdapter = typeof youtubeAdapter;
