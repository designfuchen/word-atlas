import csv
import json
import tempfile
import unittest
from pathlib import Path

from atlas.export_rows import CSV_COLUMNS, INDEX_FIELDS, csv_row, index_row
from check_atlas_exports import DOWNLOAD_CSV, DOWNLOAD_JSON, INDEX_JSON, export_errors


class AtlasExportTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.entry = {
            "id": "wind", "w": "wind", "uk": "/wɪnd/", "us": "/wɪnd/", "cefr": "A1", "topic": "nature", "m": 1,
            "senses": [{"pos": "n.", "zh": "风", "en": "Moving air"}, {"pos": "v.", "zh": "缠绕", "en": "To wrap"}],
            "ex": [{"en": '"Wind," she said.\nIt grew stronger.', "zh": "她说，风变大了。"}],
            "col": [], "fam": [], "syn": [], "ant": [], "tip": "",
        }
        self.index = {
            "count": 1, "chunk": 100, "cefr": ["A1"], "topics": [["nature", "自然"]],
            "fields": INDEX_FIELDS, "words": [index_row(self.entry, ["A1"], {"nature": 0})],
        }
        self.download = {key: value for key, value in self.entry.items() if key != "m"}
        self.csv_entry = csv_row(self.entry)
        self.write_json(INDEX_JSON, self.index)
        self.write_json("public/atlas/entries/0.json", [self.entry])
        self.write_json(DOWNLOAD_JSON, [self.download])
        self.write_csv(self.csv_entry)

    def write_json(self, path, payload):
        destination = self.root / path
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_text(json.dumps(payload), encoding="utf-8")

    def write_csv(self, *entries):
        with (self.root / DOWNLOAD_CSV).open("w", encoding="utf-8", newline="") as destination:
            writer = csv.writer(destination)
            writer.writerow(CSV_COLUMNS)
            writer.writerows(entries)

    def test_matching_dataset_including_quoted_multiline_csv(self):
        self.assertEqual(list(export_errors(self.root)), [])

    def test_changed_fields_are_reported_in_each_representation(self):
        self.index["words"][0][7] = ""
        self.write_json(INDEX_JSON, self.index)
        self.download["uk"] = "/waɪnd/"
        self.write_json(DOWNLOAD_JSON, [self.download])
        self.csv_entry[9] = "风变小了。"
        self.write_csv(self.csv_entry)
        self.assertEqual(list(export_errors(self.root)), [
            "public/atlas/index.json: wind: more differs from the app entry",
            "data/word-atlas.json: wind: uk differs from the app entry",
            "data/word-atlas.csv: wind: example1_zh differs from the app entry",
        ])

    def test_missing_csv_entry_is_reported(self):
        self.write_csv()
        self.assertEqual(list(export_errors(self.root)), ["data/word-atlas.csv: expected 1 entries, found 0"])
