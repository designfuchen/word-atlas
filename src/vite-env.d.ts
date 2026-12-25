/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Optional external CDN base URL for decoupled atlas data & media (e.g. https://cdn.example.com/atlas). */
  readonly VITE_ATLAS_BASE_URL?: string;
  /** UI locale chosen at build time (default "zh"); see src/i18n/index.ts. */
  readonly VITE_LOCALE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
