#!/usr/bin/env python3
"""Check that the downloadable JSON and CSV match the app's compiled dataset."""

import csv
import json
import sys
from itertools import islice
from pathlib import Path

from atlas.export_rows import CSV_COLUMNS, INDEX_FIELDS, csv_row, index_row

ROOT = Path(__file__).resolve().parents[1]
DOWNLOAD_JSON = "data/word-atlas.json"
DOWNLOAD_CSV = "data/word-atlas.csv"
INDEX_JSON = "public/atlas/index.json"
MISSING = object()


def read_json(root, relative_path):
    return json.loads((root / relative_path).read_text(encoding="utf-8"))


def compare_row(path, word_id, columns, expected, actual):
    if not isinstance(actual, list):
        yield f"{path}: {word_id}: expected a row"
        return
    if len(actual) != len(expected):
        yield f"{path}: {word_id}: expected {len(expected)} fields, found {len(actual)}"
    for field, wanted, got in zip(columns, expected, actual):
        if wanted != got:
            yield f"{path}: {word_id}: {field} differs from the app entry"


def export_errors(root):
    index = read_json(root, INDEX_JSON)
    if index.get("fields") != INDEX_FIELDS:
        yield f"{INDEX_JSON}: unexpected field names or order"
    entries = []
    for chunk in range(0, index["count"], index["chunk"]):
        entries.extend(read_json(root, f'public/atlas/entries/{chunk // index["chunk"]}.json'))

    downloads = read_json(root, DOWNLOAD_JSON)
    if not isinstance(downloads, list):
        raise ValueError(f"{DOWNLOAD_JSON}: expected an array of entries")
    with (root / DOWNLOAD_CSV).open(encoding="utf-8", newline="") as source:
        rows = list(csv.reader(source, strict=True))
    if not rows or rows[0] != CSV_COLUMNS:
        yield f"{DOWNLOAD_CSV}: unexpected column names or order"
    csv_entries = rows[1:]

    for path, count in [
        (INDEX_JSON, len(index["words"])),
        (DOWNLOAD_JSON, len(downloads)),
        (DOWNLOAD_CSV, len(csv_entries)),
    ]:
        if count != len(entries):
            yield f"{path}: expected {len(entries)} entries, found {count}"

    topic_index = {key: offset for offset, (key, _) in enumerate(index["topics"])}
    for entry, row in zip(entries, index["words"]):
        yield from compare_row(
            INDEX_JSON, entry["id"], INDEX_FIELDS, index_row(entry, index["cefr"], topic_index), row,
        )

    for entry, downloaded in zip(entries, downloads):
        word_id = entry["id"]
        if not isinstance(downloaded, dict):
            yield f"{DOWNLOAD_JSON}: {word_id}: expected an entry object"
            continue
        # Media flags are used in the app's chunks and omitted in the download.
        entry_data = {key: value for key, value in entry.items() if key != "m"}
        for field in sorted(entry_data.keys() | downloaded.keys()):
            if entry_data.get(field, MISSING) != downloaded.get(field, MISSING):
                yield f"{DOWNLOAD_JSON}: {word_id}: {field} differs from the app entry"

    for entry, row in zip(entries, csv_entries):
        yield from compare_row(DOWNLOAD_CSV, entry["id"], CSV_COLUMNS, csv_row(entry), row)


def main():
    try:
        errors = list(islice(export_errors(ROOT), 51))
    except (OSError, ValueError, csv.Error) as exc:
        print(f"Cannot validate atlas exports: {exc}", file=sys.stderr)
        return 1
    if errors:
        print("\n".join(errors[:50]), file=sys.stderr)
        if len(errors) > 50:
            print("Additional differences omitted.", file=sys.stderr)
        return 1
    print("Atlas index, entry chunks, and downloadable JSON and CSV agree.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
