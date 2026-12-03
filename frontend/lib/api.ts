import type {
  AgentResponse,
  AnnotationRecord,
  AudioAnalysisResponse,
  AudioRecordingListItem,
  ComparisonRecord,
  ConversationRecord,
  EvaluationRecord,
  HealthStatus,
  LedgerLoansResponse,
  OverviewStats,
  SubjectiveRatings,
  TranscriptionResponse,
} from "@/types/callsense";

export const API_BASE =
  process.env.NEXT_PUBLIC_SAME_ORIGIN === "true"
    ? ""
    : process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") ||
      "http://localhost:8000";

export function resolveAudioUrl(pathOrUrl: string): string {
  if (!pathOrUrl) return "";
  if (pathOrUrl.startsWith("http://") || pathOrUrl.startsWith("https://")) {
    return pathOrUrl;
  }
  return `${API_BASE}${pathOrUrl.startsWith("/") ? "" : "/"}${pathOrUrl}`;
}

export class ApiClientError extends Error {
  status: number;
  service?: string;

  constructor(message: string, status: number, service?: string) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.service = service;
  }
}

async function handleResponse<T>(res: Response): Promise<T> {
  if (res.ok) {
    return (await res.json()) as T;
  }
  let message = `Request failed (${res.status})`;
  let service: string | undefined;
  try {
    const body = await res.json();
    if (typeof body?.detail === "string") {
      message = body.detail;
    } else if (body?.detail && typeof body.detail === "object") {
      message = body.detail.message || JSON.stringify(body.detail);
      service = body.detail.service;
    }
  } catch {
    // keep default message
  }
  throw new ApiClientError(message, res.status, service);
}

export async function getHealth(): Promise<HealthStatus> {
  const res = await fetch(`${API_BASE}/health`, { cache: "no-store" });
  return handleResponse<HealthStatus>(res);
}

export async function getOverview(): Promise<OverviewStats> {
  const res = await fetch(`${API_BASE}/api/overview`, { cache: "no-store" });
  return handleResponse<OverviewStats>(res);
}

export async function listAudioRecordings(): Promise<AudioRecordingListItem[]> {
  const res = await fetch(`${API_BASE}/api/audio`, { cache: "no-store" });
  const data = await handleResponse<{ recordings: AudioRecordingListItem[] }>(res);
  return data.recordings;
}

export async function analyzeAudioFile(file: File): Promise<AudioAnalysisResponse> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`${API_BASE}/api/audio/analyze`, {
    method: "POST",
    body: form,
  });
  return handleResponse<AudioAnalysisResponse>(res);
}

export async function denoiseAudio(audioId: string): Promise<AudioAnalysisResponse> {
  const res = await fetch(`${API_BASE}/api/audio/${encodeURIComponent(audioId)}/denoise`, {
    method: "POST",
  });
  return handleResponse<AudioAnalysisResponse>(res);
}

export async function transcribeAudio(params: {
  file?: File;
  audio_id?: string;
  language_code?: string;
  mode?: string;
  model?: string;
}): Promise<TranscriptionResponse> {
  const form = new FormData();
  if (params.file) form.append("file", params.file);
  if (params.audio_id) form.append("audio_id", params.audio_id);
  form.append("language_code", params.language_code || "unknown");
  form.append("mode", params.mode || "transcribe");
  form.append("model", params.model || "saaras:v4");

  const res = await fetch(`${API_BASE}/api/audio/transcribe`, {
    method: "POST",
    body: form,
  });
  return handleResponse<TranscriptionResponse>(res);
}

