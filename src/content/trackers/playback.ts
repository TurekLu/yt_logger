import type { PlatformAdapter } from "../adapters/youtube";
import type { TrackedEvent } from "../../shared/types";
import { newId, now } from "../../shared/utils";
import { activateWatch } from "../selection";

type Emit = (event: TrackedEvent) => void;

/** Dlaczego oglądanie się zakończyło — trafia do danych jako endReason. */
type EndReason = "ended" | "navigation" | "stopped" | "unload";


export class PlaybackTracker {
  private adapter: PlatformAdapter;
  private emit: Emit;
  private sessionId: string;

  private currentVideo: HTMLVideoElement | null = null;
  private currentContentId: string | null = null;
  private currentImpressionId: string | null = null; // impresja, z której wybrano ten film
  private lastPlaybackType: string | null = null;
  private watchedSeconds = 0;
  private lastTimeUpdate: number | null = null;
  private lastKnownDuration = 0;
  private teardownFns: Array<() => void> = [];

  constructor(adapter: PlatformAdapter, sessionId: string, emit: Emit) {
    this.adapter = adapter;
    this.sessionId = sessionId;
    this.emit = emit;
  }

  start(): void {
    this.attachToCurrentPlayer();
  }

  stop(reason: EndReason = "stopped"): void {
    this.finishCurrentWatch(reason);
    this.detachListeners();
  }

  onNavigate(): void {
 
    if (
      this.currentVideo &&
      this.adapter.getPageType() === "watch" &&
      this.adapter.getCurrentContentId() === this.currentContentId
    ) {
      return;
    }
    this.finishCurrentWatch("navigation");
    this.attachToCurrentPlayer();
  }

  private detachListeners(): void {
    this.teardownFns.forEach((fn) => fn());
    this.teardownFns = [];
  }

  private attachToCurrentPlayer(): void {
    this.detachListeners();

    if (this.adapter.getPageType() !== "watch") return;

    const video = this.adapter.getPlayer();
    if (!video) return; 

    this.currentVideo = video;
    this.currentContentId = this.adapter.getCurrentContentId();
    this.currentImpressionId = this.currentContentId
      ? activateWatch(this.currentContentId)
      : null;
    this.watchedSeconds = 0;
    this.lastTimeUpdate = null;
    this.lastKnownDuration = 0;
    this.lastPlaybackType = null;
    this.rememberDuration();

    const onPlay = () => this.emitPlaybackEvent("play");
    const onPause = () => this.emitPlaybackEvent("pause");
    const onSeeked = () => this.emitPlaybackEvent("seek");
    const onTimeUpdate = () => {
      this.rememberDuration();
      this.accumulateWatchedTime();
    };
    const onDurationChange = () => this.rememberDuration();
    const onEnded = () => this.finishCurrentWatch("ended");

    video.addEventListener("play", onPlay);
    video.addEventListener("pause", onPause);
    video.addEventListener("seeked", onSeeked);
    video.addEventListener("timeupdate", onTimeUpdate);
    video.addEventListener("durationchange", onDurationChange);
    video.addEventListener("ended", onEnded);


    if (!video.paused && !video.ended && video.readyState >= 2) {
      this.emitPlaybackEvent("play");
    }

    this.teardownFns.push(() => {
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("timeupdate", onTimeUpdate);
      video.removeEventListener("durationchange", onDurationChange);
      video.removeEventListener("ended", onEnded);
    });
  }


  private rememberDuration(): void {
    const d = this.currentVideo?.duration;
    if (d && Number.isFinite(d) && d > 0) this.lastKnownDuration = d;
  }

  private accumulateWatchedTime(): void {
    if (!this.currentVideo || this.currentVideo.paused) return;
    const t = this.currentVideo.currentTime;
    if (this.lastTimeUpdate !== null && t > this.lastTimeUpdate) {
      const delta = t - this.lastTimeUpdate;
      if (delta < 2) this.watchedSeconds += delta; // pomija skoki (seek)
    }
    this.lastTimeUpdate = t;
  }

  private emitPlaybackEvent(eventType: "play" | "pause" | "seek"): void {
    if (!this.currentVideo || !this.currentContentId) return;
    if (eventType === "play" && this.lastPlaybackType === "play") return;
    this.lastPlaybackType = eventType;
    this.emit({
      eventId: newId(),
      sessionId: this.sessionId,
      timestamp: now(),
      eventType,
      contentId: this.currentContentId,
      impressionId: this.currentImpressionId,
      data: { currentTime: this.currentVideo.currentTime }
    });
  }

  private finishCurrentWatch(reason: EndReason): void {
    if (!this.currentVideo || !this.currentContentId) return;
    this.rememberDuration();
    this.emit({
      eventId: newId(),
      sessionId: this.sessionId,
      timestamp: now(),
      eventType: "watch_end",
      contentId: this.currentContentId,
      impressionId: this.currentImpressionId,
      data: {
        watchedSeconds: Math.round(this.watchedSeconds),
        duration: Math.round(this.lastKnownDuration),
        completed: reason === "ended",
        endReason: reason
      }
    });
    this.currentVideo = null;
    this.currentContentId = null;
    this.currentImpressionId = null;
  }
}
