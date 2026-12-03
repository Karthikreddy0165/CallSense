"""Sarvam Saaras Speech-to-Text integration (REST <= 30s, Batch API > 30s)."""

from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path
from typing import Any, Dict, List, Optional

from sarvamai import SarvamAI
from sarvamai.core.api_error import ApiError


class ExternalServiceUnavailableError(RuntimeError):
    """Raised when required external speech credentials are missing."""

    def __init__(self, service: str, message: str) -> None:
        super().__init__(message)
        self.service = service
        self.message = message


class ExternalServiceAPIError(RuntimeError):
    """Raised when an upstream speech API call fails."""

    def __init__(self, service: str, status_code: int, message: str) -> None:
        super().__init__(message)
        self.service = service
        self.status_code = status_code
        self.message = message


def _get_sarvam_key() -> Optional[str]:
    key = os.getenv("SARVAM_API_KEY", "").strip()
    if not key or key.startswith("your_"):
        return None
    return key


def is_sarvam_configured() -> bool:
    return _get_sarvam_key() is not None


def _transcribe_via_batch(
    client: SarvamAI,
    file_path: Path,
    lang_param: str,
    mode: str,
    model: str,
) -> Dict[str, Any]:
    job = client.speech_to_text_job.create_job(
        model=model,
        mode=mode,
        language_code=lang_param,
        with_timestamps=True,
        timestamp_granularity="word" if model == "saaras:v4" else "segment",
    )
    job.upload_files([str(file_path)])
    job.start()
    status = job.wait_until_complete(poll_interval=2, timeout=180)
    if (status.job_state or "").lower() != "completed":
        raise ExternalServiceAPIError(
            service="sarvam_asr",
            status_code=502,
            message=f"Sarvam Batch STT job ended with state '{status.job_state}'.",
        )

    with tempfile.TemporaryDirectory() as tmp_dir:
        job.download_outputs(tmp_dir)
        out_files = list(Path(tmp_dir).glob("*.json"))
        if not out_files:
            raise ExternalServiceAPIError(
                service="sarvam_asr",
                status_code=502,
                message="Sarvam Batch STT completed but returned no JSON output.",
            )
        payload = json.loads(out_files[0].read_text(encoding="utf-8"))

    words: Optional[List[Dict[str, Any]]] = None
    if payload.get("words"):
        words = [
            {
                "word": w.get("word"),
                "start_time": w.get("start_time_seconds", w.get("start")),
                "end_time": w.get("end_time_seconds", w.get("end")),
            }
            for w in payload["words"]
        ]

    segments: Optional[List[Dict[str, Any]]] = None
    if payload.get("segments"):
        segments = [
            {
                "transcript": s.get("transcript"),
                "start_time": s.get("start_time_seconds", s.get("start")),
                "end_time": s.get("end_time_seconds", s.get("end")),
            }
            for s in payload["segments"]
        ]

    return {
        "request_id": payload.get("request_id"),
        "transcript": payload.get("transcript", ""),
        "detected_language": payload.get("language_code"),
        "language_probability": payload.get("language_probability"),
        "model": f"{model} (batch)",
        "mode": mode,
        "words": words,
        "segments": segments,
    }


def transcribe_audio_file(
    file_path: Path,
    language_code: Optional[str] = None,
    mode: str = "transcribe",
    model: str = "saaras:v4",
    duration_sec: Optional[float] = None,
) -> Dict[str, Any]:
    """Transcribe an audio file via Sarvam Saaras REST API, using Batch API for > 30s audio."""
    api_key = _get_sarvam_key()
    if not api_key:
        raise ExternalServiceUnavailableError(
            service="sarvam_asr",
            message=(
                "SARVAM_API_KEY is not configured in backend/.env. "
                "Sarvam Saaras STT is unavailable until a valid key is provided."
            ),
        )

    valid_modes = {"transcribe", "translate", "verbatim", "translit", "codemix"}
    if mode not in valid_modes:
        mode = "transcribe"

    lang_param = language_code if language_code and language_code != "auto" else "unknown"
    client = SarvamAI(api_subscription_key=api_key)

    # Sarvam REST STT enforces a 30s max duration; route longer clips to Batch API
    if duration_sec is not None and duration_sec > 29.5:
        try:
            return _transcribe_via_batch(client, file_path, lang_param, mode, model)
        except ExternalServiceAPIError:
            raise
        except Exception as exc:
            raise ExternalServiceAPIError(
                service="sarvam_asr",
                status_code=502,
                message=f"Sarvam Batch STT failed: {exc}",
            ) from exc

    try:
        with open(file_path, "rb") as audio_fp:
            response = client.speech_to_text.transcribe(
                file=(file_path.name, audio_fp),
                model=model,
                mode=mode,
                language_code=lang_param,
                with_timestamps=True,
                timestamp_granularity="word" if model == "saaras:v4" else "segment",
            )
    except ApiError as exc:
        body_str = str(getattr(exc, "body", "") or "")
        if getattr(exc, "status_code", None) == 400 and "30 seconds" in body_str:
            try:
                return _transcribe_via_batch(client, file_path, lang_param, mode, model)
            except ExternalServiceAPIError:
                raise
            except Exception as batch_exc:
                raise ExternalServiceAPIError(
                    service="sarvam_asr",
                    status_code=502,
                    message=f"Sarvam Batch STT fallback failed: {batch_exc}",
                ) from batch_exc

        raise ExternalServiceAPIError(
            service="sarvam_asr",
            status_code=getattr(exc, "status_code", 502) or 502,
            message=f"Sarvam Saaras API error ({getattr(exc, 'status_code', 'unknown')}): {getattr(exc, 'body', str(exc))}",
        ) from exc
    except Exception as exc:
        raise ExternalServiceAPIError(
            service="sarvam_asr",
            status_code=502,
            message=f"Sarvam Saaras request failed: {exc}",
        ) from exc

    words = None
    if getattr(response, "words", None):
        words = [
            {
                "word": getattr(w, "word", None),
                "start_time": getattr(w, "start_time_seconds", getattr(w, "start", None)),
                "end_time": getattr(w, "end_time_seconds", getattr(w, "end", None)),
            }
            for w in response.words
        ]

    segments = None
    if getattr(response, "segments", None):
        segments = [
            {
                "transcript": getattr(s, "transcript", None),
                "start_time": getattr(s, "start_time_seconds", getattr(s, "start", None)),
                "end_time": getattr(s, "end_time_seconds", getattr(s, "end", None)),
            }
            for s in response.segments
        ]

    return {
        "request_id": getattr(response, "request_id", None),
        "transcript": getattr(response, "transcript", ""),
        "detected_language": getattr(response, "language_code", None),
        "language_probability": getattr(response, "language_probability", None),
        "model": model,
        "mode": mode,
        "words": words,
        "segments": segments,
    }
