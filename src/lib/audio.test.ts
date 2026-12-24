import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import type { AudioElementLike, PlaylistTrack } from "./audio";

// Stub sound.ts (which references Vite's import.meta.env.BASE_URL) and CSS imports for Node unit tests.
registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith("/src/lib/sound.ts")) {
      return {
        format: "module",
        shortCircuit: true,
        source: "export function duck() {}",
      };
    }
    if (url.endsWith(".css")) {
      return { format: "module", shortCircuit: true, source: "" };
    }
    return nextLoad(url, context);
  },
});

const audioMod = await import("./audio");
const shareMod = await import("../ui/share");
const lookupMod = await import("../ui/WordLookup");

class FakeAudio implements AudioElementLike {
  src = "";
  playbackRate = 1;
  currentTime = 0;
  paused = true;
  ended = false;
  preload = "auto";
  playCalls: string[] = [];
  private listeners: Record<"ended" | "error", Set<() => void>> = {
    ended: new Set(),
    error: new Set(),
  };

  async play() {
    this.paused = false;
    this.ended = false;
    this.playCalls.push(this.src);
  }

  pause() {
    this.paused = true;
  }

  addEventListener(type: "ended" | "error", listener: () => void) {
    this.listeners[type].add(listener);
  }

  removeEventListener(type: "ended" | "error", listener: () => void) {
    this.listeners[type].delete(listener);
  }

  emit(type: "ended" | "error") {
    if (type === "ended") {
      this.ended = true;
      this.paused = true;
    }
    for (const fn of [...this.listeners[type]]) fn();
  }
}

const SAMPLE_TRACKS: PlaylistTrack[] = [
  {
    id: "w1",
    url: "/audio/w1.mp3",
    text: "library",
    title: "library",
    artist: "图书馆 · A2",
    artwork: "/img/w1.webp",
  },
  {
    id: "w2",
    url: "/audio/w2.mp3",
    text: "horizon",
    title: "horizon",
    artist: "地平线 · B2",
    artwork: "/img/w2.webp",
  },
  {
    id: "w3",
    url: "/audio/w3.mp3",
    text: "lantern",
    title: "lantern",
    artist: "灯笼 · B1",
    artwork: null,
  },
];

test("createSilenceWavUrl generates a valid cached 8-bit PCM RIFF/WAVE data URI", () => {
  const url = audioMod.createSilenceWavUrl(200);
  assert.equal(url, audioMod.createSilenceWavUrl(200));
  assert.ok(url.startsWith("data:audio/wav;base64,"));
  const buf = Buffer.from(url.slice("data:audio/wav;base64,".length), "base64");
  assert.equal(buf.subarray(0, 4).toString("ascii"), "RIFF");
  assert.equal(buf.subarray(8, 12).toString("ascii"), "WAVE");
  assert.equal(buf.subarray(36, 40).toString("ascii"), "data");
  assert.equal(buf.length, 44 + 1600); // 8000 Hz * 0.2s = 1600 bytes
  assert.equal(buf[44], 0x80);
  assert.equal(buf[buf.length - 1], 0x80);
});

test("updateMediaSession updates metadata and handlers safely, tolerating unsupported actions", () => {
  const origNav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const origMeta = Object.getOwnPropertyDescriptor(globalThis, "MediaMetadata");

  const bound = new Map<string, (() => void) | null>();
  const fakeSession = {
    metadata: null as unknown,
    playbackState: "none" as MediaSessionPlaybackState,
    setActionHandler(action: string, handler: (() => void) | null) {
      if (action === "stop") throw new TypeError("unsupported");
      bound.set(action, handler);
    },
  };

  class FakeMediaMetadata {
    init: MediaMetadataInit;
    constructor(init: MediaMetadataInit) {
      this.init = init;
    }
  }

  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { mediaSession: fakeSession },
  });
  Object.defineProperty(globalThis, "MediaMetadata", {
    configurable: true,
    value: FakeMediaMetadata,
  });

  try {
    const onNext = () => {};
    audioMod.updateMediaSession(
      { title: "lantern", artist: "灯笼 · B1", artwork: "/img/lantern.webp" },
      { nexttrack: onNext, stop: () => {} },
    );
    const meta = fakeSession.metadata as FakeMediaMetadata;
    assert.equal(meta.init.title, "lantern");
    assert.equal(meta.init.artist, "灯笼 · B1");
    assert.equal(meta.init.album, "词光 · Word Atlas");
    assert.equal(meta.init.artwork?.[0]?.src, "/img/lantern.webp");
    assert.equal(bound.get("nexttrack"), onNext);

    audioMod.setMediaPlaybackState("playing");
    assert.equal(fakeSession.playbackState, "playing");

    audioMod.updateMediaSession(null, { nexttrack: null });
    assert.equal(fakeSession.metadata, null);
    assert.equal(fakeSession.playbackState, "none");
    assert.equal(bound.get("nexttrack"), null);
  } finally {
    if (origNav) Object.defineProperty(globalThis, "navigator", origNav);
    else delete (globalThis as Record<string, unknown>).navigator;
    if (origMeta) Object.defineProperty(globalThis, "MediaMetadata", origMeta);
    else delete (globalThis as Record<string, unknown>).MediaMetadata;
  }
});

