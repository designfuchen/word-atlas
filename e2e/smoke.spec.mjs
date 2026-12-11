#!/usr/bin/env node
/**
 * Playwright E2E smoke test suite for Word Atlas.
 *
 * Runs against a locally spawned `vite preview` server serving `dist/` and
 * verifies core user journeys with zero uncaught JS exceptions (`pageerror`)
 * and zero unexpected console errors. Sparse-excluded local media assets
 * (`public/atlas/img/`, `thumb/`, `audio/`, `brand/`, `sfx/`) may return 404
 * in lightweight local clones and are ignored in resource-error checks.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOST = "127.0.0.1";
const PORT = Number(process.env.E2E_PORT || 4173);
const BASE_URL = `http://${HOST}:${PORT}`;

const EXPECTED_MEDIA_404_RE = /\/(?:atlas\/(?:img|thumb|audio)|brand|sfx|local)\//;

function isExpectedMediaConsoleError(msg) {
  const text = msg.text();
  const url = msg.location()?.url || "";
  if (EXPECTED_MEDIA_404_RE.test(url) || EXPECTED_MEDIA_404_RE.test(text)) return true;
  if (/status of 404/i.test(text) && !/\/(?:atlas\/index\.json|atlas\/entries\/|assets\/)/.test(url)) {
    return true;
  }
  return false;
}

function ensureDistBuilt() {
  const distIndex = path.join(ROOT, "dist", "index.html");
  if (fs.existsSync(distIndex)) return;
  console.log("dist/index.html not found; running `npm run build`...");
  const res = spawnSync(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "build"], {
    cwd: ROOT,
    stdio: "inherit",
  });
  if (res.status !== 0) {
    throw new Error(`npm run build failed with exit code ${res.status}`);
  }
}

async function waitForServer(url, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Preview server is still starting.
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for preview server at ${url}`);
}

function startPreviewServer() {
  const viteBin = path.join(ROOT, "node_modules", "vite", "bin", "vite.js");
  const child = spawn(process.execPath, [viteBin, "preview", "--host", HOST, "--port", String(PORT), "--strictPort"], {
    cwd: ROOT,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });
  return {
    child,
    getStderr: () => stderr,
  };
}

async function stopPreviewServer(child) {
  if (!child || child.exitCode !== null || child.killed) return;
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // Ignore if already exited.
      }
      resolve();
    }, 3000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      child.kill("SIGTERM");
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

async function launchBrowser() {
  const execPath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  if (execPath) {
    return chromium.launch({ headless: true, executablePath: execPath });
  }
  try {
    return await chromium.launch({ headless: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!/Executable doesn't exist/i.test(msg)) throw err;
    // Fallback to locally installed Google Chrome when Playwright-managed browser isn't downloaded.
    return chromium.launch({ headless: true, channel: "chrome" });
  }
}

function attachErrorCollectors(page) {
  const pageErrors = [];
  const consoleErrors = [];
  const criticalHttpErrors = [];

  page.on("pageerror", (err) => {
    pageErrors.push(err instanceof Error ? `${err.name}: ${err.message}` : String(err));
  });
  page.on("console", (msg) => {
    if (msg.type() === "error" && !isExpectedMediaConsoleError(msg)) {
      consoleErrors.push(`${msg.text()} (${msg.location()?.url || "unknown"})`);
    }
  });
  page.on("response", (res) => {
    const status = res.status();
    const url = res.url();
    if (status >= 400 && !EXPECTED_MEDIA_404_RE.test(url)) {
      criticalHttpErrors.push(`${status} ${url}`);
    }
  });

  return { pageErrors, consoleErrors, criticalHttpErrors };
}

async function dismissSplashAndOnboarding(page) {
  await page.locator(".app").waitFor({ state: "visible", timeout: 15_000 });

  // Splash is lazy-loaded and appears once per day on root route `#/`.
  const splashSkip = page.locator(".splash .splash-skip");
  if (await splashSkip.waitFor({ state: "visible", timeout: 3_000 }).then(() => true).catch(() => false)) {
    await splashSkip.click();
    await page.locator(".splash").waitFor({ state: "detached", timeout: 6_000 });
  }

  // Onboarding is also lazy-loaded and appears on first visit once Splash closes.
  const onboardBtn = page.locator(".onboard button.btn-primary");
  if (await onboardBtn.waitFor({ state: "visible", timeout: 3_000 }).then(() => true).catch(() => false)) {
    await onboardBtn.click();
    await page.locator(".onboard").waitFor({ state: "detached", timeout: 5_000 });
  }
}

async function runJourney(name, fn) {
  const t0 = Date.now();
  await fn();
  console.log(`  PASS  ${name} (${Date.now() - t0}ms)`);
}

async function main() {
  ensureDistBuilt();

  const { child: server, getStderr } = startPreviewServer();
  let browser = null;

  const cleanupSignal = async () => {
    await browser?.close().catch(() => {});
    await stopPreviewServer(server);
    process.exit(1);
  };
  process.once("SIGINT", cleanupSignal);
  process.once("SIGTERM", cleanupSignal);

  try {
    await waitForServer(BASE_URL);
    browser = await launchBrowser();
    console.log(`Running E2E smoke tests against ${BASE_URL} (Chromium ${browser.version()})`);

    // Desktop context for journeys 1-5 (reducedMotion keeps Splash/CSS/ViewTransitions deterministic in CI).
    const desktop = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      reducedMotion: "reduce",
    });
    const page = await desktop.newPage();
    const desktopErrors = attachErrorCollectors(page);

    await runJourney("1. Today Page renders greeting & daily journey card", async () => {
      await page.goto(`${BASE_URL}/#/`, { waitUntil: "domcontentloaded" });
      await dismissSplashAndOnboarding(page);

      const greeting = page.locator("header.greet h1.display");
      await greeting.waitFor({ state: "visible", timeout: 10_000 });
      const greetText = (await greeting.textContent())?.trim() || "";
      assert.match(greetText, /探索者/, `Expected greeting to include 探索者, got: ${greetText}`);

      const journey = page.locator("section.journey");
      await journey.waitFor({ state: "visible", timeout: 10_000 });
      const cta = journey.locator(".journey-actions .btn-primary");
      await cta.waitFor({ state: "visible", timeout: 5_000 });
      assert.ok(((await cta.textContent()) || "").trim().length > 0, "Expected non-empty journey CTA");
    });

    await runJourney("2. Atlas Search & multi-sense lookup ('缠绕' -> 'wind' sheet)", async () => {
      await page.goto(`${BASE_URL}/#/atlas`, { waitUntil: "domcontentloaded" });
      await page.locator(".page.atlas").waitFor({ state: "visible", timeout: 10_000 });

      const searchInput = page.locator('.page.atlas input[placeholder*="搜索"]');
      await searchInput.waitFor({ state: "visible", timeout: 5_000 });
      await searchInput.fill("缠绕");

      // PR #41: secondary Chinese sense "缠绕" must match headword "wind".
      const windTile = page
        .locator(".vgrid button.tile")
        .filter({ has: page.locator(".tile-word", { hasText: /^wind$/ }) })
        .first();
      await windTile.waitFor({ state: "visible", timeout: 10_000 });
      await windTile.click();

      const sheet = page.locator('.sheet[role="dialog"]');
      await sheet.waitFor({ state: "visible", timeout: 10_000 });

      const headword = sheet.locator(".headword");
      await headword.waitFor({ state: "visible", timeout: 10_000 });
      assert.equal((await headword.textContent())?.trim(), "wind", "Expected word sheet headword to be 'wind'");

      const senses = sheet.locator("ol.senses li");
      const senseCount = await senses.count();
      assert.ok(senseCount >= 2, `Expected multiple senses for 'wind', got ${senseCount}`);
      const sensesText = (await sheet.locator("ol.senses").textContent()) || "";
      assert.match(sensesText, /缠绕/, `Expected 'wind' senses to contain '缠绕', got: ${sensesText}`);

      await sheet.locator("button.sheet-close").click();
      await sheet.waitFor({ state: "detached", timeout: 5_000 });
    });

    await runJourney("3. Learn Page starts session and renders word card or quiz", async () => {
      await page.goto(`${BASE_URL}/#/`, { waitUntil: "domcontentloaded" });
      const startBtn = page.locator("section.journey .journey-actions .btn-primary");
      await startBtn.waitFor({ state: "visible", timeout: 10_000 });
      await startBtn.click();

      await page.locator(".learn .learn-stage").waitFor({ state: "visible", timeout: 10_000 });
      const stepView = page.locator(".learn-stage .intro, .learn-stage .quiz").first();
      await stepView.waitFor({ state: "visible", timeout: 10_000 });

      if (await page.locator(".learn-stage .intro").isVisible()) {
        const hw = (await page.locator(".learn-stage .intro .headword").textContent())?.trim() || "";
        assert.ok(hw.length > 0, "Expected non-empty headword on Learn intro card");
      } else {
        await page.locator(".learn-stage .quiz .prompt").waitFor({ state: "visible", timeout: 5_000 });
      }

      // Pause and return to Today cleanly.
      await page.locator('.learn-top button[aria-label="暂停并返回"]').click();
      await page.locator(".page.today").waitFor({ state: "visible", timeout: 10_000 });
    });

    await runJourney("4. Practice Page renders studio & starts typing stage", async () => {
      await page.goto(`${BASE_URL}/#/practice`, { waitUntil: "domcontentloaded" });
      await page.locator(".page.practice").waitFor({ state: "visible", timeout: 10_000 });

      const modeCount = await page.locator(".mode-cards .mode-card").count();
      assert.equal(modeCount, 3, `Expected 3 practice mode cards, got ${modeCount}`);

      const startRound = page.locator(".page.practice button.btn-primary", { hasText: "开始一轮" });
      await startRound.waitFor({ state: "visible", timeout: 5_000 });
      assert.ok(await startRound.isEnabled(), "Expected '开始一轮' button to be enabled");
      await startRound.click();

      await page.locator(".page.practice.typing .typing-stage").waitFor({ state: "visible", timeout: 10_000 });
      await page.locator(".typing-stage input.typing-input").waitFor({ state: "attached", timeout: 5_000 });
    });

    await runJourney("5. Me Page renders semantic <dl class='stat-strip'> & settings", async () => {
      await page.goto(`${BASE_URL}/#/me`, { waitUntil: "domcontentloaded" });
      await page.locator(".page.me").waitFor({ state: "visible", timeout: 10_000 });

      const statStrip = page.locator("dl.stat-strip");
      await statStrip.waitFor({ state: "visible", timeout: 5_000 });
      const dtCount = await statStrip.locator("dt").count();
      const ddCount = await statStrip.locator("dd").count();
      assert.equal(dtCount, 5, `Expected 5 <dt> entries in dl.stat-strip, got ${dtCount}`);
      assert.equal(ddCount, 5, `Expected 5 <dd> entries in dl.stat-strip, got ${ddCount}`);

      const settingsPanel = page.locator("section.panel.settings");
      await settingsPanel.waitFor({ state: "visible", timeout: 5_000 });
      const switchCount = await settingsPanel.locator('input[role="switch"]').count();
      assert.ok(switchCount >= 4, `Expected >= 4 settings switches, got ${switchCount}`);
      const segmentedButtons = await settingsPanel.locator(".segmented button").count();
      assert.ok(segmentedButtons >= 10, `Expected settings segmented controls, got ${segmentedButtons}`);
    });

    assert.deepEqual(desktopErrors.pageErrors, [], `Desktop uncaught pageerrors: ${desktopErrors.pageErrors.join("; ")}`);
    assert.deepEqual(desktopErrors.consoleErrors, [], `Desktop unexpected console errors: ${desktopErrors.consoleErrors.join("; ")}`);
    assert.deepEqual(desktopErrors.criticalHttpErrors, [], `Desktop critical HTTP errors: ${desktopErrors.criticalHttpErrors.join("; ")}`);
    await desktop.close();

    // Mobile context (375x812) for journey 6.
    const mobile = await browser.newContext({
      viewport: { width: 375, height: 812 },
      reducedMotion: "reduce",
    });
    const mPage = await mobile.newPage();
    const mobileErrors = attachErrorCollectors(mPage);

    await runJourney("6. Mobile viewport (375x812) renders Today & Atlas without horizontal overflow", async () => {
      await mPage.goto(`${BASE_URL}/#/`, { waitUntil: "domcontentloaded" });
      await dismissSplashAndOnboarding(mPage);
      await mPage.locator(".page.today section.journey").waitFor({ state: "visible", timeout: 10_000 });
      await mPage.locator("nav.tabbar").waitFor({ state: "visible", timeout: 5_000 });

      const todayMetrics = await mPage.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      assert.ok(
        todayMetrics.scrollWidth <= todayMetrics.clientWidth + 2,
        `Mobile Today overflow: scrollWidth=${todayMetrics.scrollWidth} > clientWidth=${todayMetrics.clientWidth} + 2`,
      );

      await mPage.goto(`${BASE_URL}/#/atlas`, { waitUntil: "domcontentloaded" });
      await mPage.locator(".page.atlas .vgrid").waitFor({ state: "visible", timeout: 10_000 });

      const atlasMetrics = await mPage.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      assert.ok(
        atlasMetrics.scrollWidth <= atlasMetrics.clientWidth + 2,
        `Mobile Atlas overflow: scrollWidth=${atlasMetrics.scrollWidth} > clientWidth=${atlasMetrics.clientWidth} + 2`,
      );
    });

    assert.deepEqual(mobileErrors.pageErrors, [], `Mobile uncaught pageerrors: ${mobileErrors.pageErrors.join("; ")}`);
    assert.deepEqual(mobileErrors.consoleErrors, [], `Mobile unexpected console errors: ${mobileErrors.consoleErrors.join("; ")}`);
    assert.deepEqual(mobileErrors.criticalHttpErrors, [], `Mobile critical HTTP errors: ${mobileErrors.criticalHttpErrors.join("; ")}`);
    await mobile.close();

    await runJourney("7. CEFR packs report a failed cache write and retry the missing audio", async () => {
      const context = await browser.newContext({
        serviceWorkers: "block",
        reducedMotion: "reduce",
        viewport: { width: 375, height: 812 },
        colorScheme: "dark",
      });
      try {
        const index = JSON.parse(fs.readFileSync(path.join(ROOT, "dist/atlas/index.json"), "utf8"));
        index.words = index.words.filter((row) => row[4] === 0 && (row[6] & 2)).slice(0, 2);
        index.count = index.words.length;
        const missingAudio = `/atlas/audio/uk/${index.words[1][0]}.mp3`;
        await context.route("**/atlas/index.json", (route) => route.fulfill({ json: index }));
        await context.route("**/atlas/entries/0.json", (route) => route.fulfill({ json: [] }));
        const audioRequests = [];
        await context.route("**/atlas/audio/uk/*.mp3", (route) => {
          audioRequests.push(new URL(route.request().url()).pathname);
          return route.fulfill({ contentType: "audio/mpeg", body: Buffer.from([1, 2, 3]) });
        });
        await context.addInitScript((audioPath) => {
          const put = Cache.prototype.put;
          Cache.prototype.put = function (request, response) {
            if (!sessionStorage.getItem("allow-cache-write") && request.url.endsWith(audioPath)) {
              return Promise.reject(new DOMException("Test quota exceeded", "QuotaExceededError"));
            }
            return put.call(this, request, response);
          };
        }, missingAudio);

        const packPage = await context.newPage();
        await packPage.goto(`${BASE_URL}/#/me`);
        await dismissSplashAndOnboarding(packPage);
        const a1 = packPage.locator(".offline-card").filter({ has: packPage.getByText("A1", { exact: true }) });
        await a1.getByRole("button", { name: "缓存离线包" }).click();
        await packPage.getByText(/已缓存 2\/3 项/).waitFor({ state: "visible", timeout: 5_000 });
        assert.equal(await a1.locator(".offline-badge").count(), 0);

        audioRequests.length = 0;
        await packPage.evaluate(() => sessionStorage.setItem("allow-cache-write", "1"));
        await a1.getByRole("button", { name: "缓存离线包" }).click();
        await a1.getByText("已缓存 · 英").waitFor({ state: "visible" });
        assert.deepEqual(audioRequests, [missingAudio]);
        await packPage.reload();
        await a1.getByText("已缓存 · 英").waitFor({ state: "visible" });

        await packPage.evaluate(async (audioPath) => {
          const cache = await caches.open("atlas-v2-pack-media");
          await cache.delete(new URL(audioPath, location.href));
        }, missingAudio);
        await packPage.reload();
        await a1.getByRole("button", { name: "缓存离线包" }).waitFor({ state: "visible", timeout: 5_000 });
        assert.equal(await a1.locator(".offline-badge").count(), 0);
      } finally {
        await context.close();
      }
    });

    await runJourney("8. Pack pronunciation serves byte ranges offline", async () => {
      const context = await browser.newContext();
      try {
        const audioPath = "/atlas/audio/uk/offline-pack-test.mp3";
        const offlinePage = await context.newPage();
        await offlinePage.goto(`${BASE_URL}/#/me`);
        await offlinePage.waitForFunction(() => navigator.serviceWorker.controller !== null);
        await offlinePage.evaluate(async (url) => {
          const cache = await caches.open("atlas-v2-pack-media");
          await cache.put(url, new Response(Uint8Array.of(10, 20, 30, 40), { headers: { "Content-Type": "audio/mpeg" } }));
        }, audioPath);

        await context.setOffline(true);
        const result = await offlinePage.evaluate(async (url) => {
          const response = await fetch(url, { headers: { Range: "bytes=1-2" } });
          return {
            status: response.status,
            range: response.headers.get("Content-Range"),
            bytes: Array.from(new Uint8Array(await response.arrayBuffer())),
          };
        }, audioPath);
        assert.deepEqual(result, { status: 206, range: "bytes 1-2/4", bytes: [20, 30] });
      } finally {
        await context.close();
      }
    });

    console.log("All 8 E2E smoke journeys passed.");
  } catch (err) {
    const serverErr = getStderr().trim();
    if (serverErr) {
      console.error("Preview server stderr:\n" + serverErr);
    }
    throw err;
  } finally {
    await browser?.close().catch(() => {});
    await stopPreviewServer(server);
  }
}

main().catch((err) => {
  console.error("E2E smoke suite failed:", err);
  process.exit(1);
});
