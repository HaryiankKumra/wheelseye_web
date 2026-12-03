import { useEffect, useRef, useState } from 'react';
import { useStore } from '@/store/useStore';
import uPlot from 'uplot';
import { Pause, Play, Radio } from 'lucide-react';
import {
  decimateAligned,
  formatAxisNumber,
  formatRelativeSec,
  makeGradientFill,
  toRelativeSeconds,
} from '@/lib/chartUtils';

interface LiveSeriesConfig {
  label: string;
  stroke: string;
  width?: number;
  scale?: string;
  fill?: boolean;
  stepped?: boolean;
  points?: boolean;
  decimals?: number;
  unit?: string;
}

interface ScaleConfig {
  [key: string]: uPlot.Scale;
}

interface AxisConfig {
  side?: 0 | 1 | 2 | 3;
  scale?: string;
  stroke?: string;
  show?: boolean;
}

function useLivePlot(
  containerRef: React.RefObject<HTMLDivElement>,
  seriesDef: LiveSeriesConfig[],
  height: number,
  extraScales?: ScaleConfig,
  extraAxes?: AxisConfig[]
) {
  const plotRef = useRef<uPlot | null>(null);
  const [hidden, setHidden] = useState<Record<number, boolean>>({});

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const baseAxes: uPlot.Axis[] = [
      {
        stroke: '#6b7280',
        ticks: { stroke: '#1f2937', width: 1, size: 4 },
        grid: { stroke: 'rgba(31, 41, 55, 0.55)', width: 1, dash: [3, 4] },
        font: '10px JetBrains Mono',
        gap: 6,
        values: formatRelativeSec,
      },
      {
        scale: 'y',
        stroke: '#6b7280',
        size: 46,
        ticks: { stroke: '#1f2937', width: 1, size: 4 },
        grid: { stroke: 'rgba(31, 41, 55, 0.55)', width: 1, dash: [3, 4] },
        font: '10px JetBrains Mono',
        gap: 6,
        values: formatAxisNumber,
      },
      ...(extraAxes ?? []).map((ax): uPlot.Axis => ({
        side: ax.side ?? 1,
        scale: ax.scale ?? 'y2',
        stroke: ax.stroke ?? '#6b7280',
        size: ax.show === false ? 0 : 46,
        show: ax.show ?? true,
        ticks: { show: ax.show !== false, stroke: '#1f2937', size: 4 },
        grid: { show: false },
        font: '10px JetBrains Mono',
        gap: 6,
        values: formatAxisNumber,
      })),
    ];

    const opts: uPlot.Options = {
      width: Math.max(240, el.clientWidth || 600),
      height,
      padding: [10, 10, 4, 4],
      cursor: {
        show: true,
        sync: { key: 'live-cockpit' },
        drag: { x: false, y: false },
        points: { size: 7, width: 2 },
      },
      legend: { show: false },
      select: { show: false, left: 0, top: 0, width: 0, height: 0 },
      scales: {
        x: { time: false },
        ...extraScales,
      },
      axes: baseAxes,
      series: [
        { label: 'Time (s)' },
        ...seriesDef.map((s): uPlot.Series => ({
          label: s.label,
          stroke: s.stroke,
          width: s.width ?? 1.6,
          scale: s.scale ?? 'y',
          fill: s.fill ? makeGradientFill(s.stroke, 0.22) : undefined,
          paths: s.stepped && uPlot.paths.stepped ? uPlot.paths.stepped({ align: 1 }) : undefined,
          points: s.points ? { show: true, size: 4, width: 1.5, fill: '#0a0c0f', stroke: s.stroke } : { show: false },
        })),
      ],
    };

    const emptyData: uPlot.AlignedData = [
      new Float64Array(0),
      ...seriesDef.map(() => new Float64Array(0)),
    ];
    plotRef.current = new uPlot(opts, emptyData, el);

    const ro = new ResizeObserver(() => {
      if (plotRef.current && containerRef.current) {
        const w = Math.max(240, containerRef.current.clientWidth);
        plotRef.current.setSize({ width: w, height });
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      plotRef.current?.destroy();
      plotRef.current = null;
    };
  }, []);

  const toggleSeries = (idx: number) => {
    const nextHidden = !hidden[idx];
    setHidden((prev) => ({ ...prev, [idx]: nextHidden }));
    plotRef.current?.setSeries(idx + 1, { show: !nextHidden });
  };

  return { plotRef, hidden, toggleSeries };
}

