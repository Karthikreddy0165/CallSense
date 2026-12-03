"""Objective speech and audio signal metrics computed from actual waveforms."""

from __future__ import annotations

from typing import Any, Dict, List, Optional, Tuple

import librosa
import numpy as np


def _merge_boolean_frames(
    mask: np.ndarray,
    frame_times: np.ndarray,
    frame_duration: float,
    min_duration: float,
    total_duration: float,
) -> List[Dict[str, float]]:
    segments: List[Dict[str, float]] = []
    in_seg = False
    start_idx = 0

    for i, val in enumerate(mask):
        if val and not in_seg:
            in_seg = True
            start_idx = i
        elif not val and in_seg:
            in_seg = False
            start_t = float(frame_times[start_idx])
            end_t = min(float(frame_times[i - 1] + frame_duration), total_duration)
            dur = end_t - start_t
            if dur >= min_duration:
                segments.append(
                    {
                        "start": round(start_t, 3),
                        "end": round(end_t, 3),
                        "duration": round(dur, 3),
                    }
                )

    if in_seg:
        start_t = float(frame_times[start_idx])
        end_t = total_duration
        dur = end_t - start_t
        if dur >= min_duration:
            segments.append(
                {
                    "start": round(start_t, 3),
                    "end": round(end_t, 3),
                    "duration": round(dur, 3),
                }
            )
    return segments


def compute_clipping_metrics(
    mono: np.ndarray, sample_rate: int, threshold: float = 0.99
) -> Dict[str, Any]:
    total_samples = len(mono)
    if total_samples == 0:
        return {
            "clipped_samples": 0,
            "clipping_percentage": 0.0,
            "is_clipped": False,
            "clipping_regions": [],
            "threshold": threshold,
        }

    abs_y = np.abs(mono)
    clipped_mask = abs_y >= threshold
    clipped_samples = int(np.sum(clipped_mask))
    clipping_percentage = round((clipped_samples / total_samples) * 100.0, 4)

    # Group clipped indices into regions merged within 50 ms
    clipped_idx = np.where(clipped_mask)[0]
    regions: List[Dict[str, Any]] = []
    if len(clipped_idx) > 0:
        gap_samples = int(0.05 * sample_rate)
        reg_start = int(clipped_idx[0])
        reg_prev = int(clipped_idx[0])
        for idx in clipped_idx[1:]:
            idx_i = int(idx)
            if idx_i - reg_prev > gap_samples:
                regions.append(
                    {
                        "start": round(reg_start / sample_rate, 3),
                        "end": round((reg_prev + 1) / sample_rate, 3),
                        "peak": round(float(np.max(abs_y[reg_start : reg_prev + 1])), 4),
                    }
                )
                reg_start = idx_i
            reg_prev = idx_i
        regions.append(
            {
                "start": round(reg_start / sample_rate, 3),
                "end": round((reg_prev + 1) / sample_rate, 3),
                "peak": round(float(np.max(abs_y[reg_start : reg_prev + 1])), 4),
            }
        )

    is_clipped = clipping_percentage >= 0.01 or clipped_samples >= 10
    return {
        "clipped_samples": clipped_samples,
        "clipping_percentage": clipping_percentage,
        "is_clipped": is_clipped,
        "clipping_regions": regions[:50],
        "threshold": threshold,
    }


