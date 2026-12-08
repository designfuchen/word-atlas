/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Optional external CDN base URL for decoupled atlas data & media (e.g. https://cdn.example.com/atlas). */
  readonly VITE_ATLAS_BASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
