"use client";

import React, { useEffect, useRef, useState } from "react";
import { Mic, Square } from "lucide-react";
import { ActiveWavRecorder, startWavRecording } from "@/lib/wavRecorder";

interface AudioRecorderButtonProps {
  onRecorded: (file: File) => void;
  onError?: (msg: string) => void;
  disabled?: boolean;
  label?: string;
  filenamePrefix?: string;
}

export default function AudioRecorderButton({
  onRecorded,
  onError,
  disabled = false,
  label = "Record Mic",
  filenamePrefix = "mic_recording",
}: AudioRecorderButtonProps) {
  const [recording, setRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const recorderRef = useRef<ActiveWavRecorder | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
    };
  }, []);

  const handleToggle = async () => {
    if (recording && recorderRef.current) {
      if (timerRef.current) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      setRecording(false);
      try {
        const file = await recorderRef.current.stop();
        recorderRef.current = null;
        onRecorded(file);
      } catch (err) {
        onError?.(err instanceof Error ? err.message : "Failed to finalize recording.");
      }
      return;
    }

    try {
      const rec = await startWavRecording(filenamePrefix);
      recorderRef.current = rec;
      setElapsedSec(0);
      setRecording(true);
      timerRef.current = window.setInterval(() => {
        setElapsedSec((prev) => prev + 1);
      }, 1000);
    } catch (err) {
      onError?.(
        err instanceof Error
          ? err.message
          : "Could not access browser microphone. Check permissions."
      );
    }
  };

  return (
    <button
      type="button"
      onClick={handleToggle}
      disabled={disabled}
      className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-sm font-medium border transition-colors cursor-pointer disabled:opacity-50 ${
        recording
          ? "bg-red-600 text-white border-red-600 hover:bg-red-700"
          : "bg-white text-slate-800 border-slate-300 hover:bg-slate-50"
      }`}
    >
      {recording ? (
        <>
          <Square className="w-4 h-4 fill-current" />
          <span>Stop ({elapsedSec}s)</span>
        </>
      ) : (
        <>
          <Mic className="w-4 h-4 text-blue-600" />
          <span>{label}</span>
        </>
      )}
    </button>
  );
}
