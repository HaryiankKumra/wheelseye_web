import type { FatigueState } from '@/types/packets';

/** Names and order must match FEATURES in model_server/drowsiness.py. */
export const MODEL_FEATURES = [
  'perclos',
  'blink_rate',
  'mean_closure_ms',
  'max_closure_ms',
  'long_closures',
  'closed_now_ms',
  'head_yaw_abs',
  'head_pitch',
  'gaze_x_abs',
  'gaze_y',
  'away_frac',
  'away_now_s',
  'head_nods',
  'yawns',
  'hr_delta_pct',
  'rmssd_delta_pct',
  'gsr_delta_pct',
  'grip_delta_pct',
  'hands_off_frac',
  'steer_rate_std',
] as const;
export type ModelFeature = (typeof MODEL_FEATURES)[number];

export type Modality = 'eye' | 'head' | 'physio' | 'grip';
export type GroundTruth = 'alert' | 'drowsy' | 'distracted' | null;
export type RawValue = number | string | boolean | null;

/** One window posted to POST /predict. A null group means that source is unavailable. */
export interface FusionPayload {
  session_id: string;
  ts: number;
  demo: boolean;
  label: GroundTruth;
  /** Set while recording: the server appends this window to the CSV. */
  recording: { id: string; name: string } | null;
  /** Every current sensor and face value, written to the CSV as-is. */
  raw: Record<string, RawValue>;
  eye: {
    perclos: number;
    blink_rate: number;
    mean_closure_ms: number;
    max_closure_ms: number;
    long_closures: number;
    closed_now_ms: number;
  } | null;
  head: {
    head_yaw_abs: number;
    head_pitch: number;
    gaze_x_abs: number;
    gaze_y: number;
    away_frac: number;
    away_now_s: number;
    head_nods: number;
    yawns: number;
  } | null;
  physio: {
    hr: number;
    rmssd: number;
    gsr_tonic_mv: number | null;
  } | null;
  grip: {
    grip_mean_mv: number | null;
    hands_off_frac: number | null;
    steer_rate_std: number | null;
  } | null;
}

export interface Assessment {
  /** Drowsiness 0..100. */
  score: number;
  /** Distraction 0..100. */
  distraction: number;
  label: FatigueState['label'];
  modalities: Modality[];
  reasons: string[];
  alarm: boolean;
  /** Model inputs; null = not available. */
  features: Partial<Record<ModelFeature, number | null>>;
  /** 0..1 progress of the resting baseline for each signal. */
  baseline: Record<string, number>;
  ts: number;
}

export interface ModelInfo {
  type: string;
  trained_on: string;
  created: string;
  n_train: number;
  hidden: number;
  holdout_metrics: Record<string, { n: number; accuracy: number; auc: number | null }>;
  note: string;
}

export interface ModelServerStatus {
  online: boolean;
  info: ModelInfo | null;
  lastError: string | null;
  latencyMs: number;
  csvRows: number;
}
