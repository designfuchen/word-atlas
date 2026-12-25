import type { Atlas, WordRef } from "../atlas/types";
import { isMastered } from "./srs";
import type { Progress } from "./store";

/** RFC 4180 CSV field escaping. */
export function csvEscape(value: string): string {
  if (/[",\r\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

export interface AnkiExport {
  csv: string;
  count: number;
}

/** Export studied and bookmarked words as an Anki-ready UTF-8 CSV. */
export function exportAnkiCsv(atlas: Atlas, progress: Progress): AnkiExport {
  const bookmarkSet = new Set(progress.bookmarks);
  const mistakeSet = new Set(progress.mistakes);
  const ids = new Set<string>([...Object.keys(progress.cards), ...progress.bookmarks]);
  const refs = [...ids]
    .map((id) => atlas.byId.get(id))
    .filter((r): r is WordRef => !!r)
    .sort((a, b) => a.order - b.order);

  // Anki's Basic note type maps the first two columns by position. A #columns
  // directive would require matching field names, which vary by Anki language.
  const header = [
    "#separator:Comma",
    "#html:false",
    "#tags column:7",
    "# Word,Meaning,IPA,CEFR,Topic,Status,Tags",
  ];
  const rows = refs.map((ref) => {
    const card = progress.cards[ref.id];
    const mastered = isMastered(card);
    const meaning = [ref.zh, ...(ref.more ? ref.more.split("|") : [])].filter(Boolean).join("；");
    const cefr = atlas.cefr[ref.cefr] ?? "";
    const topicPair = atlas.topics[ref.topic];
    const topicKey = topicPair?.[0] ?? "";
    const topicName = topicPair?.[1] ?? "";
    const status = card ? (mastered ? "已掌握" : "学习中") : "收藏";
    const tags = [
      "word-atlas",
      cefr,
      topicKey,
      card ? (mastered ? "mastered" : "learning") : "",
      bookmarkSet.has(ref.id) ? "bookmarked" : "",
      mistakeSet.has(ref.id) ? "mistake" : "",
    ]
      .filter(Boolean)
      .join(" ");
    return [ref.word, meaning, ref.ipa, cefr, topicName, status, tags].map(csvEscape).join(",");
  });

  return {
    csv: `\uFEFF${[...header, ...rows].join("\r\n")}\r\n`,
    count: refs.length,
  };
}
