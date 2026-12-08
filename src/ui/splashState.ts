import { dayKey, store } from "../store/store";

export const SPLASH_SEEN_KEY = "word-atlas:splash";

/** Lightweight check kept out of Splash.tsx so Splash itself can be lazy-loaded. */
export function shouldShowSplash() {
  if (!store.get().settings.splash) return false;
  const h = location.hash.replace(/^#\/?/, "");
  if (h && !h.startsWith("?")) return false; // deep links go straight to content
  try {
    return localStorage.getItem(SPLASH_SEEN_KEY) !== dayKey();
  } catch {
    return true;
  }
}
