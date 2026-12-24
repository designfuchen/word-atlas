import { duck } from "./sound";

export interface MediaMeta {
  title: string;
  artist?: string;
  album?: string;
  artwork?: string | null;
}

export interface MediaHandlers {
  play?: (() => void) | null;
  pause?: (() => void) | null;
  previoustrack?: (() => void) | null;
  nexttrack?: (() => void) | null;
  stop?: (() => void) | null;
}

export interface PlaylistTrack {
  id: string;
  url: string | null;
  text: string;
  accent?: "uk" | "us";
  title: string;
  artist?: string;
  artwork?: string | null;
}

export type RepeatMode = "all" | "one" | "none";

export interface PlaylistState {
  tracks: PlaylistTrack[];
  index: number;
  playing: boolean;
  paused: boolean;
  repeat: RepeatMode;
  rate: number;
}

/** Minimal HTMLAudioElement surface needed by AudioPlaylist (also easy to stub in unit tests). */
export interface AudioElementLike {
  src: string;
  playbackRate: number;
  currentTime: number;
  readonly paused: boolean;
  readonly ended: boolean;
  preload?: string;
  play(): Promise<void>;
  pause(): void;
  addEventListener(type: "ended" | "error", listener: () => void): void;
  removeEventListener(type: "ended" | "error", listener: () => void): void;
}

export interface PlaylistOptions {
  accent?: "uk" | "us";
  rate?: number;
  repeat?: RepeatMode;
  /** Silent breathing gap between tracks, played on the same audio element so background tabs stay active. */
  gapMs?: number;
  startIndex?: number;
  onTrackChange?: (track: PlaylistTrack | null, index: number) => void;
  createAudio?: () => AudioElementLike | null;
}

const DEFAULT_ALBUM = "词光 · Word Atlas";
const MEDIA_ACTIONS = [
  "play",
  "pause",
  "previoustrack",
  "nexttrack",
  "stop",
] as const;

let current: HTMLAudioElement | null = null;
let token = 0;
let activePlaylist: AudioPlaylist | null = null;

function resolveUrl(src: string): string {
  try {
    if (typeof location !== "undefined" && location.href) {
      return new URL(src, location.href).href;
    }
  } catch {
    /* keep raw src */
  }
  return src;
}

/** Safely update the OS Media Session metadata and transport action handlers. */
export function updateMediaSession(
  meta: MediaMeta | null,
  handlers?: MediaHandlers,
) {
  if (
    typeof navigator === "undefined" ||
    !("mediaSession" in navigator) ||
    !navigator.mediaSession
  )
    return;
  const ms = navigator.mediaSession;
  try {
    if (meta === null) {
      ms.metadata = null;
      ms.playbackState = "none";
    } else if (typeof MediaMetadata !== "undefined") {
      const art = meta.artwork ? [{ src: resolveUrl(meta.artwork) }] : [];
      ms.metadata = new MediaMetadata({
        title: meta.title,
        artist: meta.artist ?? "",
        album: meta.album ?? DEFAULT_ALBUM,
        artwork: art,
      });
    }
  } catch {
    /* mediaSession metadata unsupported */
  }
  if (handlers) {
    for (const action of MEDIA_ACTIONS) {
      if (action in handlers) {
        try {
          ms.setActionHandler(action, handlers[action] ?? null);
        } catch {
          /* action unsupported in this browser */
        }
      }
    }
  }
}

/** Safely update navigator.mediaSession.playbackState. */
export function setMediaPlaybackState(state: MediaSessionPlaybackState) {
  if (
    typeof navigator === "undefined" ||
    !("mediaSession" in navigator) ||
    !navigator.mediaSession
  )
    return;
  try {
    navigator.mediaSession.playbackState = state;
  } catch {
    /* ignore */
  }
}

const silenceCache = new Map<number, string>();

function encodeBase64(bytes: Uint8Array): string {
  if (typeof btoa === "function") {
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }
  return Buffer.from(bytes).toString("base64");
}

/**
 * Generates a compact 8kHz 8-bit unsigned mono PCM silent WAV data URI.
 * Playing this brief silent clip on the same HTMLAudioElement between tracks
 * keeps Chrome/Safari/Edge advancing via `ended` events even when minimized,
 * avoiding aggressively throttled background `setTimeout` chains.
 */
