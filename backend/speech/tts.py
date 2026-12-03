"""Sarvam Bulbul Text-to-Speech integration using the official sarvamai SDK."""

from __future__ import annotations

import base64
import os
from typing import Any, Dict, Optional

from sarvamai import SarvamAI
from sarvamai.core.api_error import ApiError

from speech.asr import (
    ExternalServiceAPIError,
    ExternalServiceUnavailableError,
    _get_sarvam_key,
)
from storage.repository import save_audio_bytes

SUPPORTED_TTS_LANGUAGES = {"en-IN", "hi-IN", "kn-IN", "te-IN"}

DEFAULT_SPEAKERS_V3 = {
    "en-IN": "priya",
    "hi-IN": "priya",
    "kn-IN": "kavitha",
    "te-IN": "kavitha",
}

V3_SPEAKERS = {
    "aditya", "ritu", "priya", "neha", "rahul", "pooja", "rohan", "simran",
    "kavya", "amit", "dev", "ishita", "shreya", "ratan", "varun", "manan",
    "sumit", "roopa", "kabir", "aayan", "ashutosh", "advait", "anand",
    "tanya", "tarun", "sunny", "mani", "gokul", "vijay", "shruti", "suhani",
    "mohit", "kavitha", "rehan", "soham", "rupali", "shubh",
}


def synthesize_speech(
    text: str,
    language_code: str = "en-IN",
    speaker: Optional[str] = None,
    model: str = "bulbul:v3",
    pace: float = 1.0,
    speech_sample_rate: int = 22050,
) -> Dict[str, Any]:
    """Generate spoken WAV audio via Sarvam Bulbul API and store locally."""
    api_key = _get_sarvam_key()
    if not api_key:
        raise ExternalServiceUnavailableError(
            service="sarvam_tts",
            message=(
                "SARVAM_API_KEY is not configured in backend/.env. "
                "Sarvam Bulbul TTS is unavailable until a valid key is provided."
            ),
        )

    clean_text = text.strip()
    if not clean_text:
        raise ValueError("Text for TTS synthesis cannot be empty.")

    lang = language_code if language_code in SUPPORTED_TTS_LANGUAGES else "en-IN"
    chosen_model = model if model in {"bulbul:v3", "bulbul:v4-flash"} else "bulbul:v3"

    chosen_speaker = (speaker or "").strip().lower()
    if chosen_model == "bulbul:v3":
        if chosen_speaker not in V3_SPEAKERS:
            chosen_speaker = DEFAULT_SPEAKERS_V3.get(lang, "priya")
    elif not chosen_speaker:
        chosen_speaker = {
            "en-IN": "simran_en_recovery",
            "hi-IN": "priya_hi_recovery",
            "kn-IN": "chaitra_kn_conversation",
        }.get(lang, "simran_en_recovery")

    client = SarvamAI(api_subscription_key=api_key)
    try:
        response = client.text_to_speech.convert(
            text=clean_text[:2500],
            language_code=lang,
            speaker=chosen_speaker,
            model=chosen_model,
            pace=max(0.5, min(2.0, float(pace))),
            speech_sample_rate=speech_sample_rate,
            output_audio_codec="wav",
        )
    except ApiError as exc:
        raise ExternalServiceAPIError(
            service="sarvam_tts",
            status_code=getattr(exc, "status_code", 502) or 502,
            message=f"Sarvam Bulbul API error ({getattr(exc, 'status_code', 'unknown')}): {getattr(exc, 'body', str(exc))}",
        ) from exc
    except Exception as exc:
        raise ExternalServiceAPIError(
            service="sarvam_tts",
            status_code=502,
            message=f"Sarvam Bulbul request failed: {exc}",
        ) from exc

    audios = getattr(response, "audios", None) or []
    if not audios:
        raise ExternalServiceAPIError(
            service="sarvam_tts",
            status_code=502,
            message="Sarvam Bulbul returned an empty audio list.",
        )

    # Concatenate decoded chunks if multiple returned (usually single WAV chunk)
    raw_bytes = b"".join(base64.b64decode(chunk) for chunk in audios)
    audio_id, stored_path = save_audio_bytes(raw_bytes, f"tts_{lang}_{chosen_speaker}.wav")

    return {
        "request_id": getattr(response, "request_id", None),
        "audio_id": audio_id,
        "stored_path": stored_path,
        "audio_url": f"/api/audio/{audio_id}/file",
        "language_code": lang,
        "speaker": chosen_speaker,
        "model": chosen_model,
        "sample_rate": speech_sample_rate,
        "file_size_bytes": len(raw_bytes),
    }
