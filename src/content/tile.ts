import type { PoolItem } from "../active/algorithm";

export const INJECTED_ATTR = "data-rcl-injected";
export const INJECTION_ID_ATTR = "data-rcl-injection-id";

function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}


export function buildInjectedTile(
  template: Element,
  item: PoolItem,
  injectionId: string
): HTMLElement | null {
  const el = template.cloneNode(true) as HTMLElement;

  const links = el.querySelectorAll<HTMLAnchorElement>('a[href*="/watch?v="]');
  const img = el.querySelector<HTMLImageElement>(".ytThumbnailViewModelImage img");
  const titleSpan = el.querySelector<HTMLElement>(".ytLockupMetadataViewModelTitle span");
  if (links.length === 0 || !img || !titleSpan) return null;

  const duration = formatDuration(item.durationSec);

  // Link do filmu (zwykły adres względny: kliknięcie działa jak przy natywnym kafelku).
  links.forEach((a) => {
    a.setAttribute("href", `/watch?v=${item.contentId}`);
    if (a.hasAttribute("aria-label")) a.setAttribute("aria-label", `${item.title} ${duration}`);
  });

  // ID filmu w klasie hosta: stąd czytają je trackery (tak samo jak dla natywnych kafelków).
  el.querySelectorAll('[class*="content-id-"]').forEach((node) => {
    const cls = node.getAttribute("class") ?? "";
    node.setAttribute("class", cls.replace(/content-id-[\w-]+/, `content-id-${item.contentId}`));
  });

  // Miniatura.
  img.setAttribute("src", `https://i.ytimg.com/vi/${item.contentId}/hqdefault.jpg`);
  img.removeAttribute("srcset");
  img.setAttribute("alt", "");
  // Kafelki jeszcze nieprzewinięte nie mają tej klasy (YouTube dodaje ją po wczytaniu
  // obrazka), a bez niej miniatura pozostaje niewidoczna nawet z ustawionym src.
  img.classList.add("ytCoreImageLoaded");

  // Tytuł.
  titleSpan.textContent = item.title;
  const heading = el.querySelector<HTMLElement>(".ytLockupMetadataViewModelHeadingReset");
  heading?.setAttribute("title", item.title);
  heading?.setAttribute("aria-label", item.title);

  // Kanał: pierwszy wiersz metadanych. Drugi wiersz (wyświetlenia, wiek) wzorca
  // zawiera cudze liczby, więc ustawiamy go z puli (viewsLabel, ageLabel) albo usuwamy.
  const rows = el.querySelectorAll<HTMLElement>(".ytContentMetadataViewModelMetadataRow");
  const channel = rows[0]?.querySelector<HTMLElement>(".ytContentMetadataViewModelMetadataText");
  if (channel) channel.textContent = item.channelName;
  rows[0]?.querySelectorAll(".ytContentMetadataViewModelIcon").forEach((n) => n.remove());
  rows.forEach((row, i) => {
    if (i > 0) row.remove();
  });
  if (item.viewsLabel || item.ageLabel) {
    const statsRow = (rows[1] ?? null)?.cloneNode(true) as HTMLElement | null;
    // rows[1] został usunięty z el, ale nadal istnieje jako obiekt do sklonowania.
    if (statsRow) {
      const texts = statsRow.querySelectorAll<HTMLElement>(".ytContentMetadataViewModelMetadataText");
      const [viewsEl, ageEl] = [texts[0], texts[1]];
      if (viewsEl) {
        if (item.viewsLabel) {
          viewsEl.textContent = item.viewsLabel;
          viewsEl.setAttribute("aria-label", item.viewsLabel);
        } else viewsEl.remove();
      }
      if (ageEl) {
        if (item.ageLabel) ageEl.textContent = item.ageLabel;
        else {
          ageEl.remove();
          statsRow.querySelector(".ytContentMetadataViewModelDelimiter")?.remove();
        }
      }
      if (!item.viewsLabel) statsRow.querySelector(".ytContentMetadataViewModelDelimiter")?.remove();
      rows[0]?.after(statsRow);
    }
  }

  // Czas trwania na miniaturze.
  const badge = el.querySelector<HTMLElement>(
    ".ytThumbnailBottomOverlayViewModelBadgeContainer .ytBadgeShapeText"
  );
  if (badge) {
    badge.textContent = duration;
    badge.closest("badge-shape")?.setAttribute("aria-label", duration);
  }

  // Nakładki specyficzne dla wzorca: pasek postępu oglądania i plakietka "Nowość".
  el.querySelectorAll(
    "yt-thumbnail-overlay-progress-bar-view-model, yt-thumbnail-overlay-badge-view-model"
  ).forEach((n) => n.remove());

  el.setAttribute(INJECTED_ATTR, "1");
  el.setAttribute(INJECTION_ID_ATTR, injectionId);
  return el;
}
