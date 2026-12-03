"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  AudioLines,
  FileCheck2,
  MessageSquareWarning,
  PhoneCall,
  Star,
  ArrowRight,
  Download,
} from "lucide-react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { getEvaluationsCsvUrl, getOverview } from "@/lib/api";
import type { OverviewStats } from "@/types/callsense";

export default function OverviewPage() {
  const [stats, setStats] = useState<OverviewStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getOverview()
      .then(setStats)
      .catch((err) =>
        setError(err instanceof Error ? err.message : "Failed to load overview.")
      )
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-8 w-56 bg-slate-200 rounded animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-28 bg-white border border-slate-200 rounded-lg animate-pulse"
            />
          ))}
        </div>
      </div>
    );
  }

  if (error || !stats) {
    return (
      <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
        {error || "Unable to connect to CallSense backend."}
      </div>
    );
  }

  const hasData =
    stats.total_recordings > 0 ||
    stats.total_evaluations > 0 ||
    stats.total_annotations > 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            Platform Overview
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Speech quality evaluation telemetry and multilingual voice recovery activity.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={getEvaluationsCsvUrl()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
          >
            <Download className="w-4 h-4" />
            Export CSV
          </a>
          <Link
            href="/audio-analysis"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700"
          >
            <AudioLines className="w-4 h-4" />
            Analyze Audio
          </Link>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Recordings Evaluated</span>
            <FileCheck2 className="w-4 h-4 text-blue-600" />
          </div>
          <div className="text-2xl font-semibold text-slate-900 mt-2">
            {stats.total_recordings}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {stats.total_evaluations} structured evaluation records
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Total Annotations</span>
            <MessageSquareWarning className="w-4 h-4 text-blue-600" />
          </div>
          <div className="text-2xl font-semibold text-slate-900 mt-2">
            {stats.total_annotations}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            Timestamped speech error tags
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Avg Human Quality Rating</span>
            <Star className="w-4 h-4 text-blue-600" />
          </div>
          <div className="text-2xl font-semibold text-slate-900 mt-2">
            {stats.avg_human_quality_rating !== null
              ? `${stats.avg_human_quality_rating} / 5`
              : "—"}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {stats.avg_human_quality_rating !== null
              ? "Mean subjective overall score"
              : "No human ratings submitted yet"}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Detected Audio Issues</span>
            <AlertTriangle className="w-4 h-4 text-amber-600" />
          </div>
          <div className="text-2xl font-semibold text-slate-900 mt-2">
            {stats.detected_audio_issues}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            Objective clipping, silence, SNR & level flags
          </div>
        </div>
      </div>

      {!hasData ? (
        <div className="bg-white border border-slate-200 rounded-lg p-8 text-center space-y-3">
          <h2 className="text-base font-semibold text-slate-900">
            No recordings or evaluations stored yet
          </h2>
          <p className="text-sm text-slate-600 max-w-lg mx-auto">
            Upload or record an audio sample in Audio Analysis to compute objective
            signal metrics, or launch the Voice Recovery Agent to run a multilingual call simulation.
          </p>
          <div className="flex flex-wrap justify-center gap-3 pt-2">
            <Link
              href="/audio-analysis"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700"
            >
              Open Audio Analysis
              <ArrowRight className="w-4 h-4" />
            </Link>
            <Link
              href="/voice-agent"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            >
              <PhoneCall className="w-4 h-4" />
              Open Voice Agent
            </Link>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Error Category Distribution */}
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <h2 className="text-sm font-semibold text-slate-900 mb-1">
              Error Category Distribution
            </h2>
            <p className="text-xs text-slate-500 mb-4">
              Counts of human-annotated speech & acoustic defects
            </p>
            {stats.error_category_distribution.length === 0 ? (
              <div className="h-56 flex items-center justify-center text-sm text-slate-500 border border-dashed border-slate-200 rounded">
                No annotations recorded yet. Add error tags in Annotations.
              </div>
            ) : (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={stats.error_category_distribution}
                    layout="vertical"
                    margin={{ top: 4, right: 16, left: 16, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 12 }} />
                    <YAxis
                      type="category"
                      dataKey="category"
                      width={150}
                      tick={{ fontSize: 11, fill: "#334155" }}
                    />
                    <Tooltip />
                    <Bar dataKey="count" fill="#2563eb" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Recent Evaluation Activity */}
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Recent Evaluation Activity
                </h2>
                <p className="text-xs text-slate-500">
                  Latest saved objective + subjective QA records
                </p>
              </div>
              <Link
                href="/history"
                className="text-xs font-medium text-blue-600 hover:underline"
              >
                View all
              </Link>
            </div>

            {stats.recent_evaluations.length === 0 ? (
              <div className="h-56 flex flex-col items-center justify-center text-sm text-slate-500 border border-dashed border-slate-200 rounded gap-2">
                <span>{stats.total_recordings} recording(s) analyzed, 0 evaluations saved yet.</span>
                <Link
                  href="/audio-analysis"
                  className="text-xs font-medium text-blue-600 hover:underline"
                >
                  Save an evaluation record →
                </Link>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {stats.recent_evaluations.map((ev) => (
                  <div
                    key={ev.id}
                    className="py-2.5 flex items-center justify-between gap-3 text-sm"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 truncate">
                        {ev.audio_filename}
                      </div>
                      <div className="text-xs text-slate-500">
                        {ev.objective_metrics.duration_sec}s ·{" "}
                        {ev.objective_metrics.sample_rate} Hz · Clip{" "}
                        {ev.objective_metrics.clipping_percentage}% · Silence{" "}
                        {ev.objective_metrics.silence_percentage}%
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-blue-50 text-blue-700 border border-blue-200">
                        {ev.subjective_ratings?.overall_quality
                          ? `${ev.subjective_ratings.overall_quality}/5`
                          : "Obj. Only"}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
