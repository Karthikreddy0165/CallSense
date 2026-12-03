"use client";

import React, { useEffect, useState } from "react";
import { Download, Code2, X, PhoneCall } from "lucide-react";
import {
  getEvaluationsCsvUrl,
  listComparisons,
  listConversations,
  listEvaluations,
  resolveAudioUrl,
} from "@/lib/api";
import type {
  ComparisonRecord,
  ConversationRecord,
  EvaluationRecord,
} from "@/types/callsense";

export default function EvaluationHistoryPage() {
  const [evaluations, setEvaluations] = useState<EvaluationRecord[]>([]);
  const [comparisons, setComparisons] = useState<ComparisonRecord[]>([]);
  const [conversations, setConversations] = useState<ConversationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedJson, setSelectedJson] = useState<unknown | null>(null);
  const [selectedCall, setSelectedCall] = useState<ConversationRecord | null>(null);

  useEffect(() => {
    Promise.all([listEvaluations(), listComparisons(), listConversations()])
      .then(([evs, comps, convs]) => {
        setEvaluations(evs);
        setComparisons(comps);
        setConversations(convs);
      })
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            History & Structured Records
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Inspect saved Voice Agent calls, speech evaluation records, A/B comparisons, and CSV exports.
          </p>
        </div>
        <a
          href={getEvaluationsCsvUrl()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 self-start"
        >
          <Download className="w-4 h-4" />
          Export CSV
        </a>
      </div>

      {/* Voice Agent Call History */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex items-center gap-2 mb-3">
          <PhoneCall className="w-4 h-4 text-blue-600" />
          <h2 className="text-sm font-semibold text-slate-900">
            Voice Agent Call History ({conversations.length})
          </h2>
        </div>
        {loading ? (
          <div className="text-sm text-slate-500 py-6 text-center">Loading...</div>
        ) : conversations.length === 0 ? (
          <div className="text-sm text-slate-500 py-6 text-center border border-dashed border-slate-200 rounded">
            No Voice Agent calls recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="text-xs text-slate-500 uppercase border-b border-slate-200">
                <tr>
                  <th className="py-2 pr-4">Borrower</th>
                  <th className="py-2 pr-4">Language</th>
                  <th className="py-2 pr-4">Final State</th>
                  <th className="py-2 pr-4">Flags</th>
                  <th className="py-2 pr-4">Turns</th>
                  <th className="py-2 pr-4">Updated</th>
                  <th className="py-2 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {conversations.map((conv) => (
                  <tr key={conv.id}>
                    <td className="py-2.5 pr-4 font-medium text-slate-900">
                      {conv.borrower_name || conv.borrower_profile?.name || "Ramesh"}
                    </td>
                    <td className="py-2.5 pr-4 text-xs font-mono text-slate-600">
                      {conv.language}
                    </td>
                    <td className="py-2.5 pr-4">
                      <span className="text-xs font-mono px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
                        {conv.state}
                      </span>
                    </td>
                    <td className="py-2.5 pr-4 text-xs text-slate-600">
                      {[
                        conv.borrower_verified ? "Verified" : "Unverified",
                        conv.escalated ? "Escalated" : null,
                        conv.do_not_contact ? "DNC" : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </td>
                    <td className="py-2.5 pr-4 text-xs text-slate-600">
                      {conv.messages?.length || 0}
                    </td>
                    <td className="py-2.5 pr-4 text-xs text-slate-500 whitespace-nowrap">
                      {new Date(conv.updated_at).toLocaleString()}
                    </td>
                    <td className="py-2.5 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setSelectedCall(conv)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-blue-200 bg-blue-50 text-xs text-blue-700 hover:bg-blue-100 cursor-pointer"
                      >
                        Transcript
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedJson(conv)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 text-xs text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        <Code2 className="w-3.5 h-3.5" />
                        JSON
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Evaluations Table */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <h2 className="text-sm font-semibold text-slate-900 mb-3">
          Speech Evaluations ({evaluations.length})
        </h2>
        {loading ? (
          <div className="text-sm text-slate-500 py-8 text-center">Loading...</div>
        ) : evaluations.length === 0 ? (
          <div className="text-sm text-slate-500 py-8 text-center border border-dashed border-slate-200 rounded">
            No evaluation records saved yet. Save one from Audio Analysis.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="text-xs text-slate-500 uppercase border-b border-slate-200">
                <tr>
                  <th className="py-2 pr-4">Recording</th>
                  <th className="py-2 pr-4">Objective Signal Metrics</th>
                  <th className="py-2 pr-4">WER / CER</th>
                  <th className="py-2 pr-4">Subjective Ratings (1–5)</th>
                  <th className="py-2 pr-4">Created</th>
                  <th className="py-2 text-right">JSON</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {evaluations.map((ev) => {
                  const obj = ev.objective_metrics;
                  const subj = ev.subjective_ratings;
                  return (
                    <tr key={ev.id} className="align-top">
                      <td className="py-3 pr-4">
                        <div className="font-medium text-slate-900">
                          {ev.audio_filename}
                        </div>
                        {ev.overall_notes && (
                          <div className="text-xs text-slate-500 mt-0.5">
                            {ev.overall_notes}
                          </div>
                        )}
                      </td>
                      <td className="py-3 pr-4 text-xs text-slate-600 font-mono space-y-0.5">
                        <div>
                          {obj.duration_sec}s · {obj.sample_rate}Hz · RMS {obj.rms_db}dB
                        </div>
                        <div>
                          Clip {obj.clipping_percentage}% · Sil {obj.silence_percentage}% · SNR{" "}
                          {obj.snr_db !== null ? `${obj.snr_db}dB` : "N/A"}
                        </div>
                      </td>
                      <td className="py-3 pr-4 text-xs font-mono text-slate-700">
                        {obj.wer !== null && obj.wer !== undefined
                          ? `WER ${(obj.wer * 100).toFixed(1)}% / CER ${((obj.cer || 0) * 100).toFixed(1)}%`
                          : "—"}
                      </td>
                      <td className="py-3 pr-4 text-xs text-slate-700">
                        {subj ? (
                          <div className="space-y-0.5">
                            <div>
                              Nat: {subj.naturalness ?? "—"} · Int:{" "}
                              {subj.intelligibility ?? "—"}
                            </div>
                            <div>
                              Pron: {subj.pronunciation ?? "—"} ·{" "}
                              <strong>Overall: {subj.overall_quality ?? "—"}/5</strong>
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400">Not rated</span>
                        )}
                      </td>
                      <td className="py-3 pr-4 text-xs text-slate-500 whitespace-nowrap">
                        {new Date(ev.created_at).toLocaleString()}
                      </td>
                      <td className="py-3 text-right">
                        <button
                          type="button"
                          onClick={() => setSelectedJson(ev)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 text-xs text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          <Code2 className="w-3.5 h-3.5" />
                          JSON
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Comparisons Summary */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <h2 className="text-sm font-semibold text-slate-900 mb-3">
          Saved A/B Listening Comparisons ({comparisons.length})
        </h2>
        {comparisons.length === 0 ? (
          <div className="text-sm text-slate-500 py-6 text-center border border-dashed border-slate-200 rounded">
            No A/B comparisons saved yet.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 text-sm">
            {comparisons.map((c) => (
              <div
                key={c.id}
                className="py-3 flex flex-wrap items-center justify-between gap-3"
              >
                <div>
                  <div className="font-medium text-slate-900">
                    {c.audio_a_filename} vs {c.audio_b_filename}
                  </div>
                  <div className="text-xs text-slate-600 mt-0.5">{c.rationale}</div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
                    Winner: {c.winner === "tie" ? "Tie" : `Sample ${c.winner}`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedJson(c)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 text-xs text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Code2 className="w-3.5 h-3.5" />
                    JSON
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Call Transcript Modal */}
      {selectedCall !== null && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-slate-200 max-w-2xl w-full max-h-[85vh] flex flex-col">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-900">
                Call Transcript —{" "}
                {selectedCall.borrower_name ||
                  selectedCall.borrower_profile?.name ||
                  "Borrower"}{" "}
                ({selectedCall.language})
              </span>
              <button
                type="button"
                onClick={() => setSelectedCall(null)}
                className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 overflow-y-auto bg-slate-50">
              {selectedCall.messages.map((m, idx) => (
                <div
                  key={idx}
                  className={`rounded-lg p-3 text-sm space-y-1.5 ${
                    m.role === "user"
                      ? "bg-blue-600 text-white ml-8"
                      : "bg-white border border-slate-200 text-slate-800 mr-8"
                  }`}
                >
                  <div className="text-[11px] opacity-75 font-semibold">
                    {m.role === "user"
                      ? selectedCall.borrower_name || "Borrower"
                      : `CallSense AI (${m.state || selectedCall.state})`}
                  </div>
                  <p>{m.content}</p>
                  {m.audioUrl && (
                    <audio
                      controls
                      src={resolveAudioUrl(m.audioUrl)}
                      className="w-full h-8 mt-1"
                    />
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Structured JSON Modal */}
      {selectedJson !== null && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-slate-200 max-w-3xl w-full max-h-[85vh] flex flex-col">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-900">
                Structured JSON Record
              </span>
              <button
                type="button"
                onClick={() => setSelectedJson(null)}
                className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <pre className="p-4 text-xs font-mono text-slate-800 overflow-auto bg-slate-50">
              {JSON.stringify(selectedJson, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
