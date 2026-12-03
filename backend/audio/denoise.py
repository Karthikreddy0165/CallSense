"""Speech-preserving background noise reduction using smoothed 2D spectral gating."""

from __future__ import annotations

import io
from pathlib import Path
from typing import Any, Dict

import noisereduce as nr
import numpy as np
import soundfile as sf

from audio.analyzer import analyze_audio_file, load_audio_file
from storage.repository import insert_audio_record, save_audio_bytes


def denoise_audio_file(
    file_path: Path,
    original_filename: str,
    prop_decrease: float = 0.58,
) -> Dict[str, Any]:
    """Reduce background noise gently with 2D time-frequency smoothing to preserve speech."""
    mono, sr, _channels = load_audio_file(file_path)
    if len(mono) < 512:
        raise ValueError("Audio is too short for noise reduction.")

    # Smoothed non-stationary noise reduction preserves quiet syllables and prevents chirping
    cleaned = nr.reduce_noise(
        y=mono,
        sr=sr,
        stationary=False,
        prop_decrease=max(0.2, min(0.8, float(prop_decrease))),
        time_constant_s=1.5,
        n_fft=1024,
        freq_mask_smooth_hz=600,
        time_mask_smooth_ms=60,
    ).astype(np.float32)

    # Match active speech loudness gently without introducing clipping
    orig_rms = float(np.sqrt(np.mean(np.square(mono))))
    clean_rms = float(np.sqrt(np.mean(np.square(cleaned))))
    if clean_rms > 1e-6 and orig_rms > clean_rms:
        gain = min(1.35, orig_rms / clean_rms)
        cleaned = cleaned * gain

    peak = float(np.max(np.abs(cleaned))) if len(cleaned) else 0.0
    if peak > 0.97:
        cleaned = cleaned * (0.95 / peak)

    buf = io.BytesIO()
    sf.write(buf, cleaned, sr, format="WAV", subtype="PCM_16")
    raw_bytes = buf.getvalue()

    stem = Path(original_filename).stem
    denoised_name = f"{stem}_denoised.wav"
    audio_id, stored_path = save_audio_bytes(raw_bytes, denoised_name)
    analysis = analyze_audio_file(stored_path, file_size_bytes=len(raw_bytes))
    record = insert_audio_record(
        audio_id=audio_id,
        original_filename=denoised_name,
        stored_path=stored_path,
        mime_type="audio/wav",
        file_size_bytes=len(raw_bytes),
        analysis=analysis,
    )

    return {
        "audio_id": record["id"],
        "original_filename": record["original_filename"],
        "audio_url": f"/api/audio/{record['id']}/file",
        "created_at": record["created_at"],
        "denoise_method": "noisereduce_smoothed",
        **analysis,
    }
