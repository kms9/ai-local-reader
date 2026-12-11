#!/usr/bin/env python3
"""
Builds and validates:
  1. modules/local-media-tts/android/src/main/assets/lexicon-cmu-diff.txt
     - Derived from official cmusphinx/cmudict (BSD-2-Clause)
     - Includes ONLY words missing from Kokoro's lexicon-us-en.txt and our curated lexicon-tech-en.txt
     - Deterministically converts ARPAbet -> Kokoro/Matcha Misaki IPA and validates 100% against tokens.txt
  2. Validates modules/local-media-tts/android/src/main/assets/lexicon-tech-en.txt
     - Ensures zero invalid phonemes against both Kokoro and Matcha tokens.txt
"""
import argparse
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS_DIR = os.path.join(ROOT, "modules/local-media-tts/android/src/main/assets")
TECH_LEX_PATH = os.path.join(ASSETS_DIR, "lexicon-tech-en.txt")
CMU_DIFF_OUT = os.path.join(ASSETS_DIR, "lexicon-cmu-diff.txt")

# Deterministic ARPAbet -> Kokoro Misaki IPA mapping (all symbols verified in Kokoro & Matcha tokens.txt)
CONSONANTS = {
    "B": ["b"],
    "CH": ["ʧ"],
    "D": ["d"],
    "DH": ["ð"],
    "F": ["f"],
    "G": ["ɡ"],
    "HH": ["h"],
    "JH": ["ʤ"],
    "K": ["k"],
    "L": ["l"],
    "M": ["m"],
    "N": ["n"],
    "NG": ["ŋ"],
    "P": ["p"],
    "R": ["ɹ"],
    "S": ["s"],
    "SH": ["ʃ"],
    "T": ["t"],
    "TH": ["θ"],
    "V": ["v"],
    "W": ["w"],
    "Y": ["j"],
    "Z": ["z"],
    "ZH": ["ʒ"],
}

VOWELS = {
    "AA": ["ɑ"],
    "AE": ["æ"],
    "AH": ["ʌ"],  # unstressed AH0 -> ə handled below
    "AO": ["ɔ"],
    "AW": ["W"],
    "AY": ["I"],
    "EH": ["ɛ"],
    "ER": ["ɜ", "ɹ"],  # unstressed ER0 -> ə ɹ handled below
    "EY": ["A"],
    "IH": ["ɪ"],
    "IY": ["i"],
    "OW": ["O"],
    "OY": ["Y"],
    "UH": ["ʊ"],
    "UW": ["u"],
}


def arpabet_to_misaki(arpa_tokens):
    out = []
    for tok in arpa_tokens:
        if tok in CONSONANTS:
            out.extend(CONSONANTS[tok])
            continue
        m = re.match(r"^([A-Z]+)([012])$", tok)
        if not m:
            return None
        base, stress = m.group(1), m.group(2)
        if base not in VOWELS:
            return None
        if stress == "1":
            out.append("ˈ")
        elif stress == "2":
            out.append("ˌ")
        if base == "AH" and stress == "0":
            out.append("ə")
        elif base == "ER" and stress == "0":
            out.extend(["ə", "ɹ"])
        else:
            out.extend(VOWELS[base])
    return out


def load_tokens(path):
    toks = set()
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                toks.add(line.split(" ")[0])
    return toks


def load_lexicon_keys(path):
    keys = set()
    with open(path, encoding="utf-8") as f:
        for line in f:
            idx = line.find(" ")
            if idx > 0:
                keys.add(line[:idx].strip())
    return keys


