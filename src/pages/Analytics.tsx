import { useEffect, useState } from 'react';
import { Activity, AlertTriangle, BarChart2, Heart, Thermometer, Timer, Waves } from 'lucide-react';
import { UPlotChart, type UPlotSeries } from '@/components/charts/UPlotChart';
import { supabase } from '@/lib/supabase';
import { useStore } from '@/store/useStore';

interface Session {
  id: string;
  driver_name: string;
  vehicle: string;
  started_at: string;
  ended_at: string | null;
  tags: string[];
}

interface FeatureWindow {
  t_start_us: number;
  window_s: number;
  hr: number | null;
  rmssd: number | null;
  sdnn: number | null;
  pnn50: number | null;
  scl: number | null;
  scr_count: number | null;
  skin_temp: number | null;
  grip_mean: number | null;
  grip_asym: number | null;
  fatigue_index: number | null;
}

const ppgSeries: UPlotSeries[] = [
  { label: 'IR raw', stroke: '#ef4444', width: 1.5 },
];
const gsrSeries: UPlotSeries[] = [
  { label: 'Tonic', stroke: '#10b981', width: 2 },
  { label: 'Phasic', stroke: '#34d399', width: 1 },
];
const gripSeries: UPlotSeries[] = [
  { label: 'L1', stroke: '#00d4ff', width: 1 },
  { label: 'L2', stroke: '#a78bfa', width: 1 },
  { label: 'R1', stroke: '#34d399', width: 1 },
  { label: 'R2', stroke: '#f59e0b', width: 1 },
];
const gyroSeries: UPlotSeries[] = [
  { label: 'Gx', stroke: '#f97316', width: 1 },
  { label: 'Gy', stroke: '#a78bfa', width: 1 },
  { label: 'Gz', stroke: '#00d4ff', width: 1.5 },
];

function relativeData(ts: Float64Array, ...values: Float64Array[]): Float64Array[] {
  const origin = ts[0] ?? 0;
  return [
    Float64Array.from(ts, value => value - origin),
    ...values,
  ];
}

