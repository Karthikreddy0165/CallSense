"""Speech error annotation taxonomy and validation."""

from __future__ import annotations

from typing import Tuple

ANNOTATION_CATEGORIES = [
    "Clipping",
    "Silence",
    "Background noise",
    "Pronunciation error",
    "Speech unintelligibility",
    "Gender/voice mismatch",
    "Unnatural prosody",
    "Incorrect transcription",
    "Other",
]

ANNOTATION_SEVERITIES = ["low", "medium", "high", "critical"]


def validate_annotation_fields(
    start_time: float,
    end_time: float,
    category: str,
    severity: str,
    description: str,
) -> Tuple[float, float, str, str, str]:
    if start_time < 0:
        raise ValueError("start_time must be >= 0.")
    if end_time < start_time:
        raise ValueError("end_time must be >= start_time.")
    if category not in ANNOTATION_CATEGORIES:
        raise ValueError(
            f"Invalid category '{category}'. Allowed: {', '.join(ANNOTATION_CATEGORIES)}"
        )
    sev = severity.lower().strip()
    if sev not in ANNOTATION_SEVERITIES:
        raise ValueError(
            f"Invalid severity '{severity}'. Allowed: {', '.join(ANNOTATION_SEVERITIES)}"
        )
    desc = description.strip()
    if not desc:
        raise ValueError("Annotation description cannot be empty.")
    return round(float(start_time), 3), round(float(end_time), 3), category, sev, desc