export function createSilenceWavUrl(durationMs = 650): string {
  const clamped = Math.max(50, Math.min(5000, Math.round(durationMs)));
  const cached = silenceCache.get(clamped);
  if (cached) return cached;

  const sampleRate = 8000;
  const numSamples = Math.max(1, Math.round((sampleRate * clamped) / 1000));
  const dataSize = numSamples;
  const buf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);

  const writeAscii = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++)
      view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate, true); // ByteRate = SampleRate * 1 * 8/8
  view.setUint16(32, 1, true); // BlockAlign
  view.setUint16(34, 8, true); // BitsPerSample
  writeAscii(36, "data");
  view.setUint32(40, dataSize, true);
  bytes.fill(0x80, 44); // 0x80 is digital silence for 8-bit unsigned PCM

  const url = `data:audio/wav;base64,${encodeBase64(bytes)}`;
  silenceCache.set(clamped, url);
  return url;
}

function cancelSpeech() {
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
}

function stopSingleShot() {
  token++;
  current?.pause();
  current = null;
  cancelSpeech();
}

export function stopAudio() {
  stopSingleShot();
  if (activePlaylist?.getState().playing) {
    activePlaylist.pause();
  }
  duck(false);
}

function speakUtterance(
  text: string,
  accent: "uk" | "us",
  rate: number,
): Promise<"device" | "unsupported"> {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return Promise.resolve("unsupported");
  }
  const u = new SpeechSynthesisUtterance(text);
  u.lang = accent === "uk" ? "en-GB" : "en-US";
  u.rate = rate * 0.95;
  const voices = window.speechSynthesis
    .getVoices()
    .filter((v) => v.lang.replace("_", "-") === u.lang);
  const best =
    voices.find((v) => /premium|enhanced|natural|google/i.test(v.name)) ||
    voices[0];
  if (best) u.voice = best;
  return new Promise<"device">((r) => {
    u.onend = () => r("device");
    u.onerror = () => r("device");
    window.speechSynthesis.speak(u);
  });
}

/** Play a recording, falling back to the device voice. Resolves when playback ends. */
export async function play(
  url: string | null | undefined,
  text: string,
  accent: "uk" | "us" = "uk",
  rate = 1,
  meta?: MediaMeta,
) {
  if (activePlaylist?.getState().playing) {
    activePlaylist.pause();
  }
  stopSingleShot();
  const mine = ++token;
  duck(true);
  if (meta || !activePlaylist) {
    updateMediaSession({
      title: meta?.title ?? text,
      artist: meta?.artist,
      album: meta?.album ?? DEFAULT_ALBUM,
      artwork: meta?.artwork,
    });
    setMediaPlaybackState("playing");
  }
  try {
    return await speak(mine, url, text, accent, rate);
  } finally {
    if (mine === token) {
      duck(false);
      if (!activePlaylist) setMediaPlaybackState("none");
    }
  }
}

async function speak(
  mine: number,
  url: string | null | undefined,
  text: string,
  accent: "uk" | "us",
  rate: number,
) {
  if (url && typeof Audio !== "undefined") {
    const a = new Audio(url);
    a.playbackRate = rate;
    current = a;
    try {
      await a.play();
      await new Promise<void>((resolve, reject) => {
        a.onended = () => resolve();
        a.onpause = () => resolve();
        a.onerror = () => reject(a.error);
      });
      return "recorded" as const;
    } catch {
      if (mine !== token) return "stopped" as const;
      current = null;
    }
  }
  return speakUtterance(text, accent, rate);
}

/**
 * Background-resilient audio loop controller driven by HTMLAudioElement `ended` events
 * and wired to the OS Media Session API.
 */
export class AudioPlaylist {
  private state: PlaylistState;
  private defaultAccent: "uk" | "us";
  private gapMs: number;
  private onTrackChange?: (track: PlaylistTrack | null, index: number) => void;
  private createAudio: () => AudioElementLike | null;
  private el: AudioElementLike | null = null;
  private phase: "idle" | "track" | "gap" | "speech" = "idle";
  private runId = 0;
  private consecutiveNoMedia = 0;
  private listeners = new Set<() => void>();
  private readonly handleEndedBound: () => void;
  private readonly handleErrorBound: () => void;

  constructor(tracks: PlaylistTrack[] = [], options: PlaylistOptions = {}) {
    this.defaultAccent = options.accent ?? "uk";
    this.gapMs = options.gapMs ?? 650;
    this.onTrackChange = options.onTrackChange;
    this.createAudio =
      options.createAudio ??
      (() => {
        if (typeof Audio === "undefined") return null;
        const a = new Audio();
        a.preload = "auto";
        return a;
      });
    this.state = {
      tracks: [...tracks],
      index: Math.max(
        0,
        Math.min(options.startIndex ?? 0, Math.max(0, tracks.length - 1)),
      ),
      playing: false,
      paused: false,
      repeat: options.repeat ?? "all",
      rate: options.rate ?? 1,
    };
    this.handleEndedBound = () => this.onAudioEnded();
    this.handleErrorBound = () => this.onAudioError();
  }

