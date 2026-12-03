import { useStore, type WheelTrackingMode } from '@/store/useStore';
import { normalizeChannelGrip, windowedMean } from '@/lib/grip';
import { Activity, AlertTriangle, Gamepad2, RotateCcw, RotateCw, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

const IMU_CALIBRATION_MS = 5_000;
const IMU_AXES = [
  { index: 0, name: 'X' },
  { index: 1, name: 'Y' },
  { index: 2, name: 'Z' },
] as const;

const CX = 110;
const CY = 110;
const BEZEL_R = 98;
const GRIP_WINDOW_SAMPLES = 50; // 250 ms sliding window at 200 Hz
const HANDS_OFF_PCT = 8;
const HANDS_ON_PCT = 12;
const HANDS_OFF_S = 3;

function polarToXY(cx: number, cy: number, r: number, degFromTop: number) {
  const rad = ((degFromTop - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function describeSweepArc(cx: number, cy: number, r: number, angleDeg: number) {
  const clamped = Math.max(-175, Math.min(175, angleDeg));
  if (Math.abs(clamped) < 0.5) return '';
  const start = polarToXY(cx, cy, r, 0);
  const end = polarToXY(cx, cy, r, clamped);
  const sweepFlag = clamped > 0 ? 1 : 0;
  return `M ${start.x} ${start.y} A ${r} ${r} 0 0 ${sweepFlag} ${end.x} ${end.y}`;
}

function HotSpot({
  x,
  y,
  r,
  gripPercent,
  label,
}: {
  x: number;
  y: number;
  r: number;
  gripPercent: number;
  label: string;
}) {
  const norm = Math.min(1, Math.max(0, gripPercent / 100));
  const color =
    norm < 0.06
      ? '#374151'
      : norm < 0.5
        ? `rgb(${Math.round(lerp(0, 245, norm * 2))},${Math.round(lerp(212, 158, norm * 2))},${Math.round(lerp(255, 11, norm * 2))})`
        : `rgb(239,${Math.round(lerp(158, 68, (norm - 0.5) * 2))},${Math.round(lerp(11, 68, (norm - 0.5) * 2))})`;

  return (
    <g>
      <circle cx={x} cy={y} r={r + 7} fill={color} opacity={0.2 * norm + 0.04} />
      <circle
        cx={x}
        cy={y}
        r={r + norm * 3.5}
        fill={color}
        stroke="#0a0c0f"
        strokeWidth="1.5"
        style={{ filter: norm > 0.06 ? `drop-shadow(0 0 ${8 * norm}px ${color})` : undefined }}
      />
      <text
        x={x}
        y={y + 3}
        textAnchor="middle"
        fill="white"
        fontSize="8"
        fontFamily="Orbitron"
        fontWeight="700"
      >
        {label}
      </text>
    </g>
  );
}

const BEZEL_TICKS = [-135, -90, -45, 0, 45, 90, 135];

interface ChannelGripView {
  rawMv: number;
  deltaMv: number;
  percent: number;
}

const INITIAL_GRIP: ChannelGripView[] = [
  { rawMv: 0, deltaMv: 0, percent: 0 },
  { rawMv: 0, deltaMv: 0, percent: 0 },
  { rawMv: 0, deltaMv: 0, percent: 0 },
  { rawMv: 0, deltaMv: 0, percent: 0 },
];

export function SteeringWheel() {
  const fsrRawRings = useStore((s) => s.fsrRawRings);
  const fsrBaseline = useStore((s) => s.fsrBaseline);
  const fsrSpan = useStore((s) => s.fsrSpan);
  const imuPreviewRings = useStore((s) => s.imuPreviewRings);
  const imuStatus = useStore((s) => s.imuCalibration.status);
  const imuStartedAt = useStore((s) => s.imuCalibration.startedAt);
  const imuSampleCount = useStore((s) => s.imuCalibration.sampleCount);
  const steeringAxis = useStore((s) => s.imuCalibration.steeringAxis);
  const imuError = useStore((s) => s.imuCalibration.error);
  const wheelTrackingMode = useStore((s) => s.wheelTrackingMode);
  const imuAgeMss = useStore((s) => s.linkHealth.imu.ageMss);
  const lastImuPacketAt = useStore((s) => s.lastImuPacketAt);
  const lastFsrPacketAt = useStore((s) => s.lastFsrPacketAt);

  const startImuCalibration = useStore((s) => s.startImuCalibration);
  const finishImuCalibration = useStore((s) => s.finishImuCalibration);
  const centerSteeringWheel = useStore((s) => s.centerSteeringWheel);
  const setSteeringSign = useStore((s) => s.setSteeringSign);
  const setSteeringAxis = useStore((s) => s.setSteeringAxis);
  const setWheelTrackingMode = useStore((s) => s.setWheelTrackingMode);
  const calibrateFsrBaseline = useStore((s) => s.calibrateFsrBaseline);
  const resetFsrBaseline = useStore((s) => s.resetFsrBaseline);

  const [gripChannels, setGripChannels] = useState<ChannelGripView[]>(INITIAL_GRIP);
  const [handsOff, setHandsOff] = useState(false);
  const [calibrationRemaining, setCalibrationRemaining] = useState(IMU_CALIBRATION_MS);
  const [telemetryView, setTelemetryView] = useState({
    axes: [0, 0, 0, 0, 0, 0],
    angle: 0,
    rate: 0,
  });

  const wheelLayerRef = useRef<HTMLDivElement>(null);
  const sweepPathRef = useRef<SVGPathElement>(null);
  const angleTextRef = useRef<HTMLSpanElement>(null);
  const displayAngleRef = useRef(0);
  const handsOffTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const now = Date.now();
  const imuOnline =
    (imuAgeMss ?? Infinity) < 2000 ||
    (lastImuPacketAt > 0 && now - lastImuPacketAt < 2000);
  const fsrOnline = lastFsrPacketAt > 0 && now - lastFsrPacketAt < 2000;
  const gripReady = fsrRawRings.every((ring) => ring.length >= 20);
  const isCalibrated = imuStatus === 'calibrated';
  const wheelActive = wheelTrackingMode === 'fusion' ? imuOnline : isCalibrated;

  // Direct DOM 60fps animation loop — ZERO React re-renders per frame
  useEffect(() => {
    let rafId = 0;
    const step = () => {
      const st = useStore.getState();
      const cal = st.imuCalibration;
      const target =
        st.wheelTrackingMode === 'fusion'
          ? st.gameSteeringAngle
          : cal.status === 'calibrated'
            ? cal.steeringAngle
            : 0;

      const current = displayAngleRef.current;
      const diff = target - current;
      const next = Math.abs(diff) > 0.04 ? current + diff * 0.3 : target;

      if (next !== current || st.wheelTrackingMode === 'fusion' || cal.status === 'calibrated') {
        displayAngleRef.current = next;
        if (wheelLayerRef.current) {
          wheelLayerRef.current.style.transform = `rotate(${next.toFixed(2)}deg)`;
        }
        if (sweepPathRef.current) {
          const active = st.wheelTrackingMode === 'fusion' || cal.status === 'calibrated';
          const d = active ? describeSweepArc(CX, CY, BEZEL_R, next) : '';
          sweepPathRef.current.setAttribute('d', d);
          sweepPathRef.current.setAttribute('stroke', next >= 0 ? '#00d4ff' : '#f59e0b');
        }
        if (angleTextRef.current) {
          const active = st.wheelTrackingMode === 'fusion' || cal.status === 'calibrated';
          angleTextRef.current.textContent = active
            ? `${next >= 0 ? '+' : ''}${next.toFixed(0)}°`
            : '0°';
        }
      }
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, []);

  // Poll windowed FSR grip + IMU telemetry text at 10 Hz
  useEffect(() => {
    const id = setInterval(() => {
      const st = useStore.getState();
      const channels = st.fsrRawRings.map((ring, idx) => {
        const rawMean = windowedMean(ring.val.last(GRIP_WINDOW_SAMPLES), GRIP_WINDOW_SAMPLES);
        const norm = normalizeChannelGrip(rawMean, st.fsrBaseline[idx], st.fsrSpan[idx]);
        return {
          rawMv: rawMean / 10,
          deltaMv: norm.deltaMv,
          percent: norm.percent,
        };
      });
      setGripChannels(channels);

      const ax = st.imuPreviewRings.map((ring) => (ring.length > 0 ? ring.val.last(1)[0] : 0));
      const activeAngle =
        st.wheelTrackingMode === 'fusion' ? st.gameSteeringAngle : st.imuCalibration.steeringAngle;
      const activeRate =
        st.wheelTrackingMode === 'fusion'
          ? st.gameSteeringRateDps
          : st.imuCalibration.status === 'calibrated'
            ? st.imuCalibration.steeringRateDps
            : 0;
      setTelemetryView({ axes: ax, angle: activeAngle, rate: activeRate });

      // Hands-off detection based on normalized grip % (only when FSR stream is active)
      if (st.lastFsrPacketAt > 0 && Date.now() - st.lastFsrPacketAt < 2000) {
        const allOff = channels.every((c) => c.percent < HANDS_OFF_PCT);
        const handsOn = channels.some((c) => c.percent > HANDS_ON_PCT);
        if (allOff) {
          if (!handsOffTimer.current) {
            handsOffTimer.current = setTimeout(() => setHandsOff(true), HANDS_OFF_S * 1000);
          }
        } else {
          if (handsOffTimer.current) {
            clearTimeout(handsOffTimer.current);
            handsOffTimer.current = null;
          }
          if (handsOn) setHandsOff(false);
        }
      } else {
        if (handsOffTimer.current) {
          clearTimeout(handsOffTimer.current);
          handsOffTimer.current = null;
        }
        setHandsOff(false);
      }
    }, 100);

    return () => {
      clearInterval(id);
      if (handsOffTimer.current) clearTimeout(handsOffTimer.current);
    };
  }, []);

  // 5-second IMU calibration timer
  useEffect(() => {
    if (imuStatus !== 'calibrating' || imuStartedAt === null) return;
    const updateCalibration = () => {
      const elapsed = Date.now() - imuStartedAt;
      const count = useStore.getState().imuCalibration.sampleCount;
      setCalibrationRemaining(Math.max(0, IMU_CALIBRATION_MS - elapsed));
      if (elapsed >= IMU_CALIBRATION_MS && (count >= 500 || elapsed >= 7500)) {
        if (!finishImuCalibration()) {
          toast.error(useStore.getState().imuCalibration.error ?? 'IMU calibration failed');
        } else {
          toast.success('IMU bias calibrated');
        }
      }
    };
    updateCalibration();
    const id = setInterval(updateCalibration, 200);
    return () => clearInterval(id);
  }, [imuStatus, imuStartedAt, finishImuCalibration]);

  const startCalibration = () => {
    if (imuOnline) startImuCalibration();
  };

  const zeroGrip = () => {
    if (calibrateFsrBaseline()) {
      toast.success('Resting tape baseline zeroed per sensor. Squeeze each pad to auto-scale.');
    } else {
      toast.error('Wait for FSR data from all four grip sensors, then try again.');
    }
  };

  const resetZero = () => {
    resetFsrBaseline();
    toast.info('FSR baseline reset to raw (0 mV offset).');
  };

  const autoDetectAxis = () => {
    const gx = Math.abs(telemetryView.axes[3]);
    const gy = Math.abs(telemetryView.axes[4]);
    const gz = Math.abs(telemetryView.axes[5]);
    const best: 0 | 1 | 2 = gx >= gy && gx >= gz ? 0 : gy >= gz ? 1 : 2;
    setSteeringAxis(best);
    toast.success(`Selected Gyro ${IMU_AXES[best].name} as steering axis`);
  };

  const calibrationProgress =
    imuStatus === 'calibrating'
      ? Math.min(100, ((IMU_CALIBRATION_MS - calibrationRemaining) / IMU_CALIBRATION_MS) * 100)
      : isCalibrated
        ? 100
        : 0;
  const remainingSeconds = Math.ceil(calibrationRemaining / 1000);

  // Left/right asymmetry based on normalized % so tape preload never skews L/R balance
  const left = gripChannels[0].percent + gripChannels[1].percent;
  const right = gripChannels[2].percent + gripChannels[3].percent;
  const total = left + right;
  const asymmetry = total > 0 ? ((left - right) / total) * 100 : 0;

  const turnDirection = !wheelActive
    ? wheelTrackingMode === 'calibrated'
      ? 'CALIBRATE IMU'
      : 'WAITING IMU'
    : Math.abs(telemetryView.rate) < 1.2 && Math.abs(telemetryView.angle) < 2
      ? 'CENTERED'
      : telemetryView.angle > 1 || telemetryView.rate > 1.2
        ? 'CLOCKWISE'
        : 'COUNTER-CW';
  const directionColor =
    turnDirection === 'CLOCKWISE'
      ? '#00d4ff'
      : turnDirection === 'COUNTER-CW'
        ? '#f59e0b'
        : '#9ca3af';

  const gripLabels = ['L1', 'L2', 'R1', 'R2'];
  const isZeroed = fsrBaseline.some((v) => v > 0);

  return (
    <div className="glass-card rounded-xl p-4 flex flex-col items-center gap-3">
      {/* Header + Hands-Off / Turn badge */}
      <div className="w-full flex flex-wrap items-center justify-between gap-2">
        <span className="font-display text-xs text-cockpit-muted uppercase tracking-wider">
          Steering Wheel
        </span>
        <div className="flex items-center gap-1.5">
          {handsOff && (
            <div
              title="All 4 grip pads stayed below 8% for 3 seconds"
              className="flex items-center gap-1 text-[11px] text-red-400 font-bold px-2 py-0.5 rounded bg-red-500/10 border border-red-500/30"
            >
              <AlertTriangle size={12} />
              NO GRIP (&gt;3s)
            </div>
          )}
          <span
            className="text-[11px] font-mono px-2 py-0.5 rounded border border-cockpit-border bg-cockpit-bg/60"
            style={{ color: directionColor }}
          >
            {turnDirection}
          </span>
        </div>
      </div>

      {/* Mode switcher: Game Fusion (instant) vs Calibrated Gyro */}
      <div className="w-full grid grid-cols-2 gap-1 p-1 rounded-lg bg-cockpit-bg/80 border border-cockpit-border text-[11px]">
        {(
          [
            { id: 'fusion', label: 'Game Mode (Tilt+Gyro)' },
            { id: 'calibrated', label: 'Calibrated Gyro (±540°)' },
          ] as Array<{ id: WheelTrackingMode; label: string }>
        ).map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => setWheelTrackingMode(m.id)}
            className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md font-medium transition-colors ${
              wheelTrackingMode === m.id
                ? 'bg-cockpit-cyan/15 text-cockpit-cyan border border-cockpit-cyan/40'
                : 'text-cockpit-muted hover:text-white'
            }`}
          >
            {m.id === 'fusion' && <Gamepad2 size={12} />}
            {m.label}
          </button>
        ))}
      </div>

      {/* Wheel assembly */}
      <div className="relative w-[220px] h-[220px] flex items-center justify-center select-none">
        <svg
          width="220"
          height="220"
          viewBox="0 0 220 220"
          className="absolute inset-0 pointer-events-none"
        >
          <circle
            cx={CX}
            cy={CY}
            r={BEZEL_R}
            fill="none"
            stroke="#1f2937"
            strokeWidth="2"
            strokeDasharray="3 5"
          />
          <polygon points={`${CX},4 ${CX - 4},11 ${CX + 4},11`} fill="#00d4ff" opacity="0.85" />
          {BEZEL_TICKS.map((deg) => {
            const p1 = polarToXY(CX, CY, BEZEL_R - 4, deg);
            const p2 = polarToXY(CX, CY, BEZEL_R + 3, deg);
            return (
              <line
                key={deg}
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke={deg === 0 ? '#00d4ff' : '#4b5563'}
                strokeWidth={deg % 90 === 0 ? 2 : 1}
              />
            );
          })}
          <path
            ref={sweepPathRef}
            d=""
            fill="none"
            stroke="#00d4ff"
            strokeWidth="3.5"
            strokeLinecap="round"
          />
        </svg>

        <div
          ref={wheelLayerRef}
          className="w-[220px] h-[220px]"
          style={{ transformOrigin: '50% 50%', willChange: 'transform' }}
        >
          <svg width="220" height="220" viewBox="0 0 220 220">
            <defs>
              <linearGradient id="wheel-rim-grad" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#273142" />
                <stop offset="50%" stopColor="#141922" />
                <stop offset="100%" stopColor="#1f2937" />
              </linearGradient>
              <linearGradient id="spoke-grad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#334155" />
                <stop offset="100%" stopColor="#1e293b" />
              </linearGradient>
            </defs>

            <circle cx={CX} cy={CY} r="74" fill="none" stroke="#050709" strokeWidth="22" opacity="0.7" />
            <circle cx={CX} cy={CY} r="74" fill="none" stroke="url(#wheel-rim-grad)" strokeWidth="18" />
            <circle cx={CX} cy={CY} r="83" fill="none" stroke="#334155" strokeWidth="1" opacity="0.7" />
            <circle cx={CX} cy={CY} r="65" fill="none" stroke="#00d4ff" strokeWidth="0.8" strokeOpacity="0.25" />

            {/* 12-o'clock top-center racing stripe */}
            <rect
              x={CX - 4}
              y={CY - 83}
              width="8"
              height="18"
              rx="2"
              fill={wheelActive ? '#00d4ff' : '#f59e0b'}
              style={{ filter: `drop-shadow(0 0 6px ${wheelActive ? '#00d4ff' : '#f59e0b'})` }}
            />

            {/* 3 spokes */}
            <path
              d={`M ${CX - 66} ${CY - 7} L ${CX - 20} ${CY - 10} L ${CX - 20} ${CY + 10} L ${CX - 66} ${CY + 7} Z`}
              fill="url(#spoke-grad)"
              stroke="#475569"
              strokeWidth="0.8"
            />
            <path
              d={`M ${CX + 66} ${CY - 7} L ${CX + 20} ${CY - 10} L ${CX + 20} ${CY + 10} L ${CX + 66} ${CY + 7} Z`}
              fill="url(#spoke-grad)"
              stroke="#475569"
              strokeWidth="0.8"
            />
            <path
              d={`M ${CX - 9} ${CY + 20} L ${CX + 9} ${CY + 20} L ${CX + 7} ${CY + 66} L ${CX - 7} ${CY + 66} Z`}
              fill="url(#spoke-grad)"
              stroke="#475569"
              strokeWidth="0.8"
            />

            {/* Center hub */}
            <circle
              cx={CX}
              cy={CY}
              r="26"
              fill="#0f141c"
              stroke={wheelActive ? '#00d4ff' : '#475569'}
              strokeWidth="1.5"
              strokeOpacity="0.7"
            />
            <circle cx={CX} cy={CY} r="21" fill="#161b22" stroke="#1f2937" strokeWidth="1" />

            <HotSpot x={CX - 63} y={CY - 35} r={10} gripPercent={gripChannels[0].percent} label="L1" />
            <HotSpot x={CX - 63} y={CY + 35} r={10} gripPercent={gripChannels[1].percent} label="L2" />
            <HotSpot x={CX + 63} y={CY - 35} r={10} gripPercent={gripChannels[2].percent} label="R1" />
            <HotSpot x={CX + 63} y={CY + 35} r={10} gripPercent={gripChannels[3].percent} label="R2" />
          </svg>
        </div>

        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
          <span
            ref={angleTextRef}
            className="font-display text-xs font-bold tabular-nums"
            style={{ color: wheelActive ? '#00d4ff' : '#9ca3af' }}
          >
            0°
          </span>
          <span className="text-[8px] font-mono text-cockpit-muted uppercase">
            {wheelActive ? (wheelTrackingMode === 'fusion' ? 'LIVE' : 'CAL') : 'LOCKED'}
          </span>
        </div>
      </div>

      {/* Windowed & Per-Sensor Normalized FSR Grip Strips */}
      <div className="w-full space-y-1.5">
        <div className="flex items-center justify-between text-[10px] text-cockpit-muted">
          <span>WINDOWED GRIP (250ms avg · per-sensor norm)</span>
          <span className="font-mono">{isZeroed ? 'ZEROED' : 'RAW'}</span>
        </div>
        <div className="grid grid-cols-4 gap-1.5 text-[11px] font-mono">
          {gripChannels.map((ch, idx) => (
            <div
              key={gripLabels[idx]}
              className="rounded-lg bg-cockpit-bg/70 px-2 py-1.5 border border-cockpit-border/60"
              title={`Raw: ${ch.rawMv.toFixed(1)} mV | Baseline: ${(fsrBaseline[idx] / 10).toFixed(1)} mV | Span: ${(fsrSpan[idx] / 10).toFixed(0)} mV`}
            >
              <div className="flex items-center justify-between">
                <span className="text-cockpit-muted">{gripLabels[idx]}</span>
                <span className={fsrOnline ? 'text-cockpit-cyan font-semibold' : 'text-cockpit-muted'}>
                  {fsrOnline ? `${ch.percent.toFixed(0)}%` : '—'}
                </span>
              </div>
              <div className="text-[9px] text-cockpit-muted mt-0.5 flex justify-between">
                <span>+{ch.deltaMv.toFixed(0)}mV</span>
                <span>{ch.rawMv.toFixed(0)}</span>
              </div>
              <div className="mt-1 h-1 rounded bg-cockpit-border overflow-hidden">
                <div
                  className="h-full bg-cockpit-cyan transition-all duration-150"
                  style={{ width: `${ch.percent}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Controls & Telemetry */}
      <div className="w-full space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="flex items-center gap-1.5 text-cockpit-muted">
            <Activity size={12} className={imuOnline ? 'text-green-400' : 'text-cockpit-muted'} />
            IMU {imuOnline ? 'ONLINE' : 'NOT DETECTED'}
            <span className="text-cockpit-border">·</span>
            FSR {fsrOnline ? 'ONLINE' : 'OFFLINE'}
          </span>
          <span className="font-mono text-cockpit-cyan">
            {imuStatus === 'calibrating'
              ? `${remainingSeconds}s · ${imuSampleCount.toLocaleString()} samples`
              : `${telemetryView.angle.toFixed(1)}°`}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2 text-[11px]">
          <div className="rounded-lg bg-cockpit-bg/70 p-2">
            <span className="text-cockpit-muted">STEERING</span>
            <div className="mt-1 flex items-center gap-1 font-mono" style={{ color: directionColor }}>
              {turnDirection === 'CLOCKWISE' ? <RotateCw size={12} /> : <RotateCcw size={12} />}
              {turnDirection}
            </div>
            <div className="mt-1 font-mono text-white">
              {telemetryView.angle.toFixed(1)}° · {telemetryView.rate.toFixed(1)}°/s
            </div>
          </div>
          <div className="rounded-lg bg-cockpit-bg/70 p-2 font-mono">
            <span className="text-cockpit-muted">ACCEL (g)</span>
            <div className="mt-1 text-white">
              X {telemetryView.axes[0].toFixed(2)} · Y {telemetryView.axes[1].toFixed(2)} · Z {telemetryView.axes[2].toFixed(2)}
            </div>
            <span className="mt-2 block text-cockpit-muted">GYRO (°/s)</span>
            <div className="mt-1 text-white">
              X {telemetryView.axes[3].toFixed(1)} · Y {telemetryView.axes[4].toFixed(1)} · Z {telemetryView.axes[5].toFixed(1)}
            </div>
          </div>
        </div>

        {/* Axis + Auto-Detect */}
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className="text-cockpit-muted">Steering axis</span>
          <div className="flex gap-1">
            {IMU_AXES.map(({ index, name }) => (
              <button
                key={name}
                onClick={() => setSteeringAxis(index)}
                aria-pressed={steeringAxis === index}
                className={`rounded border px-2 py-1 font-mono ${
                  steeringAxis === index
                    ? 'border-cockpit-cyan/50 bg-cockpit-cyan/10 text-cockpit-cyan'
                    : 'border-cockpit-border text-cockpit-muted hover:text-white'
                }`}
              >
                {name}
              </button>
            ))}
            <button
              type="button"
              onClick={autoDetectAxis}
              disabled={!imuOnline}
              title="Turn the wheel and click Auto to pick the active gyro axis"
              className="flex items-center gap-1 rounded border border-cockpit-border px-2 py-1 font-mono text-cockpit-amber hover:border-cockpit-amber/50 disabled:opacity-40"
            >
              <Sparkles size={10} />
              Auto
            </button>
          </div>
        </div>

        {/* Always-accessible Center + Reverse Direction */}
        <div className="flex gap-2">
          <button
            onClick={centerSteeringWheel}
            className="flex-1 rounded-lg border border-cockpit-border py-1.5 text-[11px] text-cockpit-muted hover:border-cockpit-cyan/50 hover:text-cockpit-cyan"
          >
            Center wheel (0°)
          </button>
          <button
            onClick={() => setSteeringSign(useStore.getState().imuCalibration.steeringSign === 1 ? -1 : 1)}
            className="flex-1 rounded-lg border border-cockpit-border py-1.5 text-[11px] text-cockpit-muted hover:border-cockpit-cyan/50 hover:text-cockpit-cyan"
          >
            Reverse turn
          </button>
        </div>

        {/* Zero / Reset Grip Baseline */}
        <div className="flex gap-2">
          <button
            onClick={zeroGrip}
            disabled={!gripReady}
            className="flex-1 rounded-lg border border-cockpit-border py-1.5 text-[11px] text-cockpit-muted hover:border-cockpit-cyan/50 hover:text-cockpit-cyan disabled:cursor-not-allowed disabled:opacity-40"
          >
            Zero tape baseline (hands off)
          </button>
          {isZeroed && (
            <button
              onClick={resetZero}
              className="rounded-lg border border-cockpit-border px-3 py-1.5 text-[11px] text-amber-400 hover:border-amber-400/50"
            >
              Reset
            </button>
          )}
        </div>

        {imuStatus === 'calibrating' && (
          <div className="h-1.5 rounded-full bg-cockpit-border overflow-hidden">
            <div
              className="h-full bg-cockpit-cyan transition-all duration-200"
              style={{ width: `${calibrationProgress}%` }}
            />
          </div>
        )}

        {imuError && (
          <p role="alert" className="text-xs text-red-400">
            {imuError}
          </p>
        )}

        <button
          onClick={startCalibration}
          disabled={!imuOnline || imuStatus === 'calibrating'}
          className="w-full flex items-center justify-center gap-2 rounded-lg border border-cockpit-cyan/30 bg-cockpit-cyan/10 py-2 text-xs font-semibold text-cockpit-cyan transition-colors hover:bg-cockpit-cyan/20 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <RotateCcw size={13} />
          {imuStatus === 'calibrating'
            ? `Calibrating (${remainingSeconds}s)`
            : isCalibrated
              ? 'Recalibrate Gyro Bias · 5 s'
              : 'Calibrate Gyro Bias · 5 s'}
        </button>
      </div>

      {/* Normalized L/R Asymmetry */}
      <div className="w-full flex items-center gap-2 text-xs">
        <span className="text-cockpit-muted">L</span>
        <div className="flex-1 h-2 bg-cockpit-border rounded-full overflow-hidden relative">
          <div className="absolute inset-0 flex">
            <div
              className="h-full bg-cockpit-cyan rounded-l-full transition-all duration-150"
              style={{ width: `${Math.max(0, Math.min(100, 50 + asymmetry / 2))}%` }}
            />
          </div>
          <div className="absolute left-1/2 top-0 bottom-0 w-px bg-white/20" />
        </div>
        <span className="text-cockpit-muted">R</span>
        <span className="font-mono text-cockpit-cyan w-14 text-right">
          {asymmetry > 0 ? `L+${asymmetry.toFixed(0)}%` : `R+${(-asymmetry).toFixed(0)}%`}
        </span>
      </div>
    </div>
  );
}