function averageLast(ring: { val: { last: (count: number) => Float64Array }; length: number }, count: number): number {
  const values = ring.val.last(count);
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function MetricCard({
  label,
  value,
  unit,
  detail,
  color,
  icon: Icon,
}: {
  label: string;
  value: string;
  unit?: string;
  detail?: string;
  color: string;
  icon: typeof Heart;
}) {
  return (
    <div className="glass-card rounded-xl p-4 min-w-0">
      <div className="flex items-center gap-2 text-xs text-cockpit-muted">
        <Icon size={14} style={{ color }} />
        <span className="uppercase tracking-wider">{label}</span>
      </div>
      <div className="mt-3 flex items-baseline gap-1.5">
        <span className="font-display text-2xl font-bold tabular-nums" style={{ color }}>{value}</span>
        {unit && <span className="text-xs text-cockpit-muted">{unit}</span>}
      </div>
      {detail && <p className="mt-1 text-[11px] text-cockpit-muted">{detail}</p>}
    </div>
  );
}

export default function Analytics() {
  const {
    connectionMode,
    hrv,
    skinTemp,
    fatigue,
    linkHealth,
    irRing,
    gsrTonicRing,
    gsrPhasicRing,
    fsrRings,
    imuPreviewRings,
    imuCalibration,
  } = useStore();

  const ppg = irRing.last(1000);
  const gsr = gsrTonicRing.last(1000);
  const phasic = gsrPhasicRing.last(1000);
  const gripWindow = fsrRings.map(ring => ring.last(1200));
  const imuWindow = imuPreviewRings.slice(3).map(ring => ring.last(600));
  const gripMv = fsrRings.map(ring => averageLast(ring, 200) / 10);
  const leftGrip = gripMv[0] + gripMv[1];
  const rightGrip = gripMv[2] + gripMv[3];
  const gripTotal = leftGrip + rightGrip;
  const gripAsymmetry = gripTotal > 0 ? ((leftGrip - rightGrip) / gripTotal) * 100 : 0;
  const gripAverage = gripMv.reduce((sum, value) => sum + value, 0) / gripMv.length;
  const imuOnline = (linkHealth.imu.ageMss ?? Infinity) < 2000;
  const hasLiveData = connectionMode !== 'disconnected';

  const healthRows = [
    { label: 'Watch · PPG/GSR', data: linkHealth.phys },
    { label: 'Wheel · FSR', data: linkHealth.fsr },
    { label: 'Wheel · IMU', data: linkHealth.imu },
  ];

  return (
    <div className="h-full overflow-auto p-4 space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-lg text-white uppercase tracking-widest">Analytics</h1>
          <p className="mt-1 text-xs text-cockpit-muted">Live physiology, grip balance, steering dynamics, and session history</p>
        </div>
        <span className={`rounded-full border px-3 py-1 text-xs font-semibold ${
          hasLiveData ? 'border-green-500/30 bg-green-500/10 text-green-400' : 'border-cockpit-border text-cockpit-muted'
        }`}>
          {connectionMode === 'demo' ? 'DEMO TELEMETRY' : connectionMode === 'serial' ? 'USB TELEMETRY' : 'LIVE DATA DISCONNECTED'}
        </span>
      </header>

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-3 2xl:grid-cols-6">
        <MetricCard label="Heart rate" value={hrv.meanHR ? hrv.meanHR.toFixed(0) : '—'} unit="BPM" color="#ef4444" icon={Heart} />
        <MetricCard label="RMSSD" value={hrv.rmssd ? hrv.rmssd.toFixed(1) : '—'} unit="ms" detail={`SDNN ${hrv.sdnn.toFixed(1)} ms · pNN50 ${hrv.pnn50.toFixed(1)}%`} color="#00d4ff" icon={Activity} />
        <MetricCard label="Fatigue index" value={fatigue.index.toFixed(0)} unit="/100" detail={fatigue.label.replace('_', ' ')} color={fatigue.index >= 50 ? '#ef4444' : '#10b981'} icon={AlertTriangle} />
        <MetricCard label="Skin temperature" value={skinTemp ? skinTemp.toFixed(1) : '—'} unit="°C" color="#f97316" icon={Thermometer} />
        <MetricCard label="Grip signal" value={gripTotal ? gripAverage.toFixed(0) : '—'} unit="mV avg" detail={`L/R balance ${gripAsymmetry > 0 ? '+' : ''}${gripAsymmetry.toFixed(0)}%`} color="#a78bfa" icon={Activity} />
        <MetricCard
          label="Steering angle"
          value={imuCalibration.status === 'calibrated' ? `${imuCalibration.steeringAngle.toFixed(1)}°` : '—'}
          detail={imuCalibration.status === 'calibrated' ? `${imuOnline ? 'IMU online' : 'IMU stale'} · relative to center` : 'Calibrate IMU on Live Cockpit'}
          color="#00d4ff"
          icon={Timer}
        />
      </section>

      {!hasLiveData && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-amber-300">
          Connect the master over USB or start Demo Mode to populate live trends. Historical session analytics are shown below when configured.
        </div>
      )}

      <section>
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="font-display text-sm uppercase tracking-wider text-white">Recent signal trends</h2>
            <p className="mt-1 text-[11px] text-cockpit-muted">Latest samples · time axis is relative · raw sensor voltages are shown in mV</p>
          </div>
          <span className="text-[11px] text-cockpit-muted">
            {ppg.val.length.toLocaleString()} PPG · {gripWindow[0].val.length.toLocaleString()} grip · {imuWindow[2].val.length.toLocaleString()} IMU preview samples
          </span>
        </div>
        <div className="grid gap-3 xl:grid-cols-2">
          <UPlotChart
            title="PPG · infrared"
            data={relativeData(ppg.ts, ppg.val)}
            series={ppgSeries}
            height={190}
          />
          <UPlotChart
            title="GSR · tonic and phasic (mV)"
            data={relativeData(gsr.ts, Float64Array.from(gsr.val, value => value / 10), Float64Array.from(phasic.val, value => value / 10))}
            series={gsrSeries}
            height={190}
          />
          <UPlotChart
            title="Grip sensors · L1 / L2 / R1 / R2 (mV)"
            data={relativeData(gripWindow[0].ts, ...gripWindow.map(channel => Float64Array.from(channel.val, value => value / 10)))}
            series={gripSeries}
            height={190}
          />
          <UPlotChart
            title="Wheel gyroscope · X / Y / Z (°/s)"
            data={relativeData(imuWindow[0].ts, ...imuWindow.map(axis => axis.val))}
            series={gyroSeries}
            height={190}
          />
        </div>
      </section>

      <section className="glass-card rounded-xl p-4">
        <div className="mb-3 flex items-center gap-2">
          <Waves size={15} className="text-cockpit-cyan" />
          <h2 className="font-display text-sm uppercase tracking-wider text-white">Link health</h2>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          {healthRows.map(({ label, data }) => {
            const stale = hasLiveData && (data.ageMss ?? Infinity) > 1000;
            return (
              <div key={label} className="rounded-lg bg-cockpit-bg p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-cockpit-cyan">{label}</span>
                  <span className={`text-[10px] ${stale ? 'text-red-400' : 'text-green-400'}`}>
                    {hasLiveData ? (stale ? 'STALE' : 'LIVE') : 'WAITING'}
                  </span>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-y-1 text-[11px]">
                  <HealthValue label="Packets" value={`${(data.pktRate ?? 0).toFixed(1)}/s`} />
                  <HealthValue label="Loss" value={`${(data.lossPercent ?? 0).toFixed(2)}%`} />
                  <HealthValue label="RSSI" value={data.rssi === undefined ? '—' : `${data.rssi} dBm`} />
                  <HealthValue label="Age" value={data.ageMss === undefined ? '—' : `${data.ageMss} ms`} />
                </div>
              </div>
            );
          })}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 text-xs text-cockpit-muted sm:grid-cols-4">
          {['L1', 'L2', 'R1', 'R2'].map((label, index) => (
            <div key={label} className="rounded-lg border border-cockpit-border p-2">
              <div className="flex justify-between"><span>{label}</span><span className="font-mono text-white">{gripMv[index].toFixed(0)} mV</span></div>
              <div className="mt-1 h-1.5 overflow-hidden rounded bg-cockpit-border">
                <div className="h-full rounded bg-cockpit-cyan" style={{ width: `${Math.min(100, gripMv[index] / 33)}%` }} />
              </div>
            </div>
          ))}
        </div>
      </section>

      <HistoricalSessions />
    </div>
  );
}