test("AudioPlaylist advances through tracks via ended events using silent WAV gap on the same element", async () => {
  const fake = new FakeAudio();
  const seen: number[] = [];
  const pl = audioMod.playLoop(SAMPLE_TRACKS, {
    gapMs: 250,
    repeat: "all",
    createAudio: () => fake,
    onTrackChange: (_t, idx) => seen.push(idx),
  });

  await Promise.resolve();
  assert.equal(pl.getState().playing, true);
  assert.equal(pl.getState().index, 0);
  assert.equal(fake.src, "/audio/w1.mp3");

  // Track 0 ends -> plays silent gap on same audio element
  fake.emit("ended");
  assert.ok(fake.src.startsWith("data:audio/wav;base64,"));
  assert.equal(pl.getState().index, 0);

  // Silent gap ends -> advances to Track 1
  fake.emit("ended");
  assert.equal(pl.getState().index, 1);
  assert.equal(fake.src, "/audio/w2.mp3");

  // Switch to repeat-one -> stays on Track 1 after gap
  pl.setRepeat("one");
  fake.emit("ended"); // track 1 ends -> gap
  fake.emit("ended"); // gap ends -> replays track 1
  assert.equal(pl.getState().index, 1);

  // Manual next wraps cleanly and repeat: "none" finishes after last track
  pl.setRepeat("none");
  pl.next();
  assert.equal(pl.getState().index, 2);
  fake.emit("ended"); // last track ends -> finishes without gap
  assert.equal(pl.getState().playing, false);
  assert.deepEqual(seen, [0, 1, 1, 2]);

  pl.destroy();
});

test("AudioPlaylist pause, resume, prev, and stop work reliably", async () => {
  const fake = new FakeAudio();
  const pl = new audioMod.AudioPlaylist(SAMPLE_TRACKS, {
    gapMs: 100,
    createAudio: () => fake,
  });
  pl.start(0);
  await Promise.resolve();
  fake.currentTime = 0.4;

  pl.pause();
  assert.equal(pl.getState().playing, false);
  assert.equal(pl.getState().paused, true);
  assert.equal(fake.paused, true);

  pl.resume();
  assert.equal(pl.getState().playing, true);
  assert.equal(pl.getState().paused, false);

  pl.prev();
  assert.equal(pl.getState().index, 2);
  assert.equal(fake.src, "/audio/w3.mp3");

  pl.stop();
  assert.equal(pl.getState().playing, false);
  assert.equal(pl.getState().paused, false);
  pl.destroy();
});

test("play falls back to the device voice when the recording fails after it started", async () => {
  const names = ["window", "Audio", "SpeechSynthesisUtterance"] as const;
  const saved = names.map((n) => [n, Object.getOwnPropertyDescriptor(globalThis, n)] as const);
  const spoken: string[] = [];
  class FailingAudio {
    playbackRate = 1;
    error = new Error("network");
    onerror: (() => void) | null = null;
    async play() {
      setTimeout(() => this.onerror?.(), 0);
    }
    pause() {}
  }
  class Utterance {
    onend: (() => void) | null = null;
    constructor(public text: string) {}
  }
  const speechSynthesis = {
    getVoices: () => [],
    cancel() {},
    speak(u: Utterance) {
      spoken.push(u.text);
      u.onend?.();
    },
  };
  const values = { window: { speechSynthesis }, Audio: FailingAudio, SpeechSynthesisUtterance: Utterance };
  for (const n of names) Object.defineProperty(globalThis, n, { configurable: true, value: values[n] });
  // Without the fallback the promise never settles, so race it against a timer.
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      audioMod.play("/audio/w1.mp3", "library"),
      new Promise((r) => (timer = setTimeout(() => r("pending"), 500))),
    ]);
    assert.equal(result, "device");
    assert.deepEqual(spoken, ["library"]);
  } finally {
    clearTimeout(timer);
    for (const [n, d] of saved) {
      if (d) Object.defineProperty(globalThis, n, d);
      else Reflect.deleteProperty(globalThis, n);
    }
  }
});

