import type { PlatformAdapter } from "../adapters/youtube";
import type { TrackedEvent } from "../../shared/types";
import { newId, now } from "../../shared/utils";
import { getActiveImpressionId } from "../selection";

type Emit = (event: TrackedEvent) => void;


export class LikesTracker {
  private adapter: PlatformAdapter;
  private sessionId: string;
  private emit: Emit;
  private listening = false;

  constructor(adapter: PlatformAdapter, sessionId: string, emit: Emit) {
    this.adapter = adapter;
    this.sessionId = sessionId;
    this.emit = emit;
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
    if (this.adapter.getPageType() !== "watch") return;

    const action = this.adapter.findLikeAction(event.target);
    if (!action) return;

    const contentId = this.adapter.getCurrentContentId();
    if (!contentId) return;

    const clickedAt = now();
    // Atrybut aria-pressed aktualizuje się chwilę PO kliknięciu.
    window.setTimeout(() => {
      const pressed = action.button.getAttribute("aria-pressed");
      this.emit({
        eventId: newId(),
        sessionId: this.sessionId,
        timestamp: clickedAt,
        eventType: action.kind,
        contentId,
        impressionId: getActiveImpressionId(contentId),
        data: { active: pressed === null ? null : pressed === "true" }
      });
    }, 300);
  };
}
