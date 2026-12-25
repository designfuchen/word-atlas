"""Field order and projections shared by the dataset builder and validator."""

INDEX_FIELDS = ["id", "word", "zh", "ipa", "cefr", "topic", "media", "more"]
CSV_COLUMNS = [
    "id", "word", "ipa_uk", "ipa_us", "cefr", "topic", "meanings_zh", "definition_en",
    "example1_en", "example1_zh", "example2_en", "example2_zh", "collocations",
    "word_family", "synonyms", "antonyms", "tip_zh",
]


def index_row(entry, levels, topic_index):
    glosses = [f'{s["pos"]} {s["zh"]}'.strip() for s in entry["senses"]]
    # Remaining senses are used by the atlas search.
    return [
        entry["id"], entry["w"], glosses[0], entry["uk"] or entry["us"],
        levels.index(entry["cefr"]), topic_index[entry["topic"]], entry["m"],
        "|".join(glosses[1:]),
    ]


def csv_row(entry):
    first, second = (entry["ex"] + [{"en": "", "zh": ""}] * 2)[:2]
    return [
        entry["id"], entry["w"], entry["uk"], entry["us"], entry["cefr"], entry["topic"],
        " | ".join(f'{s["pos"]} {s["zh"]}' for s in entry["senses"]),
        " | ".join(s["en"] for s in entry["senses"]),
        first["en"], first["zh"], second["en"], second["zh"],
        " ; ".join(entry["col"]), " ; ".join(entry["fam"]),
        ", ".join(entry["syn"]), ", ".join(entry["ant"]), entry["tip"],
    ]
