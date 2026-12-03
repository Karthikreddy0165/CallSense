"""Lightweight spectral-gating noise reduction for steady background noise."""

from __future__ import annotations

import io
from pathlib import Path
from typing import Any, Dict

import numpy as np
import soundfile as sf
from scipy import signal

from audio.analyzer import analyze_audio_file, load_audio_file
from storage.repository import insert_audio_record, save_audio_bytes


def denoise_audio_file(
    file_path: Path,
    original_filename: str,
    prop_decrease: float = 0.85,
) -> Dict[str, Any]:
    """Reduce stationary background noise using STFT spectral gating."""
    mono, sr, _channels = load_audio_file(file_path)
    if len(mono) < 512:
        raise ValueError("Audio is too short for spectral noise reduction.")

    nperseg = min(1024, len(mono))
    noverlap = int(nperseg * 0.75)

    freqs, times, zxx = signal.stft(
        mono, fs=sr, nperseg=nperseg, noverlap=noverlap, window="hann"
    )
    mag = np.abs(zxx)
    phase = np.angle(zxx)

    # Estimate noise floor per frequency bin from the quietest 15% of time frames
    frame_energy = np.mean(mag ** 2, axis=0)
    k = max(1, int(np.ceil(0.15 * len(frame_energy))))
    quiet_indices = np.argsort(frame_energy)[:k]
    noise_profile = np.median(mag[:, quiet_indices], axis=1, keepdims=True)

    # Smooth spectral gate mask (over-subtraction with floor to avoid musical artifacts)
    threshold = noise_profile * 1.6
    gain = np.clip((mag - prop_decrease * threshold) / (mag + 1e-8), 0.12, 1.0)
    cleaned_zxx = (mag * gain) * np.exp(1j * phase)

    _, cleaned = signal.istft(
        cleaned_zxx, fs=sr, nperseg=nperseg, noverlap=noverlap, window="hann"
    )
    cleaned = cleaned[: len(mono)].astype(np.float32)

    # Normalize safely only if peak exceeds 0.98
    peak = float(np.max(np.abs(cleaned))) if len(cleaned) else 0.0
    if peak > 0.98:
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
        **analysis,
    }
