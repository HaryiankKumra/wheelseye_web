import { Volume2, VolumeX } from 'lucide-react';
import { useStore } from '@/store/useStore';
import { ALERT_THRESHOLD } from '@/hooks/useAlertSounds';
import type { FatigueState } from '@/types/packets';
import type { Modality } from '@/types/assessment';

export const STATE_COLORS: Record<FatigueState['label'], string> = {
  ALERT: '#10b981',
  MILD_FATIGUE: '#f59e0b',
  DROWSY: '#f97316',
  CRITICAL: '#ef4444',
  DISTRACTED: '#a78bfa',
  NO_DATA: '#6b7280',
};

const SOURCES: Array<[Modality, string]> = [
  ['eye', 'EYES'],
  ['head', 'HEAD'],
  ['physio', 'WEARABLE'],
  ['grip', 'WHEEL'],
];

/** 0..100 model score shown as a whole number out of 10. */
export const outOfTen = (score: number) => Math.min(10, Math.max(0, Math.round(score / 10)));

function Meter({ label, value, color }: { label: string; value: number | null; color: string }) {
  const over = value !== null && value >= ALERT_THRESHOLD;
  return (
    <div>
      <div className="flex justify-between items-baseline">
        <span className="text-[11px] font-display text-cockpit-muted uppercase tracking-wider">{label}</span>
        <span className={`font-display text-2xl font-bold tabular-nums ${over ? 'text-red-400' : 'text-white'}`}>
          {value === null ? '--' : outOfTen(value)}
          <span className="text-xs text-cockpit-muted font-normal"> /10</span>
        </span>
      </div>
      <div className="relative h-2.5 rounded-full bg-cockpit-bg border border-cockpit-border overflow-hidden" role="meter" aria-label={label} aria-valuenow={value === null ? 0 : outOfTen(value)} aria-valuemin={0} aria-valuemax={10}>
        <div className="h-full rounded-full transition-all duration-300" style={{ width: `${value ?? 0}%`, background: color }} />
        <div className="absolute top-0 bottom-0 w-0.5 bg-white/60" style={{ left: `${ALERT_THRESHOLD}%` }} title="Beep threshold" />
      </div>
    </div>
  );
}

/** Headline verdict from the neural network: state, drowsiness, distraction and why. */
export function DriverStateCard() {
  const assessment = useStore((s) => s.assessment);
  const serverOnline = useStore((s) => s.modelServer.online);
  const muted = useStore((s) => s.alertsMuted);
  const setMuted = useStore((s) => s.setAlertsMuted);
  const label = assessment?.label ?? 'NO_DATA';
  const color = STATE_COLORS[label];
  const scoreColor = !assessment ? STATE_COLORS.NO_DATA
    : assessment.score >= 85 ? STATE_COLORS.CRITICAL
    : assessment.score >= ALERT_THRESHOLD ? STATE_COLORS.DROWSY
    : assessment.score >= 35 ? STATE_COLORS.MILD_FATIGUE
    : STATE_COLORS.ALERT;

  return (
    <div className={`glass-card rounded-xl p-5 flex flex-col gap-4 h-full ${label === 'CRITICAL' ? 'critical-glow' : ''}`}>
      <div className="flex items-center">
        <span className="text-xs font-display text-cockpit-muted uppercase tracking-wider">Driver State</span>
        <button
          onClick={() => setMuted(!muted)}
          title={muted ? 'Beeps are off' : `Beeps when a score reaches ${ALERT_THRESHOLD / 10}/10`}
          aria-pressed={!muted}
          className={`ml-auto flex items-center gap-1.5 px-2 py-1 rounded border text-[11px] font-semibold ${muted ? 'text-cockpit-muted border-cockpit-border' : 'text-cockpit-cyan border-cockpit-cyan/30 bg-cockpit-cyan/5'}`}
        >
          {muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
          {muted ? 'Muted' : 'Beep on'}
        </button>
      </div>
      <div className="rounded-xl py-5 text-center border" style={{ borderColor: `${color}66`, background: `${color}14` }}>
        <p className="font-display text-3xl font-black tracking-widest" style={{ color }}>
          {label.replace('_', ' ')}
        </p>
        {assessment?.alarm && <p className="text-xs font-semibold text-red-400 mt-1">EYES CLOSED ALARM</p>}
      </div>

      <Meter label="Drowsiness" value={assessment ? assessment.score : null} color={scoreColor} />
      <Meter label="Distraction" value={assessment ? assessment.distraction : null} color={STATE_COLORS.DISTRACTED} />

      <div className="flex flex-wrap gap-1.5 text-[10px] font-mono">
        {SOURCES.map(([id, text]) => {
          const used = assessment?.modalities.includes(id) ?? false;
          return (
            <span
              key={id}
              title={used ? 'Feeding the model' : 'No signal, or its resting baseline is still being collected'}
              className={`px-1.5 py-0.5 rounded border ${used ? 'text-cockpit-cyan border-cockpit-cyan/30 bg-cockpit-cyan/5' : 'text-cockpit-muted border-cockpit-border opacity-60'}`}
            >
              {text}
            </span>
          );
        })}
      </div>

      <div className="text-xs">
        <p className="text-cockpit-muted mb-1">Why</p>
        {assessment && assessment.reasons.length > 0 ? (
          <ul className="space-y-0.5" style={{ color }}>
            {assessment.reasons.map((r) => <li key={r}>{r}</li>)}
          </ul>
        ) : (
          <p className="text-cockpit-muted">{assessment ? 'Nothing unusual' : 'Calibrate the camera or connect sensors'}</p>
        )}
      </div>

      <p className="text-[11px] text-cockpit-muted mt-auto">
        {serverOnline ? 'Neural network · trained on synthetic data · not validated' : 'Model server offline: run python3 model_server/server.py'}
      </p>
    </div>
  );
}
