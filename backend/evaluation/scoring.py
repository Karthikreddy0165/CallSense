"""Objective transcript error metrics (WER/CER) and subjective rating validation."""

from __future__ import annotations

import re
import unicodedata
from typing import Any, Dict, List, Optional, Tuple


def _normalize_text(text: str) -> str:
    # Unicode NFKC normalize, lowercase, strip punctuation while keeping Indic & alphanumeric chars
    norm = unicodedata.normalize("NFKC", text).strip().lower()
    cleaned_chars: List[str] = []
    for ch in norm:
        cat = unicodedata.category(ch)
        if cat.startswith(("L", "N", "M")) or ch.isspace():
            cleaned_chars.append(ch)
        else:
            cleaned_chars.append(" ")
    return re.sub(r"\s+", " ", "".join(cleaned_chars)).strip()


def _levenshtein_counts(ref: List[str], hyp: List[str]) -> Tuple[int, int, int, int]:
    """Return (edits, substitutions, deletions, insertions) via DP."""
    n, m = len(ref), len(hyp)
    dp = [[0] * (m + 1) for _ in range(n + 1)]
    ops = [[""] * (m + 1) for _ in range(n + 1)]

    for i in range(1, n + 1):
        dp[i][0] = i
        ops[i][0] = "D"
    for j in range(1, m + 1):
        dp[0][j] = j
        ops[0][j] = "I"

    for i in range(1, n + 1):
        for j in range(1, m + 1):
            if ref[i - 1] == hyp[j - 1]:
                dp[i][j] = dp[i - 1][j - 1]
                ops[i][j] = "M"
            else:
                sub = dp[i - 1][j - 1] + 1
                dele = dp[i - 1][j] + 1
                ins = dp[i][j - 1] + 1
                best = min(sub, dele, ins)
                dp[i][j] = best
                if best == sub:
                    ops[i][j] = "S"
                elif best == dele:
                    ops[i][j] = "D"
                else:
                    ops[i][j] = "I"

    i, j = n, m
    subs = dels = ins_c = 0
    while i > 0 or j > 0:
        op = ops[i][j]
        if op == "M":
            i -= 1
            j -= 1
        elif op == "S":
            subs += 1
            i -= 1
            j -= 1
        elif op == "D":
            dels += 1
            i -= 1
        elif op == "I":
            ins_c += 1
            j -= 1
        else:
            break

    return dp[n][m], subs, dels, ins_c


def compute_wer_cer(
    reference_transcript: Optional[str], hypothesis_transcript: Optional[str]
) -> Optional[Dict[str, Any]]:
    """Compute WER and CER only when both reference and hypothesis are non-empty."""
    if not reference_transcript or not hypothesis_transcript:
        return None
    ref_norm = _normalize_text(reference_transcript)
    hyp_norm = _normalize_text(hypothesis_transcript)
    if not ref_norm:
        return None

    ref_words = ref_norm.split(" ") if ref_norm else []
    hyp_words = hyp_norm.split(" ") if hyp_norm else []

    word_edits, w_sub, w_del, w_ins = _levenshtein_counts(ref_words, hyp_words)
    wer = round(word_edits / max(1, len(ref_words)), 4)

    ref_chars = list(ref_norm.replace(" ", ""))
    hyp_chars = list(hyp_norm.replace(" ", ""))
    char_edits, c_sub, c_del, c_ins = _levenshtein_counts(ref_chars, hyp_chars)
    cer = round(char_edits / max(1, len(ref_chars)), 4)

    return {
        "wer": wer,
        "wer_percentage": round(wer * 100.0, 2),
        "cer": cer,
        "cer_percentage": round(cer * 100.0, 2),
        "ref_words": len(ref_words),
        "hyp_words": len(hyp_words),
        "word_substitutions": w_sub,
        "word_deletions": w_del,
        "word_insertions": w_ins,
        "ref_chars": len(ref_chars),
        "hyp_chars": len(hyp_chars),
        "char_edits": char_edits,
    }


def validate_subjective_ratings(
    ratings: Optional[Dict[str, Any]]
) -> Optional[Dict[str, Optional[int]]]:
    if ratings is None:
        return None
    keys = ["naturalness", "intelligibility", "pronunciation", "overall_quality"]
    cleaned: Dict[str, Optional[int]] = {}
    any_present = False
    for key in keys:
        val = ratings.get(key)
        if val is None or val == "":
            cleaned[key] = None
            continue
        iv = int(val)
        if iv < 1 or iv > 5:
            raise ValueError(f"Subjective rating '{key}' must be between 1 and 5.")
        cleaned[key] = iv
        any_present = True
    return cleaned if any_present else None
