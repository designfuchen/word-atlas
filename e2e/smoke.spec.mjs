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

async function checkSpellingReorder(browser) {
  const context = await browser.newContext({
    viewport: { width: 375, height: 650 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: "reduce",
  });
  try {
    const id = "above-mentioned";
    const datasetId = "word-atlas-open";
    await context.addInitScript(({ datasetId, id }) => {
      localStorage.setItem("word-atlas:settings", JSON.stringify({ onboarded: true, splash: false, sfx: false }));
      localStorage.setItem(`word-atlas:v2:${datasetId}`, JSON.stringify({
        version: 2, datasetId, cards: {}, bookmarks: [], days: {}, typing: [], mistakes: [],
        session: {
          id: "spell-reorder", started: Date.now(), steps: [{ id, kind: "spell" }],
          index: 0, graded: {}, newIds: [id], reviewIds: [],
        },
      }));
    }, { datasetId, id });
    const spellPage = await context.newPage();
    const errors = attachErrorCollectors(spellPage);
    await spellPage.goto(`${BASE_URL}/#/learn`);
    const input = spellPage.locator(".spell-input");
    const slots = spellPage.locator(".slots");
    const scrambled = "bove-mentioneda";
    await input.fill(scrambled);
    await slots.scrollIntoViewIfNeeded();

    const session = await context.newCDPSession(spellPage);
    const touch = (type, point) => session.send("Input.dispatchTouchEvent", { type, touchPoints: point ? [point] : [] });
    const center = async (slot) => {
      const box = await slot.boundingBox();
      assert.ok(box);
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const from = await center(slots.locator(".slot.is-filled").last());
    const to = await center(slots.locator(".slot.is-filled").first());
    assert.ok(from.y > to.y, "Expected the last and first letters on different rows");

    await touch("touchStart", from);
    await touch("touchEnd");
    assert.equal(await input.inputValue(), scrambled, "A tap should not change spelling");

    await touch("touchStart", from);
    await slots.locator('[data-reorder="source"]').waitFor({ timeout: 2000 });
    await touch("touchCancel");
    await slots.locator('[data-reorder="source"]').waitFor({ state: "detached", timeout: 2000 });
    assert.equal(await input.inputValue(), scrambled, "Cancel should leave the original order intact");

    await touch("touchStart", from);
    await slots.locator('[data-reorder="source"]').waitFor({ timeout: 2000 });
    await touch("touchMove", to);
    await slots.locator('[data-reorder="target"]').waitFor({ timeout: 2000 });
    await touch("touchEnd");
    assert.equal(await input.inputValue(), id);

    await input.press("End");
    await input.press("Backspace");
    await input.press("d");
    assert.equal(await input.inputValue(), id, "Typing should continue after a drag");

    await spellPage.setViewportSize({ width: 375, height: 480 });
    await slots.scrollIntoViewIfNeeded();
    const swipeStart = await center(slots.locator(".slot.is-filled").first());
    const { before, max } = await spellPage.evaluate(() => ({
      before: window.scrollY,
      max: document.documentElement.scrollHeight - window.innerHeight,
    }));
    assert.ok(max > 16, "Expected vertical overflow with a short viewport");
    await session.send("Input.synthesizeScrollGesture", {
      ...swipeStart,
      yDistance: before > max / 2 ? 70 : -70,
      speed: 1000,
      gestureSourceType: "touch",
    });
    await spellPage.waitForFunction((y) => Math.abs(window.scrollY - y) > 8, before, { timeout: 3000 });
    assert.equal(await input.inputValue(), id, "Swiping to scroll should not reorder letters");

    await input.press("Enter");
    await spellPage.locator(".slot.is-ok").first().waitFor();
    assert.deepEqual(errors.pageErrors, []);
    assert.deepEqual(errors.consoleErrors, []);
    assert.deepEqual(errors.criticalHttpErrors, []);
  } finally {
    await context.close();
  }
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

    await runJourney("3. Learn Page starts a session and supports spelling reordering on touch", async () => {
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
      await checkSpellingReorder(browser);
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

    console.log("All 6 E2E smoke journeys passed with 0 pageerrors and 0 unexpected console errors.");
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