  getState(): PlaylistState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(patch: Partial<PlaylistState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  private ensureElement(): AudioElementLike | null {
    if (!this.el) {
      this.el = this.createAudio();
      if (this.el) {
        this.el.addEventListener("ended", this.handleEndedBound);
        this.el.addEventListener("error", this.handleErrorBound);
      }
    }
    return this.el;
  }

  private bindMediaSession(track: PlaylistTrack) {
    updateMediaSession(
      {
        title: track.title,
        artist: track.artist,
        album: DEFAULT_ALBUM,
        artwork: track.artwork,
      },
      {
        play: () => this.resume(),
        pause: () => this.pause(),
        previoustrack: () => this.prev(),
        nexttrack: () => this.next(),
        stop: () => this.stop(),
      },
    );
  }

  start(index?: number) {
    if (this.state.tracks.length === 0) {
      this.stop();
      return;
    }
    const target = index ?? this.state.index;
    this.consecutiveNoMedia = 0;
    this.playIndex(target);
  }

  jump(index: number) {
    if (this.state.tracks.length === 0) return;
    this.consecutiveNoMedia = 0;
    this.playIndex(index);
  }

  next() {
    const len = this.state.tracks.length;
    if (len === 0) return;
    const nextIdx = (this.state.index + 1) % len;
    this.consecutiveNoMedia = 0;
    this.playIndex(nextIdx);
  }

  prev() {
    const len = this.state.tracks.length;
    if (len === 0) return;
    const prevIdx = (this.state.index - 1 + len) % len;
    this.consecutiveNoMedia = 0;
    this.playIndex(prevIdx);
  }

  pause() {
    if (!this.state.playing) return;
    this.runId++;
    this.el?.pause();
    cancelSpeech();
    if (this.phase !== "track") this.phase = "idle";
    duck(false);
    setMediaPlaybackState("paused");
    this.emit({ playing: false, paused: true });
  }

  resume() {
    if (this.state.playing || this.state.tracks.length === 0) return;
    const track = this.state.tracks[this.state.index];
    if (!track) return;

    if (
      activePlaylist &&
      activePlaylist !== this &&
      activePlaylist.getState().playing
    ) {
      activePlaylist.pause();
    }
    activePlaylist = this;
    stopSingleShot();

    const el = this.el;
    if (
      this.phase === "track" &&
      el &&
      el.src &&
      el.paused &&
      !el.ended &&
      el.currentTime > 0
    ) {
      const myRun = ++this.runId;
      duck(true);
      this.bindMediaSession(track);
      setMediaPlaybackState("playing");
      this.emit({ playing: true, paused: false });
      el.play().catch(() => {
        if (myRun === this.runId && this.state.playing) {
          this.playIndex(this.state.index);
        }
      });
      return;
    }

    this.consecutiveNoMedia = 0;
    this.playIndex(this.state.index);
  }

  toggle() {
    if (this.state.playing) this.pause();
    else this.resume();
  }

  setRepeat(mode: RepeatMode) {
    if (this.state.repeat === mode) return;
    this.emit({ repeat: mode });
  }

  setRate(rate: number) {
    const clamped = Math.max(0.5, Math.min(2, rate));
    if (this.el && this.phase === "track") {
      this.el.playbackRate = clamped;
    }
    this.emit({ rate: clamped });
  }

  setTracks(tracks: PlaylistTrack[], startIndex = 0) {
    const wasPlaying = this.state.playing;
    const clamped = tracks.length
      ? Math.max(0, Math.min(startIndex, tracks.length - 1))
      : 0;
    this.emit({ tracks: [...tracks], index: clamped });
    if (tracks.length === 0) {
      this.stop();
    } else if (wasPlaying) {
      this.playIndex(clamped);
    }
  }

  stop() {
    this.runId++;
    this.phase = "idle";
    if (this.el) {
      this.el.pause();
    }
    cancelSpeech();
    if (activePlaylist === this) {
      activePlaylist = null;
      duck(false);
      updateMediaSession(null, {
        play: null,
        pause: null,
        previoustrack: null,
        nexttrack: null,
        stop: null,
      });
    }
    if (this.state.playing || this.state.paused) {
      this.emit({ playing: false, paused: false });
    }
  }

  destroy() {
    this.stop();
    if (this.el) {
      this.el.removeEventListener("ended", this.handleEndedBound);
      this.el.removeEventListener("error", this.handleErrorBound);
      this.el.src = "";
      this.el = null;
    }
    this.listeners.clear();
  }

  private playIndex(rawIndex: number) {
    const len = this.state.tracks.length;
    if (len === 0) {
      this.stop();
      return;
    }
    const idx = ((rawIndex % len) + len) % len;
    const track = this.state.tracks[idx];

    if (
      activePlaylist &&
      activePlaylist !== this &&
      activePlaylist.getState().playing
    ) {
      activePlaylist.pause();
    }
    activePlaylist = this;
    stopSingleShot();

    const myRun = ++this.runId;
    this.el?.pause();
    cancelSpeech();

    duck(true);
    this.bindMediaSession(track);
    setMediaPlaybackState("playing");
    this.emit({ index: idx, playing: true, paused: false });
    this.onTrackChange?.(track, idx);

    const el = this.ensureElement();
    if (track.url && el) {
      this.phase = "track";
      el.src = track.url;
      el.playbackRate = this.state.rate;
      el.play().then(
        () => {
          if (myRun === this.runId) this.consecutiveNoMedia = 0;
        },
        () => {
          if (myRun !== this.runId || !this.state.playing) return;
          void this.fallbackSpeech(track, myRun);
        },
      );
      return;
    }

    void this.fallbackSpeech(track, myRun);
  }

  private async fallbackSpeech(track: PlaylistTrack, myRun: number) {
    this.phase = "speech";
    const result = await speakUtterance(
      track.text,
      track.accent ?? this.defaultAccent,
      this.state.rate,
    );
    if (myRun !== this.runId || !this.state.playing) return;
    if (result === "unsupported") {
      this.consecutiveNoMedia++;
      // Prevent tight infinite recursion if an environment has neither Audio nor SpeechSynthesis.
      if (this.consecutiveNoMedia >= this.state.tracks.length) {
        this.finish();
        return;
      }
    } else {
      this.consecutiveNoMedia = 0;
    }
    this.afterTrackCompleted(myRun);
  }

  private hasNextTrack(): boolean {
    if (this.state.tracks.length === 0) return false;
    if (this.state.repeat === "all" || this.state.repeat === "one") return true;
    return this.state.index + 1 < this.state.tracks.length;
  }

  private afterTrackCompleted(myRun: number) {
    if (myRun !== this.runId || !this.state.playing) return;
    if (!this.hasNextTrack()) {
      this.finish();
      return;
    }
    const el = this.ensureElement();
    if (this.gapMs > 0 && el) {
      this.phase = "gap";
      el.src = createSilenceWavUrl(this.gapMs);
      el.playbackRate = 1;
      el.play().catch(() => {
        if (myRun === this.runId && this.state.playing) {
          this.advanceAfterGap();
        }
      });
      return;
    }
    this.advanceAfterGap();
  }

  private onAudioEnded() {
    if (!this.state.playing) return;
    const myRun = this.runId;
    if (this.phase === "track") {
      this.afterTrackCompleted(myRun);
    } else if (this.phase === "gap") {
      this.advanceAfterGap();
    }
  }

  private onAudioError() {
    if (!this.state.playing) return;
    const myRun = this.runId;
    if (this.phase === "track") {
      const track = this.state.tracks[this.state.index];
      if (track) void this.fallbackSpeech(track, myRun);
    } else if (this.phase === "gap") {
      this.advanceAfterGap();
    }
  }

  private advanceAfterGap() {
    if (!this.state.playing || this.state.tracks.length === 0) return;
    if (this.state.repeat === "one") {
      this.playIndex(this.state.index);
    } else if (this.state.index + 1 < this.state.tracks.length) {
      this.playIndex(this.state.index + 1);
    } else if (this.state.repeat === "all") {
      this.playIndex(0);
    } else {
      this.finish();
    }
  }

  private finish() {
    this.runId++;
    this.phase = "idle";
    this.el?.pause();
    cancelSpeech();
    duck(false);
    setMediaPlaybackState("paused");
    this.emit({ playing: false, paused: false });
  }
}

/** Create and immediately start a background-resilient audio loop playlist. */
export function playLoop(
  tracks: PlaylistTrack[],
  options?: PlaylistOptions,
): AudioPlaylist {
  const playlist = new AudioPlaylist(tracks, options);
  playlist.start(options?.startIndex ?? 0);
  return playlist;
}
