"use client";

import React, { useEffect, useState } from "react";
import {
  Upload,
  AlertCircle,
  CheckCircle2,
  Download,
  FileAudio,
  Sparkles,
  Save,
} from "lucide-react";
import AudioRecorderButton from "@/components/AudioRecorderButton";
import WaveformViewer from "@/components/WaveformViewer";
import SpectrogramViewer from "@/components/SpectrogramViewer";
import {
  ApiClientError,
  analyzeAudioFile,
  createAnnotation,
  createEvaluation,
  denoiseAudio,
  getEvaluationsCsvUrl,
  listAnnotations,
  listAudioRecordings,
  transcribeAudio,
} from "@/lib/api";
import type {
  AnnotationRecord,
  AudioAnalysisResponse,
  AudioRecordingListItem,
  SubjectiveRatings,
} from "@/types/callsense";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function AudioAnalysisPage() {
  const [recordings, setRecordings] = useState<AudioRecordingListItem[]>([]);
  const [analysis, setAnalysis] = useState<AudioAnalysisResponse | null>(null);
  const [annotations, setAnnotations] = useState<AnnotationRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const [denoising, setDenoising] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [savingEval, setSavingEval] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Transcript & WER/CER state
  const [asrLang, setAsrLang] = useState("unknown");
  const [detectedLang, setDetectedLang] = useState<string | null>(null);
  const [langProb, setLangProb] = useState<number | null>(null);
  const [referenceTranscript, setReferenceTranscript] = useState("");
  const [hypothesisTranscript, setHypothesisTranscript] = useState("");

  // Subjective ratings (strictly human-entered, 1-5)
  const [ratings, setRatings] = useState<SubjectiveRatings>({});
  const [overallNotes, setOverallNotes] = useState("");
  const [savedEvalId, setSavedEvalId] = useState<string | null>(null);

  // Quick annotation inline
  const [annStart, setAnnStart] = useState("0");
  const [annEnd, setAnnEnd] = useState("0.5");
  const [annCat, setAnnCat] = useState("Clipping");
  const [annSev, setAnnSev] = useState("medium");
  const [annDesc, setAnnDesc] = useState("");

  const loadLibrary = async () => {
    try {
      const list = await listAudioRecordings();
      setRecordings(list);
    } catch {
      // ignore initial empty fetch errors
    }
  };

  useEffect(() => {
    let active = true;
    listAudioRecordings()
      .then((list) => {
        if (!active) return;
        setRecordings(list);
        if (list.length > 0) {
          const latest = list[0];
          setAnalysis({
            audio_id: latest.id,
            original_filename: latest.original_filename,
            audio_url: latest.audio_url,
            created_at: latest.created_at,
            ...latest.analysis,
          });
          setAnnStart("0");
          setAnnEnd(Math.min(1, latest.duration_sec).toFixed(2));
          listAnnotations(latest.id)
            .then((res) => {
              if (active) setAnnotations(res.annotations);
            })
            .catch(() => {
              if (active) setAnnotations([]);
            });
        }
      })
      .catch(() => {
        // ignore initial empty fetch errors
      });
    return () => {
      active = false;
    };
  }, []);

  const loadAnnotationsFor = async (audioId: string) => {
    try {
      const res = await listAnnotations(audioId);
      setAnnotations(res.annotations);
    } catch {
      setAnnotations([]);
    }
  };

  const handleFileAnalyze = async (file: File) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    setSavedEvalId(null);
    setDetectedLang(null);
    setLangProb(null);
    try {
      const res = await analyzeAudioFile(file);
      setAnalysis(res);
      setAnnStart("0");
      setAnnEnd(Math.min(1, res.metadata.duration_sec).toFixed(2));
      await Promise.all([loadLibrary(), loadAnnotationsFor(res.audio_id)]);
      setNotice(`Analyzed "${res.original_filename}" (${res.metadata.duration_sec}s, ${res.metadata.sample_rate} Hz).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Audio analysis failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleSelectExisting = async (id: string) => {
    const found = recordings.find((r) => r.id === id);
    if (!found) return;
    setAnalysis({
      audio_id: found.id,
      original_filename: found.original_filename,
      audio_url: found.audio_url,
      created_at: found.created_at,
      ...found.analysis,
    });
    setSavedEvalId(null);
    setError(null);
    setNotice(null);
    await loadAnnotationsFor(found.id);
  };

  const handleTranscribe = async () => {
    if (!analysis) return;
    setTranscribing(true);
    setError(null);
    setNotice(null);
    try {
      const res = await transcribeAudio({
        audio_id: analysis.audio_id,
        language_code: asrLang,
        mode: "transcribe",
        model: "saaras:v4",
      });
      setHypothesisTranscript(res.transcript);
      setDetectedLang(res.detected_language);
      setLangProb(res.language_probability);
      setNotice("Transcription completed via Sarvam Saaras.");
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 503) {
        setError(`External ASR unavailable: ${err.message}`);
      } else {
        setError(err instanceof Error ? err.message : "Transcription failed.");
      }
    } finally {
      setTranscribing(false);
    }
  };

  const handleSaveEvaluation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!analysis) return;
    setSavingEval(true);
    setError(null);
    setNotice(null);
    try {
      const ev = await createEvaluation({
        audio_id: analysis.audio_id,
        reference_transcript: referenceTranscript.trim() || undefined,
        hypothesis_transcript: hypothesisTranscript.trim() || undefined,
        subjective_ratings: ratings,
        overall_notes: overallNotes.trim() || undefined,
      });
      setSavedEvalId(ev.id);
      const werText =
        ev.objective_metrics.wer !== null && ev.objective_metrics.wer !== undefined
          ? ` (WER: ${(ev.objective_metrics.wer * 100).toFixed(1)}%, CER: ${((ev.objective_metrics.cer || 0) * 100).toFixed(1)}%)`
          : "";
      setNotice(`Saved evaluation record ${ev.id.slice(0, 8)}${werText}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save evaluation.");
    } finally {
      setSavingEval(false);
    }
  };

  const handleQuickAnnotation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!analysis || !annDesc.trim()) return;
    setError(null);
    try {
      await createAnnotation({
        audio_id: analysis.audio_id,
        start_time: Number(annStart),
        end_time: Number(annEnd),
        category: annCat,
        severity: annSev,
        description: annDesc,
      });
      setAnnDesc("");
      await loadAnnotationsFor(analysis.audio_id);
      setNotice("Saved manual error annotation.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save annotation.");
    }
  };

  const obj = analysis?.objective_metrics;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            Speech Quality Evaluation & Acoustic Analysis
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Upload or record audio to inspect objective signal metrics, waveform, spectrogram, and record human listening scores.
          </p>
        </div>
        <a
          href={getEvaluationsCsvUrl()}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 self-start"
        >
          <Download className="w-4 h-4" />
          Export CSV
        </a>
      </div>

      {/* Upload & Record Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center gap-3">
        <label className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 cursor-pointer">
          <Upload className="w-4 h-4" />
          <span>{busy ? "Analyzing..." : "Upload Audio (WAV/MP3/OGG)"}</span>
          <input
            type="file"
            accept="audio/*,.wav,.mp3,.ogg,.flac,.m4a,.webm"
            className="hidden"
            disabled={busy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleFileAnalyze(f);
              e.target.value = "";
            }}
          />
        </label>

        <AudioRecorderButton
          onRecorded={handleFileAnalyze}
          onError={setError}
          disabled={busy}
          label="Record from Mic (WAV)"
        />

        {recordings.length > 0 && (
          <div className="flex items-center gap-2 ml-auto">
            <FileAudio className="w-4 h-4 text-slate-400" />
            <select
              aria-label="Load existing recording"
              value={analysis?.audio_id || ""}
              onChange={(e) => handleSelectExisting(e.target.value)}
              className="text-sm border border-slate-300 rounded-md px-2.5 py-1.5 bg-white text-slate-800 max-w-xs"
            >
              <option value="" disabled>
                Load analyzed recording ({recordings.length})
              </option>
              {recordings.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.original_filename} ({r.duration_sec}s)
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{notice}</span>
        </div>
      )}

      {!analysis || !obj ? (
        <div className="bg-white border border-dashed border-slate-300 rounded-lg p-12 text-center text-sm text-slate-500">
          Upload an audio file or record via your browser microphone to begin objective acoustic evaluation.
        </div>
      ) : (
        <div className="space-y-6">
          {/* Plain-English Quality Verdict & Quick Actions */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-slate-900">
                  {analysis.original_filename}
                </span>
                <span
                  className={`text-xs font-medium px-2 py-0.5 rounded ${
                    analysis.detected_issues.some((i) => i.severity === "critical")
                      ? "bg-red-100 text-red-800"
                      : analysis.detected_issues.length > 0
                      ? "bg-amber-100 text-amber-800"
                      : "bg-emerald-100 text-emerald-800"
                  }`}
                >
                  {analysis.detected_issues.some((i) => i.severity === "critical")
                    ? "Issues Detected"
                    : analysis.detected_issues.length > 0
                    ? "Warnings Found"
                    : "Clean Signal"}
                </span>
              </div>
              <p className="text-xs text-slate-600">
                {obj.is_clipped
                  ? `Distortion detected (${obj.clipping_percentage}% clipped). `
                  : "No clipping distortion. "}
                {obj.silence_percentage >= 45
                  ? `High dead-air silence (${obj.silence_percentage}%). `
                  : `${obj.silence_percentage}% silence. `}
                {obj.snr_db !== null
                  ? `Speech-to-noise clarity: ${obj.snr_db} dB (${obj.snr_db >= 20 ? "clean" : obj.snr_db >= 12 ? "moderate noise" : "noisy"}).`
                  : "Continuous speech/no pause to measure background noise."}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={async () => {
                  setDenoising(true);
                  setError(null);
                  setNotice(null);
                  try {
                    const cleaned = await denoiseAudio(analysis.audio_id);
                    setAnalysis(cleaned);
                    await loadLibrary();
                    setNotice(
                      `Created denoised audio "${cleaned.original_filename}" (SNR: ${
                        cleaned.objective_metrics.snr_db !== null
                          ? `${cleaned.objective_metrics.snr_db} dB`
                          : "N/A"
                      }). Compare Original vs Denoised in A/B Comparison!`
                    );
                  } catch (err) {
                    setError(
                      err instanceof Error ? err.message : "Noise reduction failed."
                    );
                  } finally {
                    setDenoising(false);
                  }
                }}
                disabled={denoising}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                {denoising ? "Cleaning Noise..." : "Reduce Background Noise"}
              </button>
              <button
                type="button"
                onClick={handleTranscribe}
                disabled={transcribing}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {transcribing ? "Transcribing..." : "Transcribe Speech"}
              </button>
              <button
                type="button"
                onClick={async () => {
                  setSavingEval(true);
                  setError(null);
                  try {
                    const ev = await createEvaluation({
                      audio_id: analysis.audio_id,
                      reference_transcript: referenceTranscript.trim() || undefined,
                      hypothesis_transcript: hypothesisTranscript.trim() || undefined,
                      subjective_ratings: ratings,
                      overall_notes: overallNotes.trim() || undefined,
                    });
                    setSavedEvalId(ev.id);
                    setNotice(`Saved "${analysis.original_filename}" to Evaluation History.`);
                  } catch (err) {
                    setError(err instanceof Error ? err.message : "Failed to save evaluation.");
                  } finally {
                    setSavingEval(false);
                  }
                }}
                disabled={savingEval}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {savingEval ? "Saving..." : "Save to History"}
              </button>
            </div>
          </div>

          {hypothesisTranscript && (
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 space-y-1">
              <div className="flex items-center justify-between text-xs font-semibold text-blue-900">
                <span>Detected Speech Transcript (Sarvam Saaras)</span>
                {detectedLang && (
                  <span className="font-mono">
                    Language: {detectedLang}
                    {langProb !== null ? ` (${(langProb * 100).toFixed(0)}%)` : ""}
                  </span>
                )}
              </div>
              <p className="text-sm text-slate-900 leading-relaxed">{hypothesisTranscript}</p>
            </div>
          )}

          {/* File Metadata & Signal Flags */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <div className="text-xs text-slate-500">Duration</div>
              <div className="text-lg font-semibold text-slate-900 mt-0.5">
                {obj.duration_sec} s
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <div className="text-xs text-slate-500">Sample Rate</div>
              <div className="text-lg font-semibold text-slate-900 mt-0.5">
                {obj.sample_rate.toLocaleString()} Hz
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <div className="text-xs text-slate-500">Channels</div>
              <div className="text-lg font-semibold text-slate-900 mt-0.5">
                {obj.channels === 1 ? "Mono (1)" : `${obj.channels} ch`}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <div className="text-xs text-slate-500">File Size</div>
              <div className="text-lg font-semibold text-slate-900 mt-0.5">
                {formatBytes(obj.file_size_bytes)}
              </div>
            </div>
          </div>

          {/* Waveform & Spectrogram */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
              <div className="text-sm font-semibold text-slate-900">
                Audio Playback & Amplitude Waveform
              </div>
              <WaveformViewer
                audioUrl={analysis.audio_url}
                waveform={analysis.waveform}
                durationSec={obj.duration_sec}
                silenceSegments={obj.silence_segments}
                clippingRegions={obj.clipping_regions}
                annotations={annotations}
              />
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
              <div className="text-sm font-semibold text-slate-900">
                Frequency Spectrum
              </div>
              <SpectrogramViewer
                spectrogram={analysis.spectrogram}
                durationSec={obj.duration_sec}
              />
            </div>
          </div>

          {/* Objective Signal Metrics (Separated Clearly from Subjective Ratings) */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Objective Signal Metrics (Computed from Waveform)
                </h2>
                <p className="text-xs text-slate-500">
                  Deterministic measurements derived strictly from decoded PCM samples.
                </p>
              </div>
              <span className="text-xs font-medium px-2.5 py-1 rounded bg-slate-100 text-slate-700">
                Objective Layer
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-sm">
              <div className="border border-slate-200 rounded-md p-3">
                <div className="text-xs text-slate-500">RMS Energy</div>
                <div className="font-semibold text-slate-900 mt-0.5">
                  {obj.rms_energy}
                </div>
                <div className="text-xs text-slate-500">{obj.rms_db} dBFS</div>
              </div>

              <div className="border border-slate-200 rounded-md p-3">
                <div className="text-xs text-slate-500">Peak Amplitude</div>
                <div className="font-semibold text-slate-900 mt-0.5">
                  {obj.peak_amplitude}
                </div>
                <div className="text-xs text-slate-500">
                  Crest {obj.crest_factor_db} dB
                </div>
              </div>

              <div
                className={`border rounded-md p-3 ${
                  obj.is_clipped
                    ? "border-red-300 bg-red-50"
                    : "border-slate-200"
                }`}
              >
                <div className="text-xs text-slate-500">Clipping</div>
                <div
                  className={`font-semibold mt-0.5 ${
                    obj.is_clipped ? "text-red-700" : "text-slate-900"
                  }`}
                >
                  {obj.clipping_percentage}%
                </div>
                <div className="text-xs text-slate-500">
                  {obj.clipped_samples} samples
                </div>
              </div>

              <div className="border border-slate-200 rounded-md p-3">
                <div className="text-xs text-slate-500">Silence Ratio</div>
                <div className="font-semibold text-slate-900 mt-0.5">
                  {obj.silence_percentage}%
                </div>
                <div className="text-xs text-slate-500">
                  {obj.total_silence_sec}s ({obj.silence_segments.length} segs)
                </div>
              </div>

              <div className="border border-slate-200 rounded-md p-3">
                <div className="text-xs text-slate-500">Approx. SNR</div>
                <div className="font-semibold text-slate-900 mt-0.5">
                  {obj.snr_db !== null ? `${obj.snr_db} dB` : "N/A"}
                </div>
                <div className="text-[11px] text-slate-500 truncate" title={obj.snr_note}>
                  {obj.snr_db !== null ? "Noise-floor est." : "No noise floor"}
                </div>
              </div>

              <div className="border border-slate-200 rounded-md p-3">
                <div className="text-xs text-slate-500">Zero Crossing</div>
                <div className="font-semibold text-slate-900 mt-0.5">
                  {obj.zero_crossing_rate}
                </div>
                <div className="text-xs text-slate-500">
                  Thresh {obj.silence_threshold_db} dB
                </div>
              </div>
            </div>

            <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded px-3 py-2">
              <span className="font-medium">SNR Note:</span> {obj.snr_note}
            </div>

            {/* Detected Issues & Silence Segments */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                  Detected Acoustic Flags ({analysis.detected_issues.length})
                </h3>
                {analysis.detected_issues.length === 0 ? (
                  <div className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-3 py-2">
                    No automatic clipping, excessive silence, or low-SNR flags triggered.
                  </div>
                ) : (
                  <ul className="space-y-1.5">
                    {analysis.detected_issues.map((issue, idx) => (
                      <li
                        key={idx}
                        className={`text-xs rounded px-3 py-2 border ${
                          issue.severity === "critical"
                            ? "bg-red-50 border-red-200 text-red-800"
                            : issue.severity === "warning"
                            ? "bg-amber-50 border-amber-200 text-amber-800"
                            : "bg-blue-50 border-blue-200 text-blue-800"
                        }`}
                      >
                        <span className="font-semibold uppercase mr-1.5">
                          [{issue.severity}]
                        </span>
                        {issue.message}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                  Silence Segments ({obj.silence_segments.length})
                </h3>
                {obj.silence_segments.length === 0 ? (
                  <div className="text-xs text-slate-500 border border-slate-200 rounded px-3 py-2">
                    No sustained silence segments (≥ 0.25s) detected.
                  </div>
                ) : (
                  <div className="max-h-32 overflow-y-auto border border-slate-200 rounded divide-y divide-slate-100 text-xs">
                    {obj.silence_segments.map((seg, idx) => (
                      <div
                        key={idx}
                        className="px-3 py-1.5 flex items-center justify-between text-slate-700 font-mono"
                      >
                        <span>
                          {seg.start.toFixed(2)}s → {seg.end.toFixed(2)}s
                        </span>
                        <span className="text-slate-500">{seg.duration.toFixed(2)}s</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* ASR + WER/CER + Subjective Listening Evaluation */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <form
              onSubmit={handleSaveEvaluation}
              className="bg-white border border-slate-200 rounded-lg p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Transcript Accuracy (WER/CER) & Human Listening Test
                  </h2>
                  <p className="text-xs text-slate-500">
                    Subjective ratings (1–5) are human-entered and stored separately from signal metrics.
                  </p>
                </div>
                <span className="text-xs font-medium px-2.5 py-1 rounded bg-blue-50 text-blue-700 border border-blue-200">
                  Subjective + Eval
                </span>
              </div>

              {/* Sarvam ASR bar */}
              <div className="p-3 rounded-md bg-slate-50 border border-slate-200 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={asrLang}
                    onChange={(e) => setAsrLang(e.target.value)}
                    className="text-xs border border-slate-300 rounded px-2 py-1.5 bg-white"
                  >
                    <option value="unknown">Auto-detect language</option>
                    <option value="en-IN">English (en-IN)</option>
                    <option value="hi-IN">Hindi (hi-IN)</option>
                    <option value="kn-IN">Kannada (kn-IN)</option>
                  </select>
                  <button
                    type="button"
                    onClick={handleTranscribe}
                    disabled={transcribing}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {transcribing ? "Transcribing..." : "Transcribe with Sarvam Saaras"}
                  </button>
                  {detectedLang && (
                    <span className="text-xs text-slate-600 ml-auto">
                      Detected: <strong>{detectedLang}</strong>
                      {langProb !== null ? ` (${(langProb * 100).toFixed(0)}%)` : ""}
                    </span>
                  )}
                </div>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Reference Transcript (ground truth, optional for WER/CER)
                  </label>
                  <textarea
                    rows={2}
                    value={referenceTranscript}
                    onChange={(e) => setReferenceTranscript(e.target.value)}
                    placeholder="Enter expected ground-truth utterance..."
                    className="w-full text-sm border border-slate-300 rounded-md px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Hypothesis Transcript (ASR output or manual transcript)
                  </label>
                  <textarea
                    rows={2}
                    value={hypothesisTranscript}
                    onChange={(e) => setHypothesisTranscript(e.target.value)}
                    placeholder="Transcribed speech text..."
                    className="w-full text-sm border border-slate-300 rounded-md px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              {/* Subjective Ratings */}
              <div className="pt-1">
                <div className="text-xs font-semibold text-slate-700 mb-2">
                  Subjective Human Ratings (Optional, 1 = Poor, 5 = Excellent)
                </div>
                <div className="grid grid-cols-2 gap-3">
                  {(
                    [
                      ["naturalness", "Naturalness"],
                      ["intelligibility", "Intelligibility"],
                      ["pronunciation", "Pronunciation"],
                      ["overall_quality", "Overall Quality"],
                    ] as const
                  ).map(([key, label]) => (
                    <div key={key}>
                      <label className="block text-xs text-slate-600 mb-1">
                        {label}
                      </label>
                      <select
                        value={ratings[key] ?? ""}
                        onChange={(e) =>
                          setRatings((prev) => ({
                            ...prev,
                            [key]: e.target.value ? Number(e.target.value) : null,
                          }))
                        }
                        className="w-full text-sm border border-slate-300 rounded-md px-2.5 py-1.5 bg-white"
                      >
                        <option value="">Not rated</option>
                        {[1, 2, 3, 4, 5].map((n) => (
                          <option key={n} value={n}>
                            {n} / 5
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Evaluation Notes
                </label>
                <input
                  type="text"
                  value={overallNotes}
                  onChange={(e) => setOverallNotes(e.target.value)}
                  placeholder="Listening observations, speaker artifacts, prosody notes..."
                  className="w-full text-sm border border-slate-300 rounded-md px-3 py-2"
                />
              </div>

              <button
                type="submit"
                disabled={savingEval}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
              >
                <Save className="w-4 h-4" />
                {savingEval ? "Saving..." : "Save Structured Evaluation Record"}
              </button>

              {savedEvalId && (
                <div className="text-xs text-emerald-700">
                  Saved record ID: <span className="font-mono">{savedEvalId}</span>
                </div>
              )}
            </form>

            {/* Quick Error Annotation Panel */}
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Quick Error Annotation ({annotations.length} on this clip)
                </h2>
                <p className="text-xs text-slate-500">
                  Log timestamped defects directly on this recording. Use the Annotations page for waveform click-range tagging.
                </p>
              </div>

              <form onSubmit={handleQuickAnnotation} className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-slate-600 mb-1">
                      Start (sec)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={annStart}
                      onChange={(e) => setAnnStart(e.target.value)}
                      className="w-full text-sm border border-slate-300 rounded-md px-2.5 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-600 mb-1">
                      End (sec)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={annEnd}
                      onChange={(e) => setAnnEnd(e.target.value)}
                      className="w-full text-sm border border-slate-300 rounded-md px-2.5 py-1.5"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-slate-600 mb-1">
                      Error Category
                    </label>
                    <select
                      value={annCat}
                      onChange={(e) => setAnnCat(e.target.value)}
                      className="w-full text-sm border border-slate-300 rounded-md px-2.5 py-1.5 bg-white"
                    >
                      {[
                        "Clipping",
                        "Silence",
                        "Background noise",
                        "Pronunciation error",
                        "Speech unintelligibility",
                        "Gender/voice mismatch",
                        "Unnatural prosody",
                        "Incorrect transcription",
                        "Other",
                      ].map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-slate-600 mb-1">
                      Severity
                    </label>
                    <select
                      value={annSev}
                      onChange={(e) => setAnnSev(e.target.value)}
                      className="w-full text-sm border border-slate-300 rounded-md px-2.5 py-1.5 bg-white"
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                      <option value="critical">Critical</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs text-slate-600 mb-1">
                    Description
                  </label>
                  <input
                    type="text"
                    required
                    value={annDesc}
                    onChange={(e) => setAnnDesc(e.target.value)}
                    placeholder="Describe observed speech issue..."
                    className="w-full text-sm border border-slate-300 rounded-md px-3 py-1.5"
                  />
                </div>

                <button
                  type="submit"
                  className="px-3.5 py-2 rounded-md border border-slate-300 bg-white text-slate-800 text-sm font-medium hover:bg-slate-50 cursor-pointer"
                >
                  Add Annotation
                </button>
              </form>

              {annotations.length > 0 && (
                <div className="border-t border-slate-200 pt-3 space-y-2 max-h-48 overflow-y-auto">
                  {annotations.map((ann) => (
                    <div
                      key={ann.id}
                      className="text-xs border border-slate-200 rounded p-2.5 bg-slate-50"
                    >
                      <div className="flex items-center justify-between font-medium text-slate-800">
                        <span>
                          {ann.category} ({ann.severity})
                        </span>
                        <span className="font-mono text-slate-500">
                          {ann.start_time.toFixed(2)}s – {ann.end_time.toFixed(2)}s
                        </span>
                      </div>
                      <div className="text-slate-600 mt-1">{ann.description}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