def compute_silence_and_snr(
    mono: np.ndarray,
    sample_rate: int,
    min_silence_sec: float = 0.25,
) -> Tuple[Dict[str, Any], Optional[float], str]:
    total_duration = len(mono) / float(sample_rate)
    if len(mono) == 0 or total_duration <= 0:
        return (
            {
                "silence_segments": [],
                "total_silence_sec": 0.0,
                "silence_percentage": 0.0,
                "speech_percentage": 0.0,
                "threshold_db": -40.0,
            },
            None,
            "Empty audio signal.",
        )

    frame_length = max(256, int(0.025 * sample_rate))
    hop_length = max(128, int(0.010 * sample_rate))

    if len(mono) < frame_length:
        rms_val = float(np.sqrt(np.mean(np.square(mono))))
        rms_db = 20.0 * np.log10(max(rms_val, 1e-12))
        is_sil = rms_db < -45.0
        return (
            {
                "silence_segments": (
                    [{"start": 0.0, "end": round(total_duration, 3), "duration": round(total_duration, 3)}]
                    if is_sil
                    else []
                ),
                "total_silence_sec": round(total_duration if is_sil else 0.0, 3),
                "silence_percentage": 100.0 if is_sil else 0.0,
                "speech_percentage": 0.0 if is_sil else 100.0,
                "threshold_db": -45.0,
            },
            None,
            "Audio clip too short for defensible SNR estimation.",
        )

    rms_frames = librosa.feature.rms(
        y=mono, frame_length=frame_length, hop_length=hop_length, center=True
    )[0]
    rms_db_frames = 20.0 * np.log10(np.maximum(rms_frames, 1e-12))
    frame_times = librosa.frames_to_time(
        np.arange(len(rms_frames)), sr=sample_rate, hop_length=hop_length
    )

    peak_db = float(20.0 * np.log10(max(float(np.max(np.abs(mono))), 1e-12)))

    if peak_db < -55.0:
        # Essentially digital silence / ultra-low noise floor
        return (
            {
                "silence_segments": [
                    {
                        "start": 0.0,
                        "end": round(total_duration, 3),
                        "duration": round(total_duration, 3),
                    }
                ],
                "total_silence_sec": round(total_duration, 3),
                "silence_percentage": 100.0,
                "speech_percentage": 0.0,
                "threshold_db": -55.0,
            },
            None,
            "Signal is entirely below -55 dBFS; no active speech detected for SNR.",
        )

    threshold_db = round(max(-55.0, min(-40.0, peak_db - 28.0)), 2)
    silence_mask = rms_db_frames < threshold_db

    frame_dur = hop_length / float(sample_rate)
    silence_segments = _merge_boolean_frames(
        silence_mask,
        frame_times,
        frame_duration=frame_dur,
        min_duration=min_silence_sec,
        total_duration=total_duration,
    )

    total_silence_sec = round(sum(seg["duration"] for seg in silence_segments), 3)
    silence_percentage = round(min(100.0, (total_silence_sec / total_duration) * 100.0), 2)
    speech_percentage = round(max(0.0, 100.0 - silence_percentage), 2)

    # Defensible SNR estimation:
    # Use active frames (> threshold_db + 3 dB) as signal+noise power,
    # and silent/pause frames (< threshold_db) as noise-floor power when available.
    active_mask = rms_db_frames > (threshold_db + 3.0)
    noise_mask = rms_db_frames <= threshold_db

    snr_db: Optional[float] = None
    snr_note = "Insufficient non-zero noise floor segment for defensible SNR estimate."

    active_count = int(np.sum(active_mask))
    noise_count = int(np.sum(noise_mask))

    if active_count >= 5 and noise_count >= 10:
        p_signal_plus_noise = float(np.mean(np.square(rms_frames[active_mask])))
        # Use median of noise frames to reduce leakage from speech tails
        p_noise = float(np.median(np.square(rms_frames[noise_mask])))
        if p_noise > 1e-10 and p_signal_plus_noise > p_noise * 1.15:
            snr_val = 10.0 * np.log10((p_signal_plus_noise - p_noise) / p_noise)
            snr_db = round(float(np.clip(snr_val, -10.0, 80.0)), 2)
            snr_note = (
                f"Estimated from {active_count} active frames vs {noise_count} noise-floor frames "
                f"(threshold {threshold_db} dBFS)."
            )
        elif p_noise <= 1e-10:
            snr_note = "Noise floor is near digital zero (< -100 dBFS); SNR not meaningfully bounded."
    elif noise_count < 10:
        snr_note = "No sustained pause/noise-floor segment detected; SNR omitted."

    return (
        {
            "silence_segments": silence_segments,
            "total_silence_sec": total_silence_sec,
            "silence_percentage": silence_percentage,
            "speech_percentage": speech_percentage,
            "threshold_db": threshold_db,
        },
        snr_db,
        snr_note,
    )


def compute_waveform_envelope(
    mono: np.ndarray, sample_rate: int, num_buckets: int = 300
) -> List[Dict[str, float]]:
    if len(mono) == 0:
        return []
    n = len(mono)
    buckets = min(num_buckets, n)
    edges = np.linspace(0, n, buckets + 1, dtype=int)
    waveform: List[Dict[str, float]] = []
    for i in range(buckets):
        start_i = int(edges[i])
        end_i = int(edges[i + 1])
        if end_i <= start_i:
            end_i = min(n, start_i + 1)
        chunk = mono[start_i:end_i]
        waveform.append(
            {
                "t": round(((start_i + end_i) / 2.0) / sample_rate, 3),
                "min": round(float(np.min(chunk)), 4),
                "max": round(float(np.max(chunk)), 4),
                "rms": round(float(np.sqrt(np.mean(np.square(chunk)))), 4),
            }
        )
    return waveform


def compute_spectrogram_preview(
    mono: np.ndarray, sample_rate: int, max_frames: int = 120, n_mels: int = 48
) -> Dict[str, Any]:
    if len(mono) < 512:
        return {
            "matrix": [],
            "time_bins": 0,
            "freq_bins": 0,
            "max_freq_hz": sample_rate // 2,
            "min_db": -80.0,
            "max_db": 0.0,
        }

    # Resample to max 16 kHz for clean consistent speech spectrogram visualization
    target_sr = min(sample_rate, 16000)
    y_spec = (
        librosa.resample(mono, orig_sr=sample_rate, target_sr=target_sr)
        if sample_rate != target_sr
        else mono
    )

    mel = librosa.feature.melspectrogram(
        y=y_spec,
        sr=target_sr,
        n_fft=1024,
        hop_length=max(128, len(y_spec) // max_frames),
        n_mels=n_mels,
        fmax=target_sr / 2.0,
    )
    mel_db = librosa.power_to_db(mel, ref=np.max)

    # Downsample time axis to <= max_frames
    if mel_db.shape[1] > max_frames:
        indices = np.linspace(0, mel_db.shape[1] - 1, max_frames, dtype=int)
        mel_db = mel_db[:, indices]

    min_db = float(np.min(mel_db))
    max_db = float(np.max(mel_db))
    # Flip frequency axis so row 0 is highest freq (ready for top-down canvas drawing)
    mel_flipped = np.flipud(mel_db)

    return {
        "matrix": [[round(float(v), 1) for v in row] for row in mel_flipped],
        "time_bins": int(mel_flipped.shape[1]),
        "freq_bins": int(mel_flipped.shape[0]),
        "max_freq_hz": int(target_sr // 2),
        "min_db": round(min_db, 1),
        "max_db": round(max_db, 1),
    }
