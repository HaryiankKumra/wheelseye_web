import { useEffect } from 'react';
import { useStore } from '@/store/useStore';
import { buildPayload, hasAnyModality } from '@/lib/fusion';
import { fetchModelHealth, predict } from '@/lib/model';
import type { Assessment } from '@/types/assessment';

const TICK_MS = 1000;
/** While the server is down, probe it at this interval instead of every tick. */
const RETRY_MS = 5000;

/**
 * Once a second: gather face and sensor values, send them to the terminal model
 * server (which also writes the CSV while recording) and show its assessment.
 */
export function useFusionLoop(): void {
  useEffect(() => {
    // One id for the life of the page, so the resting baseline survives brief dropouts.
    const sessionId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    let busy = false;
    let nextTry = 0;
    let lastLabel: string | null = null;

    const apply = (a: Assessment | null) => {
      const store = useStore.getState();
      store.setAssessment(a);
      store.setFatigue(a ? { index: a.score, label: a.label, source: 'model' } : { index: 0, label: 'NO_DATA', source: 'none' });
      const label = a && a.label !== 'NO_DATA' ? a.label : null;
      if (label && lastLabel && label !== lastLabel) {
        store.addEvent({
          ts_us: Date.now() * 1000,
          type: 'state_change',
          label: `${lastLabel.replace('_', ' ')} → ${label.replace('_', ' ')}`,
        });
      }
      if (label) lastLabel = label;
    };

    const tick = async () => {
      if (busy) return;
      const state = useStore.getState();
      const now = Date.now();
      if (!state.modelServer.online && now < nextTry) return;
      const payload = buildPayload(state, sessionId, now);
      busy = true;
      try {
        if (!state.modelServer.online || !state.modelServer.info) {
          const { info, csvRows } = await fetchModelHealth();
          useStore.getState().setModelServer({ online: true, info, csvRows, lastError: null });
        }
        if (!hasAnyModality(payload) && !payload.recording) {
          apply(null);
          nextTry = now + RETRY_MS;
          // Cheap liveness check so the status chip stays honest while idle.
          if (now % RETRY_MS < TICK_MS) useStore.getState().setModelServer({ csvRows: (await fetchModelHealth()).csvRows });
          return;
        }
        const { assessment, latencyMs, saved, rows } = await predict(payload);
        const store = useStore.getState();
        store.setModelServer({ online: true, latencyMs, csvRows: rows, lastError: null });
        if (saved) store.countRecordedRow();
        apply(assessment.label === 'NO_DATA' ? null : assessment);
      } catch (err) {
        nextTry = Date.now() + RETRY_MS;
        useStore.getState().setModelServer({ online: false, info: null, lastError: (err as Error).message });
        apply(null);
      } finally {
        busy = false;
      }
    };

    const id = setInterval(tick, TICK_MS);
    tick();
    return () => clearInterval(id);
  }, []);
}