export async function generateSpeech(params: {
  text: string;
  language_code: string;
  speaker?: string;
  model?: string;
  pace?: number;
  conversation_id?: string;
}): Promise<{
  audio_id: string;
  audio_url: string;
  language_code: string;
  speaker: string;
  model: string;
  duration_sec: number;
}> {
  const res = await fetch(`${API_BASE}/api/audio/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return handleResponse(res);
}

export async function listLedgerLoans(
  status = "OPEN",
  refresh = false
): Promise<LedgerLoansResponse> {
  const res = await fetch(
    `${API_BASE}/api/ledger/loans?status=${encodeURIComponent(status)}&refresh=${refresh}`,
    { cache: "no-store" }
  );
  return handleResponse<LedgerLoansResponse>(res);
}

export async function listConversations(): Promise<ConversationRecord[]> {
  const res = await fetch(`${API_BASE}/api/conversations`, { cache: "no-store" });
  const data = await handleResponse<{ conversations: ConversationRecord[] }>(res);
  return data.conversations;
}

export async function getConversation(id: string): Promise<ConversationRecord> {
  const res = await fetch(`${API_BASE}/api/conversations/${encodeURIComponent(id)}`, {
    cache: "no-store",
  });
  return handleResponse<ConversationRecord>(res);
}

export async function sendAgentMessage(params: {
  conversation_id?: string;
  message: string;
  language: string;
  action?: "start" | "message";
  assume_verified?: boolean;
  loan_id?: string;
  user_audio_url?: string;
}): Promise<AgentResponse> {
  const res = await fetch(`${API_BASE}/api/agent/message`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      conversation_id: params.conversation_id || null,
      message: params.message,
      language: params.language,
      action: params.action || "message",
      assume_verified: params.assume_verified || false,
      loan_id: params.loan_id || null,
      user_audio_url: params.user_audio_url || null,
    }),
  });
  return handleResponse<AgentResponse>(res);
}

export async function createEvaluation(params: {
  audio_id: string;
  reference_transcript?: string;
  hypothesis_transcript?: string;
  subjective_ratings?: SubjectiveRatings;
  overall_notes?: string;
}): Promise<EvaluationRecord> {
  const res = await fetch(`${API_BASE}/api/evaluations`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return handleResponse<EvaluationRecord>(res);
}

export async function listEvaluations(): Promise<EvaluationRecord[]> {
  const res = await fetch(`${API_BASE}/api/evaluations`, { cache: "no-store" });
  const data = await handleResponse<{ evaluations: EvaluationRecord[] }>(res);
  return data.evaluations;
}

export function getEvaluationsCsvUrl(): string {
  return `${API_BASE}/api/evaluations/export`;
}

export async function createAnnotation(params: {
  audio_id: string;
  start_time: number;
  end_time: number;
  category: string;
  severity: string;
  description: string;
  annotator_notes?: string;
}): Promise<AnnotationRecord> {
  const res = await fetch(`${API_BASE}/api/annotations`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return handleResponse<AnnotationRecord>(res);
}

export async function listAnnotations(audioId?: string): Promise<{
  annotations: AnnotationRecord[];
  categories: string[];
  severities: string[];
}> {
  const url = audioId
    ? `${API_BASE}/api/annotations?audio_id=${encodeURIComponent(audioId)}`
    : `${API_BASE}/api/annotations`;
  const res = await fetch(url, { cache: "no-store" });
  return handleResponse(res);
}

export async function deleteAnnotation(id: string): Promise<void> {
  const res = await fetch(`${API_BASE}/api/annotations/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  await handleResponse(res);
}

export async function createComparison(params: {
  audio_a_id: string;
  audio_b_id: string;
  ratings_a: { naturalness: number; intelligibility: number };
  ratings_b: { naturalness: number; intelligibility: number };
  winner: "A" | "B" | "tie";
  rationale: string;
}): Promise<ComparisonRecord> {
  const res = await fetch(`${API_BASE}/api/comparisons`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return handleResponse<ComparisonRecord>(res);
}

export async function listComparisons(): Promise<ComparisonRecord[]> {
  const res = await fetch(`${API_BASE}/api/comparisons`, { cache: "no-store" });
  const data = await handleResponse<{ comparisons: ComparisonRecord[] }>(res);
  return data.comparisons;
}
