import { useEffect, useState } from 'react';
import { useStore } from '@/store/useStore';

interface MiniGaugeProps {
  label: string;
  /** null = no trustworthy reading right now. */
  value: number | null;
  note?: string;
  unit: string;
  min: number;
  max: number;
  color?: string;
  decimals?: number;
  warning?: boolean;
}

function MiniGauge({ label, value, note, unit, min, max, color = '#00d4ff', decimals = 0, warning }: MiniGaugeProps) {
  const pct = value === null ? 0 : Math.min(1, Math.max(0, (value - min) / (max - min)));
  const angle = -90 + pct * 180;
  const activeColor = warning ? '#f59e0b' : color;

  return (
    <div className={`glass-card rounded-xl p-2 flex flex-col items-center gap-0.5 min-w-0 ${warning ? 'border-amber-500/40' : ''}`}>
      <span className="text-[10px] text-cockpit-muted font-display uppercase tracking-wider text-center">{label}</span>
      <div className="relative w-16 h-10 flex items-end justify-center">
        <svg width="64" height="40" viewBox="0 0 64 40">
          <path d="M 8 36 A 24 24 0 0 1 56 36" fill="none" stroke="#1f2937" strokeWidth="4" strokeLinecap="round" />
          <path
            d="M 8 36 A 24 24 0 0 1 56 36"
            fill="none"
            stroke={activeColor}
            strokeWidth="4"
            strokeLinecap="round"
            strokeDasharray="75.4"
            strokeDashoffset={75.4 - pct * 75.4}
            style={{ transition: 'stroke-dashoffset 0.2s ease-out, stroke 0.2s ease' }}
          />
          <g transform={`rotate(${angle} 32 36)`} style={{ transition: 'transform 0.2s ease-out' }}>
            <line
              x1="32"
              y1="36"
              x2="32"
              y2="14"
              stroke={activeColor}
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </g>
          <circle cx="32" cy="36" r="2.5" fill={activeColor} />
        </svg>
      </div>
      <div className="flex items-baseline gap-1">
        <span
          className="font-display text-xl font-bold tabular-nums"
          style={{ color: activeColor }}
        >
          {value === null ? '--' : value.toFixed(decimals)}
        </span>
        <span className="text-xs text-cockpit-muted">{unit}</span>
      </div>
      {note && <span className="text-[10px] text-amber-400 text-center leading-tight">{note}</span>}
    </div>
  );
}

const STALE_MS = 3000;

export function InstrumentCluster() {
  const hrv = useStore((s) => s.hrv);
  const skinTemp = useStore((s) => s.skinTemp);
  const live = useStore((s) => s.connectionMode !== 'disconnected');
  const gsrTonicRing = useStore((s) => s.gsrTonicRing);
  const fsrRings = useStore((s) => s.fsrRings);

  const [view, setView] = useState({ gsr: null as number | null, grip: null as number | null, pulseFresh: false });

  useEffect(() => {
    const id = setInterval(() => {
      const st = useStore.getState();
      const gsr = gsrTonicRing.length > 0 ? average(gsrTonicRing.val.last(10)) / 10 : null;
      const grip =
        fsrRings[0].length > 0
          ? fsrRings.reduce((sum, ring) => sum + average(ring.val.last(20)) / 10, 0) / fsrRings.length
          : null;
      setView({ gsr, grip, pulseFresh: st.hrv.meanHR > 0 && Date.now() - st.hrv.ts < STALE_MS });
    }, 150);
    return () => clearInterval(id);
  }, [gsrTonicRing, fsrRings]);

  const pulseOk = live && view.pulseFresh;
  const hr = pulseOk ? hrv.meanHR : null;
  const rmssd = pulseOk ? hrv.rmssd : null;
  const temp = live && skinTemp > 0 ? skinTemp : null;
  // Under ~1 mV the electrodes are effectively open (no skin contact).
  const gsr = live && view.gsr !== null && view.gsr >= 1 ? view.gsr : null;

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
      <MiniGauge label="Heart Rate" value={hr} unit="BPM" min={40} max={140} color="#ef4444" warning={hr !== null && (hr < 50 || hr > 110)}
        note={live && !pulseOk ? 'no clear pulse: check finger contact' : undefined} />
      <MiniGauge label="Skin Temp" value={temp} unit="°C" min={20} max={40} color="#f97316" decimals={1} warning={temp !== null && (temp < 30 || temp > 37.5)}
        note={temp !== null && temp < 30 ? 'too low for skin: sensor not touching?' : undefined} />
      <MiniGauge label="GSR Signal" value={gsr} unit="mV" min={0} max={3300} color="#10b981" decimals={1}
        note={live && gsr === null ? 'no signal: check electrodes' : undefined} />
      <MiniGauge label="HRV RMSSD" value={rmssd} unit="ms" min={0} max={150} color="#00d4ff" decimals={0} warning={rmssd !== null && rmssd < 15} />
      <MiniGauge label="Grip Signal" value={live ? view.grip : null} unit="mV" min={0} max={3300} color="#a78bfa" decimals={0} />
    </div>
  );
}

function average(values: Float64Array): number {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}
