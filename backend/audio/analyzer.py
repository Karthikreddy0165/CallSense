"""Audio loader and comprehensive acoustic analyzer."""

from __future__ import annotations

from pathlib import Path
from typing import Any, Dict, List, Tuple

import av
import librosa
import numpy as np
import soundfile as sf

from audio.metrics import (
    compute_clipping_metrics,
    compute_silence_and_snr,
    compute_spectrogram_preview,
    compute_waveform_envelope,
)


def load_audio_file(file_path: Path) -> Tuple[np.ndarray, int, int]:
    """Load an audio file preserving native sample rate and channel count.

    Returns (mono_float32, sample_rate, original_channels).
    """
    # 1. Try soundfile (exact native decoding for WAV, FLAC, OGG, AIFF)
    try:
        data, sr = sf.read(str(file_path), always_2d=True, dtype="float32")
        channels = int(data.shape[1])
        mono = np.mean(data, axis=1, dtype=np.float32)
        return mono, int(sr), channels
    except Exception:
        pass

    # 2. Try PyAV (handles MP3, WebM, Opus, M4A, MP4, AAC without system ffmpeg)
    try:
        container = av.open(str(file_path))
        stream = next((s for s in container.streams if s.type == "audio"), None)
        if stream is None:
            raise ValueError("No audio stream found in container.")
        sr = int(stream.rate or 16000)
        channels = int(stream.channels or 1)
        frames: List[np.ndarray] = []
        for frame in container.decode(stream):
            arr = frame.to_ndarray()
            # Convert integer PCM formats to float32 [-1, 1]
            if np.issubdtype(arr.dtype, np.integer):
                info = np.iinfo(arr.dtype)
                scale = float(max(abs(info.min), info.max))
                arr = arr.astype(np.float32) / scale
            else:
                arr = arr.astype(np.float32)

            if arr.ndim == 2:
                # PyAV planar is (channels, samples), packed can be (1, samples * channels)
                if arr.shape[0] == channels:
                    mono_chunk = np.mean(arr, axis=0)
                elif arr.shape[0] == 1 and channels > 1:
                    reshaped = arr.reshape(-1, channels)
                    mono_chunk = np.mean(reshaped, axis=1)
                else:
                    mono_chunk = np.mean(arr, axis=0)
            else:
                mono_chunk = arr.reshape(-1)
            frames.append(mono_chunk.astype(np.float32))
        container.close()
        if not frames:
            raise ValueError("Decoded zero audio frames.")
        mono = np.concatenate(frames)
        # Clamp strictly in case of codec overshoot
        return mono, sr, channels
    except Exception as av_exc:
        # 3. Final fallback via librosa
        try:
            mono, sr = librosa.load(str(file_path), sr=None, mono=True)
            return mono.astype(np.float32), int(sr), 1
        except Exception as lib_exc:
            raise ValueError(
                f"Unsupported or corrupted audio file ({av_exc}; {lib_exc})"
            ) from lib_exc


def analyze_audio_file(file_path: Path, file_size_bytes: int) -> Dict[str, Any]:
    """Compute objective acoustic metrics, waveform, and spectrogram for an audio file."""
    mono, sample_rate, channels = load_audio_file(file_path)
    total_samples = len(mono)
    duration_sec = round(total_samples / float(sample_rate), 3) if sample_rate > 0 else 0.0

    rms_energy = float(np.sqrt(np.mean(np.square(mono)))) if total_samples > 0 else 0.0
    rms_db = round(float(20.0 * np.log10(max(rms_energy, 1e-12))), 2)
    peak_amplitude = float(np.max(np.abs(mono))) if total_samples > 0 else 0.0
    peak_db = round(float(20.0 * np.log10(max(peak_amplitude, 1e-12))), 2)
    crest_factor_db = round(peak_db - rms_db, 2)

    zcr = (
        float(np.mean(librosa.feature.zero_crossing_rate(y=mono)))
        if total_samples >= 512
        else 0.0
    )

    clipping = compute_clipping_metrics(mono, sample_rate)
    silence, snr_db, snr_note = compute_silence_and_snr(mono, sample_rate)
    waveform = compute_waveform_envelope(mono, sample_rate, num_buckets=300)
    spectrogram = compute_spectrogram_preview(mono, sample_rate)

    detected_issues: List[Dict[str, Any]] = []
    if clipping["is_clipped"]:
        detected_issues.append(
            {
                "type": "clipping_detected",
                "severity": "critical" if clipping["clipping_percentage"] >= 0.5 else "warning",
                "message": (
                    f"Digital clipping detected across {clipping['clipped_samples']} samples "
                    f"({clipping['clipping_percentage']}%)."
                ),
            }
        )
    if silence["silence_percentage"] >= 45.0:
        detected_issues.append(
            {
                "type": "excessive_silence",
                "severity": "critical" if silence["silence_percentage"] >= 80.0 else "warning",
                "message": (
                    f"High silence ratio: {silence['silence_percentage']}% "
                    f"({silence['total_silence_sec']}s of {duration_sec}s)."
                ),
            }
        )
    if rms_db < -38.0 and silence["silence_percentage"] < 100.0:
        detected_issues.append(
            {
                "type": "low_signal_level",
                "severity": "warning",
                "message": f"Low RMS signal level ({rms_db} dBFS); speech may sound faint.",
            }
        )
    if snr_db is not None and snr_db < 12.0:
        detected_issues.append(
            {
                "type": "low_snr",
                "severity": "critical" if snr_db < 6.0 else "warning",
                "message": f"Low estimated SNR ({snr_db} dB); noticeable background noise floor.",
            }
        )
    if sample_rate < 16000:
        detected_issues.append(
            {
                "type": "low_sample_rate",
                "severity": "info",
                "message": f"Narrowband sample rate ({sample_rate} Hz < 16,000 Hz).",
            }
        )

    return {
        "metadata": {
            "duration_sec": duration_sec,
            "sample_rate": sample_rate,
            "channels": channels,
            "file_size_bytes": file_size_bytes,
            "total_samples": total_samples,
        },
        "objective_metrics": {
            "duration_sec": duration_sec,
            "sample_rate": sample_rate,
            "channels": channels,
            "file_size_bytes": file_size_bytes,
            "rms_energy": round(rms_energy, 6),
            "rms_db": rms_db,
            "peak_amplitude": round(peak_amplitude, 5),
            "peak_db": peak_db,
            "crest_factor_db": crest_factor_db,
            "zero_crossing_rate": round(zcr, 5),
            "clipped_samples": clipping["clipped_samples"],
            "clipping_percentage": clipping["clipping_percentage"],
            "is_clipped": clipping["is_clipped"],
            "clipping_regions": clipping["clipping_regions"],
            "silence_segments": silence["silence_segments"],
            "total_silence_sec": silence["total_silence_sec"],
            "silence_percentage": silence["silence_percentage"],
            "speech_percentage": silence["speech_percentage"],
            "silence_threshold_db": silence["threshold_db"],
            "snr_db": snr_db,
            "snr_note": snr_note,
        },
        "detected_issues": detected_issues,
        "waveform": waveform,
        "spectrogram": spectrogram,
    }
