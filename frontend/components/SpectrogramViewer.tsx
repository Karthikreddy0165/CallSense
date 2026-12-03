"use client";

import React, { useEffect, useRef } from "react";
import type { SpectrogramData } from "@/types/callsense";

interface SpectrogramViewerProps {
  spectrogram: SpectrogramData;
  durationSec: number;
}

function dbToColor(norm: number): [number, number, number] {
  // Clean scientific palette: off-white/slate-navy -> blue -> cyan -> amber
  const t = Math.max(0, Math.min(1, norm));
  if (t < 0.35) {
    const k = t / 0.35;
    return [
      Math.round(15 + k * 15),
      Math.round(23 + k * 42),
      Math.round(42 + k * 115),
    ];
  }
  if (t < 0.7) {
    const k = (t - 0.35) / 0.35;
    return [
      Math.round(30 + k * 29),
      Math.round(65 + k * 100),
      Math.round(157 + k * 78),
    ];
  }
  const k = (t - 0.7) / 0.3;
  return [
    Math.round(59 + k * 190),
    Math.round(165 + k * 55),
    Math.round(235 - k * 175),
  ];
}

export default function SpectrogramViewer({
  spectrogram,
  durationSec,
}: SpectrogramViewerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !spectrogram.matrix.length) return;
    const rows = spectrogram.freq_bins;
    const cols = spectrogram.time_bins;
    canvas.width = cols;
    canvas.height = rows;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const img = ctx.createImageData(cols, rows);
    const span = Math.max(1, spectrogram.max_db - spectrogram.min_db);

    for (let r = 0; r < rows; r++) {
      const rowData = spectrogram.matrix[r];
      for (let c = 0; c < cols; c++) {
        const val = rowData[c];
        const norm = (val - spectrogram.min_db) / span;
        const [red, green, blue] = dbToColor(norm);
        const idx = (r * cols + c) * 4;
        img.data[idx] = red;
        img.data[idx + 1] = green;
        img.data[idx + 2] = blue;
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [spectrogram]);

  if (!spectrogram.matrix.length) {
    return (
      <div className="rounded-md border border-slate-200 bg-white p-4 text-xs text-slate-500">
        Audio too short to generate Mel spectrogram.
      </div>
    );
  }

  return (
    <div className="rounded-md border border-slate-200 bg-white p-3">
      <div className="flex items-center justify-between text-xs text-slate-500 mb-2">
        <span>Mel Spectrogram (0 – {spectrogram.max_freq_hz} Hz)</span>
        <span>
          Dynamic range: {spectrogram.min_db} to {spectrogram.max_db} dB
        </span>
      </div>
      <div className="flex gap-2 items-stretch">
        <div className="flex flex-col justify-between text-[10px] text-slate-400 font-mono py-0.5">
          <span>{(spectrogram.max_freq_hz / 1000).toFixed(1)}kHz</span>
          <span>{(spectrogram.max_freq_hz / 2000).toFixed(1)}kHz</span>
          <span>0Hz</span>
        </div>
        <canvas
          ref={canvasRef}
          className="w-full h-36 rounded border border-slate-200"
          style={{ imageRendering: "pixelated" }}
        />
      </div>
      <div className="flex justify-between text-[10px] text-slate-400 font-mono mt-1 pl-9">
        <span>0.0s</span>
        <span>{(durationSec / 2).toFixed(2)}s</span>
        <span>{durationSec.toFixed(2)}s</span>
      </div>
    </div>
  );
}
