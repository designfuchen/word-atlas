import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

// sound.ts reads Vite's import.meta.env.BASE_URL, which Node does not define.
registerHooks({
  load(url, context, nextLoad) {
    const out = nextLoad(url, context);
    if (!url.endsWith("/src/lib/sound.ts")) return out;
    return { ...out, source: String(out.source).replaceAll("import.meta.env.BASE_URL", '"/"') };
  },
});

const { cue } = await import("./sound");

test("a cue that failed to load is fetched again next time, and a loaded one is cached", async () => {
  let started = 0;
  const node = () => ({ gain: { value: 0 }, buffer: null, connect: (n: unknown) => n, start: () => started++ });
  class FakeAudioContext {
    state = "running";
    destination = {};
    createGain = node;
    createBufferSource = node;
    decodeAudioData = async () => ({});
  }
  const origFetch = globalThis.fetch;
  const origWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { AudioContext: FakeAudioContext } });
  let calls = 0;
  let online = false;
  globalThis.fetch = async () => {
    calls++;
    return online ? new Response(new ArrayBuffer(8)) : new Response(null, { status: 503 });
  };
  try {
    await cue("flip");
    assert.equal(calls, 1);
    assert.equal(started, 0);

    online = true;
    await cue("flip");
    assert.equal(calls, 2);
    assert.equal(started, 1);

    await cue("flip");
    assert.equal(calls, 2);
    assert.equal(started, 2);
  } finally {
    globalThis.fetch = origFetch;
    if (origWindow) Object.defineProperty(globalThis, "window", origWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
