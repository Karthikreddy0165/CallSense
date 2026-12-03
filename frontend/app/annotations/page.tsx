"use client";

import React, { useEffect, useState } from "react";
import { Trash2, PlusCircle, Upload, AlertCircle, CheckCircle2 } from "lucide-react";
import AudioRecorderButton from "@/components/AudioRecorderButton";
import WaveformViewer from "@/components/WaveformViewer";
import {
  analyzeAudioFile,
  createAnnotation,
  deleteAnnotation,
  listAnnotations,
  listAudioRecordings,
} from "@/lib/api";
import type { AnnotationRecord, AudioRecordingListItem } from "@/types/callsense";

const CATEGORIES = [
  "Clipping",
  "Silence",
  "Background noise",
  "Pronunciation error",
  "Speech unintelligibility",
  "Gender/voice mismatch",
  "Unnatural prosody",
  "Incorrect transcription",
  "Other",
];

const SEVERITIES = ["low", "medium", "high", "critical"] as const;

export default function AnnotationsPage() {
  const [recordings, setRecordings] = useState<AudioRecordingListItem[]>([]);
  const [selectedAudioId, setSelectedAudioId] = useState<string>("");
  const [annotations, setAnnotations] = useState<AnnotationRecord[]>([]);
  const [clickMode, setClickMode] = useState<"start" | "end">("start");
  const [startTime, setStartTime] = useState("0");
  const [endTime, setEndTime] = useState("0.5");
  const [category, setCategory] = useState(CATEGORIES[0]);
  const [severity, setSeverity] = useState<(typeof SEVERITIES)[number]>("medium");
  const [description, setDescription] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAll = async (preferAudioId?: string) => {
    try {
      const recs = await listAudioRecordings();
      setRecordings(recs);
      const targetId = preferAudioId || selectedAudioId || recs[0]?.id || "";
      setSelectedAudioId(targetId);
      const annRes = await listAnnotations(targetId || undefined);
      setAnnotations(annRes.annotations);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load annotations.");
    }
  };

  useEffect(() => {
    let active = true;
    listAudioRecordings()
      .then(async (recs) => {
        if (!active) return;
        setRecordings(recs);
        const targetId = recs[0]?.id || "";
        setSelectedAudioId(targetId);
        const annRes = await listAnnotations(targetId || undefined);
        if (active) setAnnotations(annRes.annotations);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load annotations.");
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const selectedAudio = recordings.find((r) => r.id === selectedAudioId) || null;

  const handleAudioChange = async (id: string) => {
    setSelectedAudioId(id);
    setError(null);
    const annRes = await listAnnotations(id || undefined);
    setAnnotations(annRes.annotations);
    const rec = recordings.find((r) => r.id === id);
    if (rec) {
      setStartTime("0");
      setEndTime(Math.min(1, rec.duration_sec).toFixed(2));
    }
  };

  const handleUploadOrRecord = async (file: File) => {
    setBusy(true);
    setError(null);
    try {
      const res = await analyzeAudioFile(file);
      await loadAll(res.audio_id);
      setStartTime("0");
      setEndTime(Math.min(1, res.metadata.duration_sec).toFixed(2));
      setNotice(`Loaded "${res.original_filename}" for annotation.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleWaveformClick = (timeSec: number) => {
    if (clickMode === "start") {
      setStartTime(timeSec.toFixed(2));
      if (Number(endTime) < timeSec) {
        setEndTime(
          Math.min(
            selectedAudio?.duration_sec || timeSec + 0.5,
            timeSec + 0.5
          ).toFixed(2)
        );
      }
      setClickMode("end");
    } else {
      if (timeSec < Number(startTime)) {
        setEndTime(startTime);
        setStartTime(timeSec.toFixed(2));
      } else {
        setEndTime(timeSec.toFixed(2));
      }
      setClickMode("start");
    }
  };

  const handleAddAnnotation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAudioId) {
      setError("Select or upload an audio recording first.");
      return;
    }
    setError(null);
    setNotice(null);
    try {
      await createAnnotation({
        audio_id: selectedAudioId,
        start_time: Number(startTime),
        end_time: Number(endTime),
        category,
        severity,
        description,
        annotator_notes: notes.trim() || undefined,
      });
      setDescription("");
      setNotes("");
      const annRes = await listAnnotations(selectedAudioId);
      setAnnotations(annRes.annotations);
      setNotice("Annotation saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save annotation.");
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteAnnotation(id);
      const annRes = await listAnnotations(selectedAudioId || undefined);
      setAnnotations(annRes.annotations);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete annotation.");
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
          Speech Error Annotation
        </h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Tag timestamped acoustic, pronunciation, and transcription errors across recordings.
        </p>
      </div>

      {/* Recording selector & upload */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center gap-3">
        <select
          value={selectedAudioId}
          onChange={(e) => handleAudioChange(e.target.value)}
          className="text-sm border border-slate-300 rounded-md px-3 py-2 bg-white text-slate-800 min-w-[240px]"
        >
          <option value="">Select recording...</option>
          {recordings.map((r) => (
            <option key={r.id} value={r.id}>
              {r.original_filename} ({r.duration_sec}s)
            </option>
          ))}
        </select>

        <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-md border border-slate-300 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50 cursor-pointer">
          <Upload className="w-4 h-4 text-blue-600" />
          <span>{busy ? "Uploading..." : "Upload Audio"}</span>
          <input
            type="file"
            accept="audio/*,.wav,.mp3,.ogg,.flac,.m4a,.webm"
            className="hidden"
            disabled={busy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleUploadOrRecord(f);
              e.target.value = "";
            }}
          />
        </label>

        <AudioRecorderButton
          onRecorded={handleUploadOrRecord}
          onError={setError}
          disabled={busy}
          label="Record Mic"
        />
      </div>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {!selectedAudio ? (
        <div className="bg-white border border-dashed border-slate-300 rounded-lg p-12 text-center text-sm text-slate-500">
          Upload or record an audio file to start adding timestamped speech annotations.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-4">
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-semibold text-slate-900">
                  {selectedAudio.original_filename}
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-slate-500">Waveform click sets:</span>
                  <button
                    type="button"
                    onClick={() => setClickMode("start")}
                    className={`px-2.5 py-1 rounded border cursor-pointer ${
                      clickMode === "start"
                        ? "bg-blue-600 text-white border-blue-600"
                        : "bg-white text-slate-700 border-slate-300"
                    }`}
                  >
                    Start Time
                  </button>
                  <button
                    type="button"
                    onClick={() => setClickMode("end")}
                    className={`px-2.5 py-1 rounded border cursor-pointer ${
                      clickMode === "end"
                        ? "bg-blue-600 text-white border-blue-600"
                        : "bg-white text-slate-700 border-slate-300"
                    }`}
                  >
                    End Time
                  </button>
                </div>
              </div>

              <WaveformViewer
                audioUrl={selectedAudio.audio_url}
                waveform={selectedAudio.analysis.waveform}
                durationSec={selectedAudio.duration_sec}
                silenceSegments={selectedAudio.analysis.objective_metrics.silence_segments}
                clippingRegions={selectedAudio.analysis.objective_metrics.clipping_regions}
                annotations={annotations}
                selectedRange={{
                  start: Number(startTime) || 0,
                  end: Number(endTime) || 0,
                }}
                onTimeClick={handleWaveformClick}
              />
            </div>

            {/* Existing annotations list */}
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <h2 className="text-sm font-semibold text-slate-900 mb-3">
                Annotations for This Recording ({annotations.length})
              </h2>
              {annotations.length === 0 ? (
                <div className="text-sm text-slate-500 py-6 text-center border border-dashed border-slate-200 rounded">
                  No annotations added yet for this recording.
                </div>
              ) : (
                <div className="divide-y divide-slate-200">
                  {annotations.map((ann) => (
                    <div
                      key={ann.id}
                      className="py-3 flex items-start justify-between gap-4"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-semibold px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
                            {ann.category}
                          </span>
                          <span
                            className={`text-xs font-medium px-2 py-0.5 rounded uppercase ${
                              ann.severity === "critical"
                                ? "bg-red-100 text-red-800"
                                : ann.severity === "high"
                                ? "bg-amber-100 text-amber-800"
                                : "bg-slate-100 text-slate-700"
                            }`}
                          >
                            {ann.severity}
                          </span>
                          <span className="text-xs font-mono text-slate-500">
                            {ann.start_time.toFixed(2)}s – {ann.end_time.toFixed(2)}s
                          </span>
                        </div>
                        <p className="text-sm text-slate-800">{ann.description}</p>
                        {ann.annotator_notes && (
                          <p className="text-xs text-slate-500">
                            Note: {ann.annotator_notes}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDelete(ann.id)}
                        className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                        title="Delete annotation"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* New annotation form */}
          <form
            onSubmit={handleAddAnnotation}
            className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 h-fit"
          >
            <h2 className="text-sm font-semibold text-slate-900">
              Add Timestamped Annotation
            </h2>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Start (s)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="w-full text-sm border border-slate-300 rounded-md px-2.5 py-1.5"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  End (s)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  className="w-full text-sm border border-slate-300 rounded-md px-2.5 py-1.5"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Error Category
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full text-sm border border-slate-300 rounded-md px-2.5 py-2 bg-white"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Severity
              </label>
              <select
                value={severity}
                onChange={(e) =>
                  setSeverity(e.target.value as (typeof SEVERITIES)[number])
                }
                className="w-full text-sm border border-slate-300 rounded-md px-2.5 py-2 bg-white"
              >
                {SEVERITIES.map((s) => (
                  <option key={s} value={s}>
                    {s.charAt(0).toUpperCase() + s.slice(1)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Description
              </label>
              <textarea
                rows={3}
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="What speech/audio issue occurs in this span?"
                className="w-full text-sm border border-slate-300 rounded-md px-3 py-2"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Annotator Notes (optional)
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Model/speaker context or follow-up"
                className="w-full text-sm border border-slate-300 rounded-md px-3 py-1.5"
              />
            </div>

            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-md bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 cursor-pointer"
            >
              <PlusCircle className="w-4 h-4" />
              Save Annotation
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
