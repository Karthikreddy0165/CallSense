"use client";

import React, { useEffect, useState } from "react";
import { Upload, Save, AlertCircle, CheckCircle2 } from "lucide-react";
import WaveformViewer from "@/components/WaveformViewer";
import {
  analyzeAudioFile,
  createComparison,
  listAudioRecordings,
  listComparisons,
} from "@/lib/api";
import type {
  AudioAnalysisResponse,
  AudioRecordingListItem,
  ComparisonRecord,
} from "@/types/callsense";

function toAnalysisResponse(item: AudioRecordingListItem): AudioAnalysisResponse {
  return {
    audio_id: item.id,
    original_filename: item.original_filename,
    audio_url: item.audio_url,
    created_at: item.created_at,
    ...item.analysis,
  };
}

export default function ABComparisonPage() {
  const [recordings, setRecordings] = useState<AudioRecordingListItem[]>([]);
  const [sampleA, setSampleA] = useState<AudioAnalysisResponse | null>(null);
  const [sampleB, setSampleB] = useState<AudioAnalysisResponse | null>(null);
  const [history, setHistory] = useState<ComparisonRecord[]>([]);

  const [natA, setNatA] = useState(4);
  const [intA, setIntA] = useState(4);
  const [natB, setNatB] = useState(4);
  const [intB, setIntB] = useState(4);
  const [winner, setWinner] = useState<"A" | "B" | "tie">("A");
  const [rationale, setRationale] = useState("");
  const [busySide, setBusySide] = useState<"A" | "B" | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadData = async () => {
    try {
      const [recs, comps] = await Promise.all([
        listAudioRecordings(),
        listComparisons(),
      ]);
      setRecordings(recs);
      setHistory(comps);
    } catch {
      // ignore initial error
    }
  };

  useEffect(() => {
    let active = true;
    Promise.all([listAudioRecordings(), listComparisons()])
      .then(([recs, comps]) => {
        if (active) {
          setRecordings(recs);
          setHistory(comps);
        }
      })
      .catch(() => {
        // ignore initial error
      });
    return () => {
      active = false;
    };
  }, []);

  const handleUploadSide = async (side: "A" | "B", file: File) => {
    setBusySide(side);
    setError(null);
    setNotice(null);
    try {
      const res = await analyzeAudioFile(file);
      if (side === "A") setSampleA(res);
      else setSampleB(res);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to load Sample ${side}.`);
    } finally {
      setBusySide(null);
    }
  };

  const handleSaveComparison = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sampleA || !sampleB) {
      setError("Upload or select both Sample A and Sample B before saving.");
      return;
    }
    if (!rationale.trim()) {
      setError("Please explain why the chosen sample sounds better (or why they tie).");
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await createComparison({
        audio_a_id: sampleA.audio_id,
        audio_b_id: sampleB.audio_id,
        ratings_a: { naturalness: natA, intelligibility: intA },
        ratings_b: { naturalness: natB, intelligibility: intB },
        winner,
        rationale,
      });
      setRationale("");
      await loadData();
      setNotice(`Saved A/B listening comparison (${saved.id.slice(0, 8)}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save comparison.");
    } finally {
      setSaving(false);
    }
  };

  const renderSampleCard = (
    side: "A" | "B",
    sample: AudioAnalysisResponse | null,
    setSample: (s: AudioAnalysisResponse | null) => void,
    nat: number,
    setNat: (v: number) => void,
    intel: number,
    setIntel: (v: number) => void
  ) => (
    <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-slate-900">
          Sample {side}
        </h2>
        <div className="flex items-center gap-2">
          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            <span>{busySide === side ? "Analyzing..." : `Upload ${side}`}</span>
            <input
              type="file"
              accept="audio/*,.wav,.mp3,.ogg,.flac,.m4a,.webm"
              className="hidden"
              disabled={busySide !== null}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleUploadSide(side, f);
                e.target.value = "";
              }}
            />
          </label>
          {recordings.length > 0 && (
            <select
              value={sample?.audio_id || ""}
              onChange={(e) => {
                const found = recordings.find((r) => r.id === e.target.value);
                setSample(found ? toAnalysisResponse(found) : null);
              }}
              className="text-xs border border-slate-300 rounded-md px-2 py-1.5 bg-white max-w-[160px]"
            >
              <option value="">Pick existing...</option>
              {recordings.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.original_filename}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {!sample ? (
        <div className="h-44 border border-dashed border-slate-300 rounded-md flex items-center justify-center text-xs text-slate-500">
          Upload or select audio for Sample {side}
        </div>
      ) : (
        <>
          <div className="text-xs font-medium text-slate-700 truncate">
            {sample.original_filename}
          </div>
          <WaveformViewer
            audioUrl={sample.audio_url}
            waveform={sample.waveform}
            durationSec={sample.metadata.duration_sec}
            silenceSegments={sample.objective_metrics.silence_segments}
            clippingRegions={sample.objective_metrics.clipping_regions}
            height={104}
            compact
          />

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
            <div className="border border-slate-200 rounded p-2">
              <div className="text-slate-500">Duration</div>
              <div className="font-semibold text-slate-900">
                {sample.objective_metrics.duration_sec} s
              </div>
            </div>
            <div className="border border-slate-200 rounded p-2">
              <div className="text-slate-500">Sample Rate</div>
              <div className="font-semibold text-slate-900">
                {sample.objective_metrics.sample_rate} Hz
              </div>
            </div>
            <div className="border border-slate-200 rounded p-2">
              <div className="text-slate-500">RMS Energy</div>
              <div className="font-semibold text-slate-900">
                {sample.objective_metrics.rms_energy} ({sample.objective_metrics.rms_db} dB)
              </div>
            </div>
            <div className="border border-slate-200 rounded p-2">
              <div className="text-slate-500">Clipping %</div>
              <div className="font-semibold text-slate-900">
                {sample.objective_metrics.clipping_percentage}%
              </div>
            </div>
            <div className="border border-slate-200 rounded p-2">
              <div className="text-slate-500">Silence %</div>
              <div className="font-semibold text-slate-900">
                {sample.objective_metrics.silence_percentage}%
              </div>
            </div>
            <div className="border border-slate-200 rounded p-2">
              <div className="text-slate-500">Approx. SNR</div>
              <div className="font-semibold text-slate-900">
                {sample.objective_metrics.snr_db !== null
                  ? `${sample.objective_metrics.snr_db} dB`
                  : "N/A"}
              </div>
            </div>
          </div>

          <div className="border-t border-slate-200 pt-3 grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Human Naturalness (1–5)
              </label>
              <select
                value={nat}
                onChange={(e) => setNat(Number(e.target.value))}
                className="w-full text-sm border border-slate-300 rounded-md px-2.5 py-1.5 bg-white"
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n} / 5
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Human Intelligibility (1–5)
              </label>
              <select
                value={intel}
                onChange={(e) => setIntel(Number(e.target.value))}
                className="w-full text-sm border border-slate-300 rounded-md px-2.5 py-1.5 bg-white"
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n} / 5
                  </option>
                ))}
              </select>
            </div>
          </div>
        </>
      )}
    </div>
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
          A/B Speech Comparison
        </h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Side-by-side listening test comparing acoustic measurements and human perceptual ratings. No automatic winner is declared.
        </p>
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

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {renderSampleCard("A", sampleA, setSampleA, natA, setNatA, intA, setIntA)}
        {renderSampleCard("B", sampleB, setSampleB, natB, setNatB, intB, setIntB)}
      </div>

      {/* Evaluator judgment */}
      <form
        onSubmit={handleSaveComparison}
        className="bg-white border border-slate-200 rounded-lg p-5 space-y-4"
      >
        <h2 className="text-sm font-semibold text-slate-900">
          Human Preference Judgment
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Which sample sounds better?
            </label>
            <div className="flex gap-2">
              {(["A", "B", "tie"] as const).map((choice) => (
                <button
                  key={choice}
                  type="button"
                  onClick={() => setWinner(choice)}
                  className={`flex-1 py-2 rounded-md text-sm font-medium border cursor-pointer ${
                    winner === choice
                      ? "bg-blue-600 text-white border-blue-600"
                      : "bg-white text-slate-700 border-slate-300 hover:bg-slate-50"
                  }`}
                >
                  {choice === "tie" ? "Tie" : `Sample ${choice}`}
                </button>
              ))}
            </div>
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Rationale (required — explain prosody, clarity, artifacts, noise)
            </label>
            <input
              type="text"
              required
              value={rationale}
              onChange={(e) => setRationale(e.target.value)}
              placeholder="e.g., Sample B preserves natural intonation without end-of-phrase clipping..."
              className="w-full text-sm border border-slate-300 rounded-md px-3 py-2"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={saving || !sampleA || !sampleB}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
        >
          <Save className="w-4 h-4" />
          {saving ? "Saving..." : "Save A/B Comparison Result"}
        </button>
      </form>

      {/* Saved comparisons */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <h2 className="text-sm font-semibold text-slate-900 mb-3">
          Saved Comparison Results ({history.length})
        </h2>
        {history.length === 0 ? (
          <div className="text-sm text-slate-500 py-6 text-center border border-dashed border-slate-200 rounded">
            No A/B comparisons saved yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="text-xs text-slate-500 uppercase border-b border-slate-200">
                <tr>
                  <th className="py-2 pr-4">Sample A</th>
                  <th className="py-2 pr-4">Sample B</th>
                  <th className="py-2 pr-4">Ratings (Nat/Int)</th>
                  <th className="py-2 pr-4">Winner</th>
                  <th className="py-2">Rationale</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {history.map((c) => (
                  <tr key={c.id}>
                    <td className="py-2.5 pr-4 font-medium text-slate-800">
                      {c.audio_a_filename}
                    </td>
                    <td className="py-2.5 pr-4 font-medium text-slate-800">
                      {c.audio_b_filename}
                    </td>
                    <td className="py-2.5 pr-4 text-xs text-slate-600 font-mono">
                      A: {c.ratings_a.naturalness}/{c.ratings_a.intelligibility} · B:{" "}
                      {c.ratings_b.naturalness}/{c.ratings_b.intelligibility}
                    </td>
                    <td className="py-2.5 pr-4">
                      <span className="px-2 py-0.5 rounded text-xs font-medium bg-blue-50 text-blue-700 border border-blue-200">
                        {c.winner === "tie" ? "Tie" : `Sample ${c.winner}`}
                      </span>
                    </td>
                    <td className="py-2.5 text-slate-600">{c.rationale}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