function HealthValue({ label, value }: { label: string; value: string }) {
  return (
    <>
      <span className="text-cockpit-muted">{label}</span>
      <span className="text-right font-mono text-white">{value}</span>
    </>
  );
}

function HistoricalSessions() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    setLoading(true);
    void (async () => {
      try {
        const { data, error: queryError } = await supabase
          .from('sessions').select('*').order('started_at', { ascending: false }).limit(50);
        if (!active) return;
        if (queryError) setError(queryError.message);
        else setSessions((data ?? []) as Session[]);
      } catch (queryError) {
        if (active) setError(queryError instanceof Error ? queryError.message : String(queryError));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  return (
    <section className="space-y-3">
      <div>
        <h2 className="font-display text-sm uppercase tracking-wider text-white">Historical sessions</h2>
        <p className="mt-1 text-[11px] text-cockpit-muted">Feature-window summaries saved to Supabase</p>
      </div>
      {!supabase && (
        <p className="rounded-xl border border-cockpit-border p-4 text-xs text-cockpit-muted">
          Cloud history is unavailable. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to load saved sessions.
        </p>
      )}
      {loading && <p className="text-xs text-cockpit-muted">Loading sessions…</p>}
      {error && <p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/5 p-3 text-xs text-red-300">Could not load sessions: {error}</p>}
      {supabase && !loading && !error && sessions.length === 0 && (
        <p className="rounded-xl border border-cockpit-border p-4 text-xs text-cockpit-muted">No saved sessions yet.</p>
      )}
      {sessions.length > 0 && (
        <div className="grid gap-3 lg:grid-cols-[minmax(220px,0.7fr)_minmax(0,2fr)]">
          <div className="glass-card max-h-80 overflow-auto rounded-xl">
            {sessions.map(session => (
              <button
                key={session.id}
                onClick={() => setSelected(session.id)}
                className={`w-full border-b border-cockpit-border p-3 text-left transition-colors hover:bg-white/5 ${
                  selected === session.id ? 'border-l-2 border-l-cockpit-cyan bg-cockpit-cyan/5' : ''
                }`}
              >
                <span className="block text-sm font-semibold text-white">{session.driver_name || 'Unnamed driver'}</span>
                <span className="mt-1 block text-[11px] text-cockpit-muted">{new Date(session.started_at).toLocaleString()}</span>
                <span className="mt-1 block text-[11px] text-cockpit-muted">{session.vehicle || 'Vehicle not set'} · {(session.tags ?? []).join(', ') || 'No tags'}</span>
              </button>
            ))}
          </div>
          <div className="min-w-0">
            {selected
              ? <SessionDetail key={selected} session={sessions.find(item => item.id === selected)!} />
              : <div className="glass-card flex min-h-40 items-center justify-center rounded-xl text-sm text-cockpit-muted"><BarChart2 size={16} className="mr-2" />Select a session to inspect its trends</div>}
          </div>
        </div>
      )}
    </section>
  );
}

function SessionDetail({ session }: { session: Session }) {
  const [windows, setWindows] = useState<FeatureWindow[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    void (async () => {
      try {
        const { data, error: queryError } = await supabase
          .from('feature_windows').select('*').eq('session_id', session.id).order('t_start_us');
        if (!active) return;
        if (queryError) setError(queryError.message);
        else setWindows((data ?? []) as FeatureWindow[]);
      } catch (queryError) {
        if (active) setError(queryError instanceof Error ? queryError.message : String(queryError));
      }
    })();
    return () => { active = false; };
  }, [session.id]);

  if (error) return <p role="alert" className="rounded-xl border border-red-500/30 p-4 text-xs text-red-300">Could not load feature data: {error}</p>;
  if (windows.length === 0) {
    return <div className="glass-card rounded-xl p-5 text-sm text-cockpit-muted">No feature windows saved for this session yet.</div>;
  }

  const average = (key: keyof FeatureWindow) => {
    const values = windows.map(window => window[key]).filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  };
  const time = Float64Array.from(windows, window => window.t_start_us - windows[0].t_start_us);
  const featureData = (key: keyof FeatureWindow) => [time, Float64Array.from(windows, window => {
    const value = window[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : NaN;
  })];
  const endTime = session.ended_at ? new Date(session.ended_at).getTime() : Date.now();
  const durationMinutes = Math.max(0, (endTime - new Date(session.started_at).getTime()) / 60_000);

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
        <HistoryMetric label="Duration" value={`${durationMinutes.toFixed(1)} min`} />
        <HistoryMetric label="Avg heart rate" value={average('hr')?.toFixed(0) ?? '—'} unit="BPM" />
        <HistoryMetric label="Avg RMSSD" value={average('rmssd')?.toFixed(1) ?? '—'} unit="ms" />
        <HistoryMetric label="Avg fatigue" value={average('fatigue_index')?.toFixed(0) ?? '—'} unit="/100" />
        <HistoryMetric label="Avg SCL" value={average('scl')?.toFixed(2) ?? '—'} unit="µS" />
        <HistoryMetric label="Avg skin temp" value={average('skin_temp')?.toFixed(1) ?? '—'} unit="°C" />
        <HistoryMetric label="Avg grip" value={average('grip_mean')?.toFixed(1) ?? '—'} unit="N" />
        <HistoryMetric label="SCR peaks" value={windows.reduce((sum, window) => sum + (window.scr_count ?? 0), 0).toString()} />
      </div>
      <div className="grid gap-3 xl:grid-cols-2">
        <UPlotChart title="Heart rate (BPM)" data={featureData('hr')} series={[{ label: 'HR', stroke: '#ef4444', width: 2 }]} height={150} />
        <UPlotChart title="HRV · RMSSD (ms)" data={featureData('rmssd')} series={[{ label: 'RMSSD', stroke: '#00d4ff', width: 2 }]} height={150} />
        <UPlotChart title="Skin conductance level (µS)" data={featureData('scl')} series={[{ label: 'SCL', stroke: '#10b981', width: 2 }]} height={150} />
        <UPlotChart title="Fatigue index (/100)" data={featureData('fatigue_index')} series={[{ label: 'Fatigue', stroke: '#f59e0b', width: 2 }]} height={150} />
      </div>
      <p className="text-right text-[11px] text-cockpit-muted">{windows.length} feature windows · {windows[0].window_s}s each</p>
    </div>
  );
}

function HistoryMetric({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div className="glass-card rounded-lg p-3">
      <span className="text-[10px] uppercase tracking-wider text-cockpit-muted">{label}</span>
      <div className="mt-1 font-display text-lg text-white">{value}<span className="ml-1 text-[10px] text-cockpit-muted">{unit}</span></div>
    </div>
  );
}
