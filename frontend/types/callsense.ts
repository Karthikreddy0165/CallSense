export interface SilenceSegment {
  start: number;
  end: number;
  duration: number;
}

export interface ClippingRegion {
  start: number;
  end: number;
  peak: number;
}

export interface WaveformBucket {
  t: number;
  min: number;
  max: number;
  rms: number;
}

export interface SpectrogramData {
  matrix: number[][];
  time_bins: number;
  freq_bins: number;
  max_freq_hz: number;
  min_db: number;
  max_db: number;
}

export interface DetectedIssue {
  type: string;
  severity: "info" | "warning" | "critical";
  message: string;
}

export interface ObjectiveMetrics {
  duration_sec: number;
  sample_rate: number;
  channels: number;
  file_size_bytes: number;
  rms_energy: number;
  rms_db: number;
  peak_amplitude: number;
  peak_db: number;
  crest_factor_db: number;
  zero_crossing_rate: number;
  clipped_samples: number;
  clipping_percentage: number;
  is_clipped: boolean;
  clipping_regions: ClippingRegion[];
  silence_segments: SilenceSegment[];
  total_silence_sec: number;
  silence_percentage: number;
  speech_percentage: number;
  silence_threshold_db: number;
  snr_db: number | null;
  snr_note: string;
  wer?: number | null;
  wer_percentage?: number | null;
  cer?: number | null;
  cer_percentage?: number | null;
  ref_words?: number;
  hyp_words?: number;
  word_substitutions?: number;
  word_deletions?: number;
  word_insertions?: number;
}

export interface SubjectiveRatings {
  naturalness?: number | null;
  intelligibility?: number | null;
  pronunciation?: number | null;
  overall_quality?: number | null;
}

export interface AudioAnalysisResponse {
  audio_id: string;
  original_filename: string;
  audio_url: string;
  created_at: string;
  metadata: {
    duration_sec: number;
    sample_rate: number;
    channels: number;
    file_size_bytes: number;
    total_samples: number;
  };
  objective_metrics: ObjectiveMetrics;
  detected_issues: DetectedIssue[];
  waveform: WaveformBucket[];
  spectrogram: SpectrogramData;
}

export interface AudioRecordingListItem {
  id: string;
  original_filename: string;
  audio_url: string;
  sample_rate: number;
  channels: number;
  duration_sec: number;
  file_size_bytes: number;
  created_at: string;
  analysis: {
    metadata: AudioAnalysisResponse["metadata"];
    objective_metrics: ObjectiveMetrics;
    detected_issues: DetectedIssue[];
    waveform: WaveformBucket[];
    spectrogram: SpectrogramData;
  };
}

export interface TranscriptionResponse {
  id: string;
  audio_id: string;
  transcript: string;
  detected_language: string | null;
  language_probability: number | null;
  model: string;
  mode: string;
  audio_url: string;
  created_at: string;
}

export interface AnnotationRecord {
  id: string;
  audio_id: string;
  audio_filename: string;
  start_time: number;
  end_time: number;
  category: string;
  severity: "low" | "medium" | "high" | "critical";
  description: string;
  annotator_notes?: string | null;
  created_at: string;
}

export interface EvaluationRecord {
  id: string;
  audio_id: string;
  audio_filename: string;
  audio_url: string;
  reference_transcript?: string | null;
  hypothesis_transcript?: string | null;
  objective_metrics: ObjectiveMetrics;
  subjective_ratings?: SubjectiveRatings | null;
  overall_notes?: string | null;
  created_at: string;
}

export interface ComparisonRecord {
  id: string;
  audio_a_id: string;
  audio_b_id: string;
  audio_a_filename: string;
  audio_b_filename: string;
  objective_a: ObjectiveMetrics;
  objective_b: ObjectiveMetrics;
  ratings_a: { naturalness: number; intelligibility: number };
  ratings_b: { naturalness: number; intelligibility: number };
  winner: "A" | "B" | "tie";
  rationale: string;
  created_at: string;
}

export interface LedgerLoanItem {
  id: string;
  account_id: string;
  name: string;
  loan_type: string;
  status: string;
  loan_amount: string;
  paid_amount: string;
  outstanding_balance: string;
  next_repayment_due: string;
  note?: string;
  source?: string;
}

export interface LedgerLoansResponse {
  source: string;
  total_count: number;
  open_count: number;
  loans: LedgerLoanItem[];
}

export interface AgentMessageItem {
  role: "user" | "assistant";
  content: string;
  state?: string;
  intent?: string;
  language?: string;
  response_source?: string;
  audioUrl?: string;
}

export interface AgentResponse {
  id: string;
  loan_id?: string | null;
  borrower_name?: string | null;
  language: string;
  state: string;
  borrower_verified: boolean;
  do_not_contact: boolean;
  escalated: boolean;
  messages: AgentMessageItem[];
  reply: string;
  detected_intent: string;
  response_source: string;
  service_notice?: string | null;
  borrower_profile: {
    id?: string;
    name: string;
    account_id: string;
    loan_type?: string;
    status?: string;
    loan_amount: string;
    paid_amount?: string;
    outstanding_balance: string;
    next_repayment_due: string;
    source?: string;
  };
  created_at?: string;
  updated_at?: string;
}

export interface ConversationRecord {
  id: string;
  loan_id?: string | null;
  borrower_name?: string | null;
  borrower_profile?: AgentResponse["borrower_profile"] | null;
  language: string;
  state: string;
  borrower_verified: boolean;
  do_not_contact: boolean;
  escalated: boolean;
  messages: AgentMessageItem[];
  created_at: string;
  updated_at: string;
}

export interface OverviewStats {
  total_recordings: number;
  total_evaluations: number;
  total_annotations: number;
  total_comparisons: number;
  avg_human_quality_rating: number | null;
  detected_audio_issues: number;
  error_category_distribution: { category: string; count: number }[];
  recent_evaluations: EvaluationRecord[];
  recent_recordings: {
    id: string;
    original_filename: string;
    duration_sec: number;
    sample_rate: number;
    channels: number;
    file_size_bytes: number;
    issues_count: number;
    created_at: string;
  }[];
  taxonomy: {
    categories: string[];
    severities: string[];
  };
}

export interface HealthStatus {
  status: string;
  service: string;
  external_services: {
    sarvam_asr: { configured: boolean; model: string };
    sarvam_tts: { configured: boolean; model: string };
    llm: { configured: boolean; active_provider: string | null };
  };
}
