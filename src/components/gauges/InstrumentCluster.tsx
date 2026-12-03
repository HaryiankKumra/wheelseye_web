import { useEffect, useState } from 'react';
import { useStore } from '@/store/useStore';

interface MiniGaugeProps {
  label: string;
  value: number;
  unit: string;
  min: number;
  max: number;
  color?: string;
  decimals?: number;
  warning?: boolean;
}

function MiniGauge({ label, value, unit, min, max, color = '#00d4ff', decimals = 0, warning }: MiniGaugeProps) {
  const pct = Math.min(1, Math.max(0, (value - min) / (max - min)));
  const angle = -90 + pct * 180;
  const activeColor = warning ? '#f59e0b' : color;

  return (
    <div className={`glass-card rounded-xl p-3 flex flex-col items-center gap-1 min-w-[100px] ${warning ? 'border-amber-500/40' : ''}`}>
      <span className="text-xs text-cockpit-muted font-display uppercase tracking-wider">{label}</span>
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
          {value.toFixed(decimals)}
        </span>
        <span className="text-xs text-cockpit-muted">{unit}</span>
      </div>
    </div>
  );
}

export function InstrumentCluster() {
  const meanHR = useStore((s) => s.hrv.meanHR);
  const rmssd = useStore((s) => s.hrv.rmssd);
  const skinTemp = useStore((s) => s.skinTemp);
  const gsrTonicRing = useStore((s) => s.gsrTonicRing);
  const fsrRings = useStore((s) => s.fsrRings);

  const [mvStats, setMvStats] = useState({ gsr: 0, grip: 0 });

  useEffect(() => {
    const id = setInterval(() => {
      const gsr = gsrTonicRing.length > 0 ? average(gsrTonicRing.val.last(10)) / 10 : 0;
      const grip =
        fsrRings.reduce(
          (sum, ring) => sum + (ring.length > 0 ? average(ring.val.last(20)) / 10 : 0),
          0
        ) / fsrRings.length;
      setMvStats({ gsr, grip });
    }, 150);
    return () => clearInterval(id);
  }, [gsrTonicRing, fsrRings]);

  return (
    <div className="flex flex-wrap gap-3 justify-center">
      <MiniGauge label="Heart Rate" value={meanHR || 0} unit="BPM" min={40} max={120} color="#ef4444" warning={meanHR > 0 && (meanHR < 50 || meanHR > 100)} />
      <MiniGauge label="Skin Temp" value={skinTemp} unit="°C" min={18} max={40} color="#f97316" decimals={1} warning={skinTemp > 37} />
      <MiniGauge label="GSR Signal" value={mvStats.gsr} unit="mV" min={0} max={3300} color="#10b981" decimals={1} />
      <MiniGauge label="HRV RMSSD" value={rmssd} unit="ms" min={0} max={80} color="#00d4ff" decimals={1} warning={rmssd > 0 && rmssd < 15} />
      <MiniGauge label="Grip Signal" value={mvStats.grip} unit="mV" min={0} max={3300} color="#a78bfa" decimals={1} />
    </div>
  );
}

function average(values: Float64Array): number {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}