test("shareOrDownloadPng falls back to PNG download on non-AbortError and respects AbortError", async () => {
  const origNav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const origDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
  const origWin = Object.getOwnPropertyDescriptor(globalThis, "window");
  const origCreateUrl = URL.createObjectURL;
  const origRevokeUrl = URL.revokeObjectURL;

  let clickedDownload = "";
  const fakeAnchor = {
    href: "",
    download: "",
    click() {
      clickedDownload = this.download;
    },
  };
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { createElement: () => fakeAnchor },
  });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { setTimeout: () => 0 },
  });
  URL.createObjectURL = () => "blob:test";
  URL.revokeObjectURL = () => {};

  const blob = new Blob(["png"], { type: "image/png" });

  try {
    // 1. AbortError -> user cancelled, no download
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        canShare: () => true,
        share: async () => {
          const e = new Error("cancelled");
          e.name = "AbortError";
          throw e;
        },
      },
    });
    clickedDownload = "";
    assert.equal(
      await shareMod.shareOrDownloadPng(blob, "card.png", "saved"),
      "cancelled",
    );
    assert.equal(clickedDownload, "");

    // 2. Non-AbortError -> falls back to download
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        canShare: () => true,
        share: async () => {
          const e = new Error("Not allowed");
          e.name = "NotAllowedError";
          throw e;
        },
      },
    });
    clickedDownload = "";
    assert.equal(
      await shareMod.shareOrDownloadPng(blob, "card.png", "saved"),
      "downloaded",
    );
    assert.equal(clickedDownload, "card.png");

    // 3. Successful share
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        canShare: () => true,
        share: async () => {},
      },
    });
    assert.equal(
      await shareMod.shareOrDownloadPng(blob, "card.png", "saved"),
      "shared",
    );
  } finally {
    URL.createObjectURL = origCreateUrl;
    URL.revokeObjectURL = origRevokeUrl;
    if (origNav) Object.defineProperty(globalThis, "navigator", origNav);
    else delete (globalThis as Record<string, unknown>).navigator;
    if (origDoc) Object.defineProperty(globalThis, "document", origDoc);
    else delete (globalThis as Record<string, unknown>).document;
    if (origWin) Object.defineProperty(globalThis, "window", origWin);
    else delete (globalThis as Record<string, unknown>).window;
  }
});

test("lookupWordInAtlas resolves exact matches, irregulars, and common inflections while excluding self", () => {
  const mk = (id: string, word: string) => ({
    id,
    word,
    zh: word,
    ipa: "",
    cefr: 0,
    topic: 0,
    media: 0,
    order: 0,
  });
  const byWord = new Map(
    ["library", "study", "make", "stop", "watch", "book", "teach", "live"].map(
      (w, i) => [w, mk(`id-${i}`, w)],
    ),
  );
  const atlas = { byWord };

  assert.equal(lookupMod.lookupWordInAtlas(atlas, "Library")?.word, "library");
  assert.equal(
    lookupMod.lookupWordInAtlas(atlas, "libraries")?.word,
    "library",
  );
  assert.equal(lookupMod.lookupWordInAtlas(atlas, "studied")?.word, "study");
  assert.equal(lookupMod.lookupWordInAtlas(atlas, "making")?.word, "make");
  assert.equal(lookupMod.lookupWordInAtlas(atlas, "stopped")?.word, "stop");
  assert.equal(lookupMod.lookupWordInAtlas(atlas, "watches")?.word, "watch");
  assert.equal(lookupMod.lookupWordInAtlas(atlas, "books")?.word, "book");
  assert.equal(lookupMod.lookupWordInAtlas(atlas, "lived")?.word, "live");
  assert.equal(lookupMod.lookupWordInAtlas(atlas, "taught")?.word, "teach");
  // Self exclusion
  assert.equal(lookupMod.lookupWordInAtlas(atlas, "library", "id-0"), null);
});
