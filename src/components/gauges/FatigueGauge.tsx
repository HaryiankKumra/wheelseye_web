import { useStore } from '@/store/useStore';

const RADIUS = 108;
const CX = 160;
const CY = 142;
const START_ANGLE = -225; // degrees (bottom-left)
const SWEEP = 270;        // degrees (to bottom-right)

function polarToXY(cx: number, cy: number, r: number, deg: number) {
  const rad = (deg * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function describeArc(cx: number, cy: number, r: number, startDeg: number, endDeg: number) {
  const clampedEnd = Math.max(startDeg + 0.01, endDeg);
  const start = polarToXY(cx, cy, r, startDeg);
  const end = polarToXY(cx, cy, r, clampedEnd);
  const largeArc = clampedEnd - startDeg > 180 ? 1 : 0;
  return `M ${start.x} ${start.y} A ${r} ${r} 0 ${largeArc} 1 ${end.x} ${end.y}`;
}

const ZONES = [
  { from: 0, to: 25, color: '#10b981', label: 'ALERT' },
  { from: 25, to: 50, color: '#f59e0b', label: 'MILD FATIGUE' },
  { from: 50, to: 75, color: '#f97316', label: 'DROWSY' },
  { from: 75, to: 100, color: '#ef4444', label: 'CRITICAL' },
];

function indexToAngle(idx: number) {
  const clamped = Math.min(100, Math.max(0, idx));
  return START_ANGLE + (clamped / 100) * SWEEP;
}

const TICKS = Array.from({ length: 21 }, (_, i) => i * 5);

export function FatigueGauge() {
  const fatigue = useStore((s) => s.fatigue);
  const clampedIndex = Math.min(100, Math.max(0, fatigue.index));
  const needleAngle = indexToAngle(clampedIndex);

  const zoneColor =
    ZONES.find((z) => clampedIndex >= z.from && clampedIndex < z.to)?.color ?? '#ef4444';

  const glowClass = fatigue.label === 'CRITICAL' ? 'critical-glow' : '';

  return (
    <div className={`glass-card rounded-2xl p-5 flex flex-col items-center justify-between h-full ${glowClass}`}>
      <div className="w-full max-w-[320px] flex justify-center">
        <svg viewBox="0 0 320 250" className="w-full h-auto">
          {/* Background track */}
          <path
            d={describeArc(CX, CY, RADIUS, START_ANGLE, START_ANGLE + SWEEP)}
            fill="none"
            stroke="#1f2937"
            strokeWidth="16"
            strokeLinecap="round"
          />

          {/* Subtle zone segments */}
          {ZONES.map((z) => (
            <path
              key={z.label}
              d={describeArc(CX, CY, RADIUS, indexToAngle(z.from), indexToAngle(z.to))}
              fill="none"
              stroke={z.color}
              strokeWidth="5"
              opacity="0.35"
              strokeLinecap="butt"
            />
          ))}

          {/* Active progress arc */}
          <path
            d={describeArc(CX, CY, RADIUS, START_ANGLE, START_ANGLE + SWEEP)}
            pathLength={1}
            fill="none"
            stroke={zoneColor}
            strokeWidth="9"
            strokeLinecap="round"
            strokeDasharray={1}
            strokeDashoffset={1 - clampedIndex / 100}
            style={{
              transition: 'stroke-dashoffset 0.25s ease-out, stroke 0.25s ease',
              filter: `drop-shadow(0 0 5px ${zoneColor})`,
            }}
          />

          {/* Tick marks */}
          {TICKS.map((t) => {
            const ang = indexToAngle(t);
            const isMajor = t % 25 === 0;
            const outer = polarToXY(CX, CY, RADIUS + 15, ang);
            const inner = polarToXY(CX, CY, RADIUS + (isMajor ? 6 : 10), ang);
            return (
              <line
                key={t}
                x1={inner.x}
                y1={inner.y}
                x2={outer.x}
                y2={outer.y}
                stroke={isMajor ? '#9ca3af' : '#374151'}
                strokeWidth={isMajor ? 2 : 1}
              />
            );
          })}

          {/* Major tick labels */}
          {[0, 25, 50, 75, 100].map((t) => {
            const ang = indexToAngle(t);
            const pos = polarToXY(CX, CY, RADIUS + 28, ang);
            return (
              <text
                key={t}
                x={pos.x}
                y={pos.y}
                textAnchor="middle"
                dominantBaseline="middle"
                fill="#9ca3af"
                fontSize="10"
                fontFamily="Orbitron"
              >
                {t}
              </text>
            );
          })}

          {/* Needle rotated explicitly around exact SVG center (CX, CY) */}
          <g
            transform={`rotate(${needleAngle + 90} ${CX} ${CY})`}
            style={{ transition: 'transform 0.2s ease-out' }}
          >
            <line
              x1={CX}
              y1={CY + 10}
              x2={CX}
              y2={CY - RADIUS + 12}
              stroke={zoneColor}
              strokeWidth="3"
              strokeLinecap="round"
              style={{ filter: `drop-shadow(0 0 4px ${zoneColor})` }}
            />
          </g>

          {/* Center hub */}
          <circle cx={CX} cy={CY} r="9" fill="#111318" stroke={zoneColor} strokeWidth="2.5" />
          <circle cx={CX} cy={CY} r="3.5" fill={zoneColor} />

          {/* Digital score readout inside bottom opening of gauge */}
          <text
            x={CX}
            y={CY + 44}
            textAnchor="middle"
            dominantBaseline="middle"
            fill="white"
            fontSize="34"
            fontFamily="Orbitron"
            fontWeight="700"
          >
            {Math.round(clampedIndex)}
          </text>
          <text
            x={CX}
            y={CY + 68}
            textAnchor="middle"
            dominantBaseline="middle"
            fill="#9ca3af"
            fontSize="10"
            fontFamily="Orbitron"
            letterSpacing="1.5"
          >
            FATIGUE INDEX
          </text>
        </svg>
      </div>

      {/* Status badge */}
      <div className="flex flex-col items-center gap-1.5 mt-1">
        <div
          className="px-6 py-1.5 rounded-full text-sm font-display font-bold tracking-widest transition-colors"
          style={{
            color: zoneColor,
            border: `1px solid ${zoneColor}`,
            boxShadow: `0 0 12px ${zoneColor}33`,
            background: `${zoneColor}14`,
          }}
        >
          {fatigue.label.replace('_', ' ')}
        </div>
        <p className="text-[11px] text-cockpit-muted">Heuristic placeholder — not ML model</p>
      </div>
    </div>
  );
}