def parse_args():
    parser = argparse.ArgumentParser(description="Build and validate extra Misaki IPA lexicons.")
    parser.add_argument(
        "--cmudict",
        default=os.environ.get("CMUDICT_PATH", ""),
        help="Path to cmudict.dict (or set CMUDICT_PATH)",
    )
    parser.add_argument(
        "--kokoro-dir",
        default=os.environ.get("KOKORO_MODEL_DIR", ""),
        help="Path to Kokoro model directory containing tokens.txt and lexicon-us-en.txt (or set KOKORO_MODEL_DIR)",
    )
    parser.add_argument(
        "--matcha-dir",
        default=os.environ.get("MATCHA_MODEL_DIR", ""),
        help="Path to Matcha model directory containing tokens.txt (or set MATCHA_MODEL_DIR)",
    )
    args = parser.parse_args()
    missing = [
        flag
        for flag, val in (
            ("--cmudict / CMUDICT_PATH", args.cmudict),
            ("--kokoro-dir / KOKORO_MODEL_DIR", args.kokoro_dir),
            ("--matcha-dir / MATCHA_MODEL_DIR", args.matcha_dir),
        )
        if not val
    ]
    if missing:
        parser.error("Missing required paths: " + ", ".join(missing))
    return args


def main():
    args = parse_args()
    ktoks = load_tokens(os.path.join(args.kokoro_dir, "tokens.txt"))
    mtoks = load_tokens(os.path.join(args.matcha_dir, "tokens.txt"))
    shared_toks = ktoks & mtoks

    # 1. Validate tech lexicon first
    tech_keys = set()
    bad_tech = []
    with open(TECH_LEX_PATH, encoding="utf-8") as f:
        for lineno, raw in enumerate(f, 1):
            line = raw.strip()
            if not line or line.startswith("#"):
                continue
            parts = line.split(" ", 1)
            if len(parts) != 2:
                bad_tech.append((lineno, line, "malformed"))
                continue
            word, phs = parts
            if word in tech_keys:
                bad_tech.append((lineno, word, "duplicate"))
            tech_keys.add(word)
            for ph in phs.split(" "):
                if ph not in shared_toks:
                    bad_tech.append((lineno, word, f"invalid token: {ph}"))
    if bad_tech:
        print("ERRORS in lexicon-tech-en.txt:", bad_tech[:20])
        sys.exit(1)
    print(f"[PASS] lexicon-tech-en.txt validated: {len(tech_keys)} unique entries, 0 errors")

    # 2. Load Kokoro base English lexicon keys
    kokoro_en_keys = load_lexicon_keys(os.path.join(args.kokoro_dir, "lexicon-us-en.txt"))
    print(f"Kokoro base lexicon-us-en.txt: {len(kokoro_en_keys)} keys")

    # 3. Convert CMUdict diff (only words missing from Kokoro base AND tech lexicon, pure [a-z]+)
    cmu_entries = {}
    skipped_invalid = 0
    with open(args.cmudict, encoding="utf-8") as f:
        for raw in f:
            line = raw.split("#")[0].strip()
            if not line:
                continue
            parts = line.split()
            if len(parts) < 2:
                continue
            word = re.sub(r"\(\d+\)$", "", parts[0]).lower()
            # Keep clean alphabetic words >= 2 chars (single letters already in Kokoro base)
            if not re.match(r"^[a-z]{2,}$", word):
                continue
            if word in kokoro_en_keys or word in tech_keys or word in cmu_entries:
                continue
            misaki = arpabet_to_misaki(parts[1:])
            if not misaki or any(ph not in shared_toks for ph in misaki):
                skipped_invalid += 1
                continue
            cmu_entries[word] = " ".join(misaki)

    with open(CMU_DIFF_OUT, "w", encoding="utf-8") as out:
        for word in sorted(cmu_entries):
            out.write(f"{word} {cmu_entries[word]}\n")

    size_mb = os.path.getsize(CMU_DIFF_OUT) / (1024 * 1024)
    print(
        f"[PASS] Generated lexicon-cmu-diff.txt: {len(cmu_entries)} new words "
        f"({size_mb:.2f} MB uncompressed, skipped={skipped_invalid})"
    )


if __name__ == "__main__":
    main()
