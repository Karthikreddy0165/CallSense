"use client";

import React, { useRef, useState } from "react";
import type {
  AnnotationRecord,
  ClippingRegion,
  SilenceSegment,
  WaveformBucket,
} from "@/types/callsense";
import { resolveAudioUrl } from "@/lib/api";

interface WaveformViewerProps {
  audioUrl: string;
  waveform: WaveformBucket[];
  durationSec: number;
  silenceSegments?: SilenceSegment[];
  clippingRegions?: ClippingRegion[];
  annotations?: AnnotationRecord[];
  selectedRange?: { start: number; end: number } | null;
  onTimeClick?: (timeSec: number) => void;
  height?: number;
  compact?: boolean;
}

export default function WaveformViewer({
  audioUrl,
  waveform,
  durationSec,
  silenceSegments = [],
  clippingRegions = [],
  annotations = [],
  selectedRange = null,
  onTimeClick,
  height = 136,
  compact = false,
}: WaveformViewerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [prevUrl, setPrevUrl] = useState(audioUrl);

  if (audioUrl !== prevUrl) {
    setPrevUrl(audioUrl);
    setCurrentTime(0);
  }

  const safeDuration = Math.max(durationSec || 0.001, 0.001);
  const width = 900;
  const midY = height / 2;

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const clickedTime = Number((ratio * safeDuration).toFixed(3));
    if (audioRef.current) {
      audioRef.current.currentTime = clickedTime;
    }
    setCurrentTime(clickedTime);
    if (onTimeClick) {
      onTimeClick(clickedTime);
    }
  };

  const playheadX = Math.max(0, Math.min(width, (currentTime / safeDuration) * width));

  return (
    <div className="space-y-2">
      <div className="rounded-md border border-slate-200 bg-white p-2">
        <div className="flex items-center justify-between text-xs text-slate-500 mb-1 px-1">
          <span>
            Waveform ({currentTime.toFixed(2)}s / {durationSec.toFixed(2)}s)
          </span>
          {!compact && (
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-slate-300 inline-block" />
                Silence
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-red-400 inline-block" />
                Clipping
              </span>
              {annotations.length > 0 && (
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-xs bg-blue-400 inline-block" />
                  Annotation
                </span>
              )}
            </div>
          )}
        </div>

        <svg
          ref={svgRef}
          viewBox={`0 0 ${width} ${height}`}
          className="w-full cursor-pointer select-none rounded bg-slate-50 border border-slate-100"
          style={{ height }}
          onClick={handleSvgClick}
          preserveAspectRatio="none"
        >
          {/* Center axis */}
          <line
            x1={0}
            y1={midY}
            x2={width}
            y2={midY}
            stroke="#cbd5e1"
            strokeWidth={1}
          />

          {/* Silence overlays */}
          {silenceSegments.map((seg, i) => {
            const x = (seg.start / safeDuration) * width;
            const w = Math.max(2, ((seg.end - seg.start) / safeDuration) * width);
            return (
              <rect
                key={`sil-${i}`}
                x={x}
                y={0}
                width={w}
                height={height}
                fill="rgba(148, 163, 184, 0.25)"
              />
            );
          })}

          {/* Annotation overlays */}
          {annotations.map((ann) => {
            const x = (ann.start_time / safeDuration) * width;
            const w = Math.max(3, ((ann.end_time - ann.start_time) / safeDuration) * width);
            return (
              <rect
                key={ann.id}
                x={x}
                y={0}
                width={w}
                height={height}
                fill="rgba(37, 99, 235, 0.16)"
                stroke="rgba(37, 99, 235, 0.45)"
                strokeWidth={1}
              />
            );
          })}

          {/* Active selection range */}
          {selectedRange && selectedRange.end >= selectedRange.start && (
            <rect
              x={(selectedRange.start / safeDuration) * width}
              y={0}
              width={Math.max(
                3,
                ((selectedRange.end - selectedRange.start) / safeDuration) * width
              )}
              height={height}
              fill="rgba(37, 99, 235, 0.22)"
              stroke="#2563eb"
              strokeWidth={1.5}
              strokeDasharray="4 2"
            />
          )}

          {/* Waveform vertical bars */}
          {waveform.map((bucket, idx) => {
            const x = (idx / Math.max(1, waveform.length)) * width;
            const barW = Math.max(1.5, width / Math.max(1, waveform.length) - 0.6);
            const yTop = midY - Math.max(0, bucket.max) * (midY - 6);
            const yBot = midY - Math.min(0, bucket.min) * (midY - 6);
            const barH = Math.max(1.5, yBot - yTop);
            const isClipBucket =
              Math.abs(bucket.max) >= 0.99 || Math.abs(bucket.min) >= 0.99;
            return (
              <rect
                key={idx}
                x={x}
                y={yTop}
                width={barW}
                height={barH}
                fill={isClipBucket ? "#dc2626" : "#2563eb"}
                opacity={isClipBucket ? 0.9 : 0.82}
              />
            );
          })}

          {/* Clipping regions */}
          {clippingRegions.map((reg, i) => {
            const x = (reg.start / safeDuration) * width;
            const w = Math.max(2.5, ((reg.end - reg.start) / safeDuration) * width);
            return (
              <rect
                key={`clip-${i}`}
                x={x}
                y={0}
                width={w}
                height={height}
                fill="rgba(220, 38, 38, 0.22)"
              />
            );
          })}

          {/* Playhead */}
          <line
            x1={playheadX}
            y1={0}
            x2={playheadX}
            y2={height}
            stroke="#0f172a"
            strokeWidth={1.5}
          />
        </svg>
      </div>

      <audio
        ref={audioRef}
        controls
        src={resolveAudioUrl(audioUrl)}
        onTimeUpdate={() => {
          if (audioRef.current) {
            setCurrentTime(audioRef.current.currentTime);
          }
        }}
        className="w-full h-9"
      />
    </div>
  );
}
