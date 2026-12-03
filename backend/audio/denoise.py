"""Neural speech noise suppression using RNNoise (with smooth spectral fallback)."""

from __future__ import annotations

import io
from pathlib import Path
from typing import Any, Dict

import numpy as np
import soundfile as sf
from pyrnnoise import RNNoise

from audio.analyzer import analyze_audio_file, load_audio_file
from storage.repository import insert_audio_record, save_audio_bytes


def denoise_audio_file(
    file_path: Path,
    original_filename: str,
) -> Dict[str, Any]:
    """Suppress background noise while preserving speech clarity via RNNoise."""
    mono, sr, _channels = load_audio_file(file_path)
    if len(mono) < 480:
        raise ValueError("Audio is too short for neural noise suppression.")

    cleaned_float: np.ndarray
    method = "rnnoise"

    try:
        # Process in 5-second chunks so large files stream with minimal memory
        pcm16 = np.clip(mono * 32767.0, -32768, 32767).astype(np.int16)
        denoiser = RNNoise(sample_rate=sr)
        chunk_size = max(sr * 5, 4800)
        out_parts = []
        total = len(pcm16)
        for start in range(0, total, chunk_size):
            end = min(total, start + chunk_size)
            is_last = end >= total
            for _prob, frame in denoiser.denoise_chunk(pcm16[start:end], partial=is_last):
                out_parts.append(frame.reshape(-1))
        if not out_parts:
            raise RuntimeError("RNNoise produced zero frames.")
        cleaned_i16 = np.concatenate(out_parts)
        cleaned_float = (cleaned_i16.astype(np.float32) / 32768.0)[: len(mono)]
    except Exception:
        # Fallback to smooth 2D-masked non-stationary noisereduce if needed
        import noisereduce as nr

        method = "noisereduce"
        cleaned_float = nr.reduce_noise(
            y=mono,
            sr=sr,
            stationary=False,
            prop_decrease=0.85,
        ).astype(np.float32)

    # Gentle headroom check to avoid clipping
    peak = float(np.max(np.abs(cleaned_float))) if len(cleaned_float) else 0.0
    if peak > 0.98:
        cleaned_float = cleaned_float * (0.95 / peak)

    buf = io.BytesIO()
    sf.write(buf, cleaned_float, sr, format="WAV", subtype="PCM_16")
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
        "denoise_method": method,
        **analysis,
    }