interface LatestReadings {
  ppg: [number | null, number | null, number | null];
  gsr: [number | null, number | null];
  temp: [number | null];
  fsr: [number | null, number | null, number | null, number | null];
  accel: [number | null, number | null, number | null];
  gyro: [number | null, number | null, number | null];
}

const EMPTY_READINGS: LatestReadings = {
  ppg: [null, null, null],
  gsr: [null, null],
  temp: [null],
  fsr: [null, null, null, null],
  accel: [null, null, null],
  gyro: [null, null, null],
};

function lastVal(arr: Float64Array): number | null {
  if (arr.length === 0) return null;
  const v = arr[arr.length - 1];
  return Number.isFinite(v) ? v : null;
}

export function LiveCharts() {
  const irRing = useStore((s) => s.irRing);
  const irFiltRing = useStore((s) => s.irFiltRing);
  const redRing = useStore((s) => s.redRing);
  const gsrTonicRing = useStore((s) => s.gsrTonicRing);
  const gsrPhasicRing = useStore((s) => s.gsrPhasicRing);
  const tempRing = useStore((s) => s.tempRing);
  const fsrRings = useStore((s) => s.fsrRings);
  const imuPreviewRings = useStore((s) => s.imuPreviewRings);
  const imuStatus = useStore((s) => s.imuCalibration.status);
  const steeringAxis = useStore((s) => s.imuCalibration.steeringAxis);
  const windowSeconds = useStore((s) => s.windowSeconds);
  const setWindowSeconds = useStore((s) => s.setWindowSeconds);

  const [paused, setPaused] = useState(false);
  const [ppgShowRaw, setPpgShowRaw] = useState(true);
  const [readings, setReadings] = useState<LatestReadings>(EMPTY_READINGS);
  const [hasData, setHasData] = useState({
    ppg: false,
    gsr: false,
    temp: false,
    fsr: false,
    accel: false,
    gyro: false,
  });

  const ppgRef = useRef<HTMLDivElement>(null);
  const gsrRef = useRef<HTMLDivElement>(null);
  const tempRef = useRef<HTMLDivElement>(null);
  const fsrRef = useRef<HTMLDivElement>(null);
  const imuAccelRef = useRef<HTMLDivElement>(null);
  const imuGyroRef = useRef<HTMLDivElement>(null);

  const ppgSeries: LiveSeriesConfig[] = [
    { label: 'IR AC', stroke: '#00d4ff', width: 1.8, scale: 'y', fill: true, decimals: 0 },
    { label: 'IR raw', stroke: '#ef4444', width: 1.0, scale: 'raw', decimals: 0 },
    { label: 'Red raw', stroke: '#f97316', width: 1.0, scale: 'raw', decimals: 0 },
  ];
  const gsrSeries: LiveSeriesConfig[] = [
    { label: 'Tonic', stroke: '#10b981', width: 2, scale: 'y', fill: true, decimals: 1, unit: 'mV' },
    { label: 'Phasic', stroke: '#22d3ee', width: 1.2, scale: 'phasic', decimals: 2, unit: 'mV' },
  ];
  const tempSeries: LiveSeriesConfig[] = [
    { label: 'Skin Temp', stroke: '#f59e0b', width: 2, fill: true, stepped: true, points: true, decimals: 2, unit: '°C' },
  ];
  const fsrSeries: LiveSeriesConfig[] = [
    { label: 'L1', stroke: '#00d4ff', width: 1.4, decimals: 0, unit: 'mV' },
    { label: 'L2', stroke: '#a78bfa', width: 1.4, decimals: 0, unit: 'mV' },
    { label: 'R1', stroke: '#34d399', width: 1.4, decimals: 0, unit: 'mV' },
    { label: 'R2', stroke: '#f59e0b', width: 1.4, decimals: 0, unit: 'mV' },
  ];
  const accelSeries: LiveSeriesConfig[] = [
    { label: 'Ax', stroke: '#ef4444', width: 1.4, decimals: 2, unit: 'g' },
    { label: 'Ay', stroke: '#10b981', width: 1.4, decimals: 2, unit: 'g' },
    { label: 'Az', stroke: '#00d4ff', width: 1.4, decimals: 2, unit: 'g' },
  ];
  const gyroSeries: LiveSeriesConfig[] = [
    { label: 'Gx', stroke: '#f97316', width: steeringAxis === 0 ? 2.2 : 1.2, decimals: 1, unit: '°/s' },
    { label: 'Gy', stroke: '#a78bfa', width: steeringAxis === 1 ? 2.2 : 1.2, decimals: 1, unit: '°/s' },
    { label: 'Gz', stroke: '#00d4ff', width: steeringAxis === 2 ? 2.2 : 1.2, decimals: 1, unit: '°/s' },
  ];

  const ppgPlot = useLivePlot(
    ppgRef,
    ppgSeries,
    170,
    { y: { auto: true }, raw: { auto: true } },
    [{ side: 1, scale: 'raw', stroke: '#f97316', show: ppgShowRaw }]
  );
  const gsrPlot = useLivePlot(
    gsrRef,
    gsrSeries,
    150,
    { y: { auto: true }, phasic: { auto: true } },
    [{ side: 1, scale: 'phasic', stroke: '#22d3ee', show: true }]
  );
  const tempPlot = useLivePlot(tempRef, tempSeries, 135, {
    y: {
      range: (_u, min, max) => {
        if (!Number.isFinite(min) || !Number.isFinite(max)) return [30, 38];
        const pad = Math.max(0.5, (max - min) * 0.25);
        const mid = (min + max) / 2;
        return [Math.min(min - 0.2, mid - pad), Math.max(max + 0.2, mid + pad)];
      },
    },
  });
  const fsrPlot = useLivePlot(fsrRef, fsrSeries, 135);
  const imuAccelPlot = useLivePlot(imuAccelRef, accelSeries, 135);
  const imuGyroPlot = useLivePlot(imuGyroRef, gyroSeries, 135);

  useEffect(() => {
    ppgPlot.plotRef.current?.setSeries(2, { show: ppgShowRaw && !ppgPlot.hidden[1] });
    ppgPlot.plotRef.current?.setSeries(3, { show: ppgShowRaw && !ppgPlot.hidden[2] });
  }, [ppgShowRaw, ppgPlot.hidden]);

  useEffect(() => {
    if (paused) return;
    let tick = 0;

    const id = setInterval(() => {
      const n = windowSeconds * 100;
      const nextReadings: Partial<LatestReadings> = {};
      let anyUpdate = false;

      // PPG (100 Hz, decimated for smooth rendering)
      if (ppgPlot.plotRef.current && irRing.length > 0) {
        const { ts, val: rawIr } = irRing.last(n);
        const { val: filt } = irFiltRing.last(n);
        const { val: red } = redRing.last(n);
        ppgPlot.plotRef.current.setData(decimateAligned(toRelativeSeconds(ts), [filt, rawIr, red], 900));
        nextReadings.ppg = [lastVal(filt), lastVal(rawIr), lastVal(red)];
        anyUpdate = true;
      }

      // GSR (100 Hz, converted from 0.1 mV -> mV)
      if (gsrPlot.plotRef.current && gsrTonicRing.length > 0) {
        const { ts, val: tonicRaw } = gsrTonicRing.last(n);
        const { val: phasicRaw } = gsrPhasicRing.last(n);
        const tonicMv = Float64Array.from(tonicRaw, (v) => v / 10);
        const phasicMv = Float64Array.from(phasicRaw, (v) => v / 10);
        gsrPlot.plotRef.current.setData(decimateAligned(toRelativeSeconds(ts), [tonicMv, phasicMv], 900));
        nextReadings.gsr = [lastVal(tonicMv), lastVal(phasicMv)];
        anyUpdate = true;
      }

      // Skin Temperature (~2 Hz)
      if (tempPlot.plotRef.current && tempRing.length > 0) {
        const { ts, val } = tempRing.last(Math.min(200, Math.max(10, windowSeconds * 3)));
        tempPlot.plotRef.current.setData([toRelativeSeconds(ts), val]);
        nextReadings.temp = [lastVal(val)];
        anyUpdate = true;
      }

      // FSR (200 Hz, converted from 0.1 mV -> mV, decimated from up to 12,000 samples to 900)
      if (fsrPlot.plotRef.current && fsrRings[0].length > 0) {
        const nFsr = windowSeconds * 200;
        const { ts } = fsrRings[0].last(nFsr);
        const valsMv = fsrRings.map((r) => Float64Array.from(r.val.last(nFsr), (v) => v / 10));
        fsrPlot.plotRef.current.setData(decimateAligned(toRelativeSeconds(ts), valsMv, 900));
        nextReadings.fsr = [
          lastVal(valsMv[0]),
          lastVal(valsMv[1]),
          lastVal(valsMv[2]),
          lastVal(valsMv[3]),
        ];
        anyUpdate = true;
      }

      // IMU Accel (100 Hz)
      if (imuAccelPlot.plotRef.current && imuPreviewRings[0].length > 0) {
        const nImu = windowSeconds * 100;
        const { ts } = imuPreviewRings[0].last(nImu);
        const values = imuPreviewRings.slice(0, 3).map((r) => r.val.last(nImu));
        imuAccelPlot.plotRef.current.setData(decimateAligned(toRelativeSeconds(ts), values, 900));
        nextReadings.accel = [lastVal(values[0]), lastVal(values[1]), lastVal(values[2])];
        anyUpdate = true;
      }

      // IMU Gyro (100 Hz)
      if (imuGyroPlot.plotRef.current && imuPreviewRings[3].length > 0) {
        const nImu = windowSeconds * 100;
        const { ts } = imuPreviewRings[3].last(nImu);
        const values = imuPreviewRings.slice(3).map((r) => r.val.last(nImu));
        imuGyroPlot.plotRef.current.setData(decimateAligned(toRelativeSeconds(ts), values, 900));
        nextReadings.gyro = [lastVal(values[0]), lastVal(values[1]), lastVal(values[2])];
        anyUpdate = true;
      }

      tick++;
      // Update header numeric badges & empty-state flags at ~5 Hz to avoid React churn
      if (anyUpdate && tick % 4 === 0) {
        setReadings((prev) => ({ ...prev, ...nextReadings }));
        setHasData({
          ppg: irRing.length > 1,
          gsr: gsrTonicRing.length > 1,
          temp: tempRing.length > 0,
          fsr: fsrRings[0].length > 1,
          accel: imuPreviewRings[0].length > 1,
          gyro: imuPreviewRings[3].length > 1,
        });
      }
    }, 50); // 20 fps uPlot refresh keeps CPU low & scrolling silky smooth

    return () => clearInterval(id);
  }, [
    paused,
    windowSeconds,
    irRing,
    irFiltRing,
    redRing,
    gsrTonicRing,
    gsrPhasicRing,
    tempRing,
    fsrRings,
    imuPreviewRings,
  ]);

  return (
    <div className="flex flex-col gap-3 min-w-0">
      {/* Controls bar */}
      <div className="glass-card rounded-xl px-4 py-2.5 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <span className={`w-2 h-2 rounded-full ${paused ? 'bg-amber-400' : 'bg-green-400 animate-pulse'}`} />
          <span className="text-xs font-display text-gray-200 uppercase tracking-wider">
            {paused ? 'Streams Paused' : 'Live Telemetry · 20 FPS'}
          </span>
        </div>

        <div className="h-4 w-px bg-cockpit-border hidden sm:block" />

        <div className="flex items-center gap-1.5">
          <span className="text-[11px] font-display text-cockpit-muted uppercase tracking-wider mr-1">
            Window
          </span>
          {[15, 30, 60].map((s) => (
            <button
              key={s}
              onClick={() => setWindowSeconds(s)}
              className={`text-xs font-mono px-2.5 py-1 rounded-md border transition-all ${
                windowSeconds === s
                  ? 'border-cockpit-cyan/60 text-cockpit-cyan bg-cockpit-cyan/10 shadow-glow-cyan'
                  : 'border-cockpit-border text-cockpit-muted hover:text-white hover:border-white/20'
              }`}
            >
              {s}s
            </button>
          ))}
        </div>

        <button
          onClick={() => setPaused((p) => !p)}
          className={`ml-auto flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg border transition-colors ${
            paused
              ? 'border-green-500/40 bg-green-500/10 text-green-400 hover:bg-green-500/20'
              : 'border-cockpit-border text-cockpit-muted hover:text-white hover:border-white/20'
          }`}
        >
          {paused ? <Play size={13} /> : <Pause size={13} />}
          {paused ? 'Resume' : 'Pause'}
        </button>
      </div>

      {/* Primary physiological charts */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 min-w-0">
        <ChartBox
          label="PPG · MAX30102"
          badge="100 Hz · dual scale"
          containerRef={ppgRef}
          series={ppgSeries}
          values={readings.ppg}
          hidden={ppgPlot.hidden}
          onToggle={ppgPlot.toggleSeries}
          hasData={hasData.ppg}
          extraControl={
            <button
              type="button"
              onClick={() => setPpgShowRaw((v) => !v)}
              className={`text-[10px] font-mono px-2 py-0.5 rounded border transition-colors ${
                ppgShowRaw
                  ? 'border-orange-500/40 bg-orange-500/10 text-orange-300'
                  : 'border-cockpit-border text-cockpit-muted hover:text-white'
              }`}
            >
              {ppgShowRaw ? 'AC + Raw' : 'AC Only'}
            </button>
          }
        />

        <ChartBox
          label="GSR / EDA · Skin Conductance"
          badge="100 Hz · mV"
          containerRef={gsrRef}
          series={gsrSeries}
          values={readings.gsr}
          hidden={gsrPlot.hidden}
          onToggle={gsrPlot.toggleSeries}
          hasData={hasData.gsr}
        />
      </div>

      {/* Temperature + FSR */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 min-w-0">
        <ChartBox
          label="Skin Temperature · MLX90614"
          badge="~2 Hz · °C"
          containerRef={tempRef}
          series={tempSeries}
          values={readings.temp}
          hidden={tempPlot.hidden}
          onToggle={tempPlot.toggleSeries}
          hasData={hasData.temp}
        />

        <ChartBox
          label="Steering Grip · 4× FSR402"
          badge="200 Hz · baseline mV"
          containerRef={fsrRef}
          series={fsrSeries}
          values={readings.fsr}
          hidden={fsrPlot.hidden}
          onToggle={fsrPlot.toggleSeries}
          hasData={hasData.fsr}
        />
      </div>

      {/* IMU Accel + Gyro */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 min-w-0">
        <ChartBox
          label="IMU Acceleration · MPU6050"
          badge={imuStatus === 'calibrated' ? '100 Hz · g' : '100 Hz · preview'}
          containerRef={imuAccelRef}
          series={accelSeries}
          values={readings.accel}
          hidden={imuAccelPlot.hidden}
          onToggle={imuAccelPlot.toggleSeries}
          hasData={hasData.accel}
        />

        <ChartBox
          label="IMU Gyroscope · MPU6050"
          badge={`100 Hz · axis ${['X', 'Y', 'Z'][steeringAxis]}`}
          containerRef={imuGyroRef}
          series={gyroSeries}
          values={readings.gyro}
          hidden={imuGyroPlot.hidden}
          onToggle={imuGyroPlot.toggleSeries}
          hasData={hasData.gyro}
        />
      </div>
    </div>
  );
}

function ChartBox({
  label,
  badge,
  containerRef,
  series,
  values,
  hidden,
  onToggle,
  hasData,
  extraControl,
}: {
  label: string;
  badge: string;
  containerRef: React.RefObject<HTMLDivElement>;
  series: LiveSeriesConfig[];
  values: (number | null)[];
  hidden: Record<number, boolean>;
  onToggle: (idx: number) => void;
  hasData: boolean;
  extraControl?: React.ReactNode;
}) {
  return (
    <div className="glass-card rounded-xl overflow-hidden min-w-0">
      <div className="px-3.5 py-2 border-b border-cockpit-border bg-cockpit-surface/50 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Radio size={12} className={hasData ? 'text-cockpit-cyan' : 'text-cockpit-muted'} />
          <span className="text-xs font-display text-gray-200 uppercase tracking-wider truncate">
            {label}
          </span>
          <span className="text-[10px] font-mono text-cockpit-muted px-1.5 py-0.5 rounded bg-cockpit-bg border border-cockpit-border shrink-0">
            {badge}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {extraControl}
          {series.map((s, idx) => {
            const val = values[idx];
            const isHidden = !!hidden[idx];
            return (
              <button
                key={s.label}
                type="button"
                onClick={() => onToggle(idx)}
                title="Click to show/hide trace"
                className={`flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-mono border transition-opacity ${
                  isHidden
                    ? 'opacity-35 border-cockpit-border bg-cockpit-bg/40'
                    : 'border-cockpit-border/80 bg-cockpit-bg/80 hover:border-white/20'
                }`}
              >
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: s.stroke }} />
                <span className="text-gray-300">{s.label}</span>
                {val !== null && (
                  <span style={{ color: s.stroke }}>
                    {val.toFixed(s.decimals ?? 1)}
                    {s.unit ? ` ${s.unit}` : ''}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div className="relative p-1.5">
        <div ref={containerRef} className="w-full" />
        {!hasData && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <span className="text-[11px] font-mono text-cockpit-muted bg-cockpit-bg/80 px-3 py-1 rounded-full border border-cockpit-border">
              Waiting for stream…
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
