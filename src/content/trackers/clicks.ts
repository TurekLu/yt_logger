import type { PlatformAdapter } from "../adapters/youtube";
import type { Impression, TrackedEvent } from "../../shared/types";
import { newId, now } from "../../shared/utils";
import { setPendingSelection } from "../selection";

type Emit = (event: TrackedEvent) => void;
type LookupImpression = (contentId: string) => Impression | null;


export class ClicksTracker {
  private adapter: PlatformAdapter;
  private sessionId: string;
  private emit: Emit;
  private lookupImpression: LookupImpression;
  private listening = false;

  constructor(
    adapter: PlatformAdapter,
    sessionId: string,
    emit: Emit,
    lookupImpression: LookupImpression
  ) {
    this.adapter = adapter;
    this.sessionId = sessionId;
    this.emit = emit;
    this.lookupImpression = lookupImpression;
  }

  start(): void {
    if (this.listening) return;
    document.addEventListener("click", this.onClick, true);
    this.listening = true;
  }

  stop(): void {
    document.removeEventListener("click", this.onClick, true);
    this.listening = false;
  }

  private onClick = (event: MouseEvent): void => {
    if (event.button !== 0) return; // tylko lewy przycisk myszy

    const hit = this.adapter.findClickedContent(event.target);
    if (!hit) return;

    const tile = this.adapter
      .getRecommendationTiles()
      .find((t) => t.element.contains(hit.link));

    const tileContentId = tile ? this.adapter.extractContentId(tile.element) : hit.contentId;
    const impression = this.lookupImpression(tileContentId);
    const impressionId = impression?.impressionId ?? null;

    setPendingSelection(hit.contentId, impressionId);

    this.emit({
      eventId: newId(),
      sessionId: this.sessionId,
      timestamp: now(),
      eventType: "click",
      contentId: tileContentId,
      impressionId,
      data: {
        surface: impression?.surface ?? tile?.surface ?? hit.surface,
        position: impression?.position ?? tile?.position,
        hadImpression: impression !== null,
        ...(tileContentId !== hit.contentId ? { targetVideoId: hit.contentId } : {})
      }
    });
  };
}
