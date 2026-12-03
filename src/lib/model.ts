// Client for the terminal model server (model_server/server.py).
import type { Assessment, FusionPayload, ModelInfo } from '@/types/assessment';

export const MODEL_URL: string = (import.meta.env.VITE_MODEL_URL as string | undefined) ?? 'http://localhost:8000';

async function fetchJson(path: string, init: RequestInit, timeoutMs: number): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${MODEL_URL}${path}`, { ...init, signal: controller.signal });
    if (!res.ok) throw new Error(`model server HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export const CSV_URL = `${MODEL_URL}/data.csv`;

export async function fetchModelHealth(): Promise<{ info: ModelInfo | null; csvRows: number }> {
  const data = await fetchJson('/health', {}, 1500);
  return { info: (data?.model as ModelInfo | null) ?? null, csvRows: data?.csv?.rows ?? 0 };
}

export async function predict(
  payload: FusionPayload
): Promise<{ assessment: Assessment; latencyMs: number; saved: boolean; rows: number }> {
  const t0 = performance.now();
  const data = await fetchJson(
    '/predict',
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) },
    1500
  );
  if (typeof data?.score !== 'number' || typeof data?.distraction !== 'number') {
    throw new Error('model server is an old version: restart python3 model_server/server.py');
  }
  return {
    latencyMs: Math.round(performance.now() - t0),
    saved: Boolean(data.saved),
    rows: data.rows ?? 0,
    assessment: {
      score: data.score,
      distraction: data.distraction,
      label: data.label,
      modalities: data.modalities ?? [],
      reasons: data.reasons ?? [],
      alarm: Boolean(data.alarm),
      features: data.features ?? {},
      baseline: data.baseline ?? {},
      ts: Date.now(),
    },
  };
}
