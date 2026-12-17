import { zh } from "./zh";

export type MessageKey = keyof typeof zh;
export type Messages = Record<MessageKey, string>;

// An edition adds src/i18n/<locale>.ts (typed as Messages) and lists it here.
// Vite inlines VITE_LOCALE at build time, so the other locales are dropped from the bundle.
const locales: Record<string, Messages> = { zh };

// `?.` keeps this importable from Node unit tests, where import.meta.env is undefined.
export const LOCALE = import.meta.env?.VITE_LOCALE || "zh";

const messages = locales[LOCALE];
if (!messages)
  throw new Error(
    `VITE_LOCALE=${LOCALE}: add src/i18n/${LOCALE}.ts and list it in src/i18n/index.ts`,
  );

export function t(
  key: MessageKey,
  vars?: Record<string, string | number>,
): string {
  const text = messages[key];
  return vars
    ? text.replace(/\{(\w+)\}/g, (match, name: string) =>
        name in vars ? String(vars[name]) : match,
      )
    : text;
}
