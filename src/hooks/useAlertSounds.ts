import { useEffect } from 'react';
import { useStore } from '@/store/useStore';
import { beep } from '@/lib/sound';

/** Scores (0..100) at or above this beep. Matches ALERT_THRESHOLD in model_server/drowsiness.py. */
export const ALERT_THRESHOLD = 65;
const REPEAT_MS = 2500;

/**
 * Beeps while drowsiness or distraction is at or above the threshold:
 * drowsy = three low urgent tones, distracted = two high tones. Repeats every
 * 2.5 s until the score drops back below the threshold.
 */
export function useAlertSounds(): void {
  useEffect(() => {
    let lastBeep = 0;
    const id = setInterval(() => {
      const { assessment, alertsMuted } = useStore.getState();
      if (!assessment || alertsMuted) return;
      const now = Date.now();
      if (now - assessment.ts > 3000 || now - lastBeep < REPEAT_MS) return;
      if (assessment.score >= ALERT_THRESHOLD) {
        beep(3, 440, 0.18, 0.24, 0.3);
        lastBeep = now;
      } else if (assessment.distraction >= ALERT_THRESHOLD) {
        beep(2, 1250, 0.12, 0.18, 0.25);
        lastBeep = now;
      }
    }, 250);
    return () => clearInterval(id);
  }, []);
}
