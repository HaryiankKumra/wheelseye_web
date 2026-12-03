// Stub model client. Set USE_REAL_MODEL=true and implement the fetch when ready.
const USE_REAL_MODEL = false;

export interface ModelPayload {
  session_id: string | null;
  window_s: number;
  features: {
    hr: number;
    rmssd: number;
    sdnn: number;
    pnn50: number;
    scl: number;
    skin_temp: number;
    grip_mean: number;
    grip_asym: number;
  };
  raw?: {
    ir: number[];
    gsr: number[];
    fsr: number[][];
  };
}

export interface ModelResult {
  score: number;
  label: 'alert' | 'drowsy' | 'critical';
  confidence: number;
  latency_ms: number;
}

export async function callModel(payload: ModelPayload): Promise<ModelResult> {
  if (USE_REAL_MODEL) {
    // TODO: replace stub with real fetch()
    const url = import.meta.env.VITE_MODEL_URL ?? 'http://localhost:8000';
    const t0 = Date.now();
    const res = await fetch(`${url}/predict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    return { ...data, latency_ms: Date.now() - t0 };
  }

  // --- Stub implementation ---
  const latency = 400 + Math.random() * 500;
  await new Promise(r => setTimeout(r, latency));
  const score = Math.round(Math.random() * 100);
  const label: ModelResult['label'] =
    score < 30 ? 'alert' : score < 65 ? 'drowsy' : 'critical';
  return {
    score,
    label,
    confidence: 0.5 + Math.random() * 0.45,
    latency_ms: Math.round(latency),
  };
}
