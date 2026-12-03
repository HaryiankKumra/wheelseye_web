import { Cpu, Terminal } from 'lucide-react';
import { useStore } from '@/store/useStore';
import { MODEL_URL } from '@/lib/model';
import { RecordBar } from '@/components/panels/RecordBar';
import { STATE_COLORS, outOfTen } from '@/components/gauges/DriverStateCard';
import { MODEL_FEATURES, type ModelFeature } from '@/types/assessment';

const pct = (v: number) => `${(v * 100).toFixed(1)} %`;
const num = (v: number) => v.toFixed(0);
const dec = (v: number) => v.toFixed(2);
const ms = (v: number) => `${v.toFixed(0)} ms`;
const deg = (v: number) => `${v.toFixed(0)}°`;
const delta = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(0)} %`;

const FEATURE_INFO: Record<ModelFeature, { label: string; source: string; format: (v: number) => string }> = {
  perclos: { label: 'PERCLOS (eyes ≥ 80 % closed)', source: 'Eyes', format: pct },
  blink_rate: { label: 'Blink rate (per min)', source: 'Eyes', format: num },
  mean_closure_ms: { label: 'Mean closure duration', source: 'Eyes', format: ms },
  max_closure_ms: { label: 'Longest closure', source: 'Eyes', format: ms },
  long_closures: { label: 'Long closures (≥ 0.5 s)', source: 'Eyes', format: num },
  closed_now_ms: { label: 'Closed right now', source: 'Eyes', format: ms },
  head_yaw_abs: { label: 'Head turn (either side)', source: 'Head', format: deg },
  head_pitch: { label: 'Head up (+) / down (−)', source: 'Head', format: deg },
  gaze_x_abs: { label: 'Eyes sideways', source: 'Head', format: dec },
  gaze_y: { label: 'Eyes up (+) / down (−)', source: 'Head', format: dec },
  away_frac: { label: 'Looking away (60 s)', source: 'Head', format: pct },
  away_now_s: { label: 'Looking away now (s)', source: 'Head', format: dec },
  head_nods: { label: 'Head nods (60 s)', source: 'Head', format: num },
  yawns: { label: 'Yawns (60 s)', source: 'Head', format: num },
  hr_delta_pct: { label: 'Heart rate vs baseline', source: 'Wearable', format: delta },
  rmssd_delta_pct: { label: 'HRV RMSSD vs baseline', source: 'Wearable', format: delta },
  gsr_delta_pct: { label: 'GSR tonic vs baseline', source: 'Wearable', format: delta },
  grip_delta_pct: { label: 'Grip vs baseline', source: 'Wheel', format: delta },
  hands_off_frac: { label: 'Hands-off time (10 s)', source: 'Wheel', format: pct },
  steer_rate_std: { label: 'Steering variation (°/s)', source: 'Wheel', format: dec },
};

const BASELINE_LABELS: Record<string, string> = { hr: 'Heart rate', rmssd: 'HRV', gsr_tonic_mv: 'GSR', grip_mean_mv: 'Grip' };

export default function ModelPage() {
  const server = useStore((s) => s.modelServer);
  const assessment = useStore((s) => s.assessment);

  const info = server.info;
  const color = STATE_COLORS[assessment?.label ?? 'NO_DATA'];
  const baselining = assessment ? Object.entries(assessment.baseline).filter(([, v]) => v > 0 && v < 1) : [];

  return (
    <div className="p-4 max-w-4xl mx-auto space-y-4">
      <div className="flex items-center gap-3">
        <Cpu size={20} className="text-cockpit-cyan" />
        <h1 className="font-display text-lg text-white uppercase tracking-widest">Drowsiness Model</h1>
        <span
          className={`ml-auto text-xs font-mono px-2 py-1 rounded border ${
            server.online ? 'text-green-400 border-green-500/30 bg-green-500/5' : 'text-cockpit-muted border-cockpit-border'
          }`}
        >
          {server.online ? 'server online' : 'server offline'}
        </span>
      </div>

      <RecordBar />

      {/* Server */}
      <div className="glass-card rounded-xl p-4 space-y-3">
        <div className="flex items-center gap-2 text-xs font-display text-cockpit-muted uppercase tracking-wider">
          <Terminal size={14} className="text-cockpit-cyan" />
          Terminal model server
        </div>
        {!server.online && (
          <div className="text-sm text-cockpit-muted space-y-2">
            <p>
              The model runs in your terminal and prints a live status line for every window. Start it from the project
              folder (Python 3.9+, no packages needed):
            </p>
            <pre className="bg-cockpit-bg border border-cockpit-border rounded-lg px-3 py-2 text-cockpit-cyan font-mono text-sm overflow-x-auto">
              python3 model_server/server.py
            </pre>
            <p className="text-xs">
              Expected at <code className="text-white">{MODEL_URL}</code>. Without it there is no assessment and nothing is
              recorded.
            </p>
          </div>
        )}
        {info && (
          <div className="space-y-2 text-sm">
            <p className="text-white">
              Neural network ({info.hidden} hidden units) · {info.n_train.toLocaleString()} training rows · trained on{' '}
              <span className={info.trained_on === 'synthetic' ? 'text-amber-400' : 'text-green-400'}>{info.trained_on}</span>{' '}
              data · {new Date(info.created).toLocaleString()}
            </p>
            <div className="flex flex-wrap gap-2 text-xs font-mono">
              {Object.entries(info.holdout_metrics).map(([name, m]) => (
                <span key={name} className="px-2 py-1 rounded bg-cockpit-bg border border-cockpit-border text-cockpit-muted">
                  {name}: acc <span className="text-white">{(m.accuracy * 100).toFixed(1)}%</span>
                  {m.auc !== null && (
                    <>
                      {' '}
                      · AUC <span className="text-white">{m.auc.toFixed(2)}</span>
                    </>
                  )}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Live assessment */}
      <div className="glass-card rounded-xl p-4 space-y-3" style={{ borderColor: `${color}44` }}>
        <div className="flex flex-wrap items-end gap-6">
          <div>
            <p className="text-xs text-cockpit-muted mb-1">Current state</p>
            <p className="font-display text-2xl font-bold uppercase" style={{ color }}>
              {(assessment?.label ?? 'NO_DATA').replace('_', ' ')}
            </p>
          </div>
          <Stat label="Drowsiness" value={assessment ? String(outOfTen(assessment.score)) : '—'} unit="/10" />
          <Stat label="Distraction" value={assessment ? String(outOfTen(assessment.distraction)) : '—'} unit="/10" />
        </div>
        {assessment && assessment.reasons.length > 0 && (
          <p className="text-sm" style={{ color }}>
            {assessment.reasons.join(' · ')}
          </p>
        )}
        {baselining.length > 0 && (
          <div className="flex flex-wrap gap-3 text-xs text-cockpit-muted">
            <span>Collecting resting baseline (about 60 s):</span>
            {baselining.map(([key, v]) => (
              <span key={key} className="font-mono">
                {BASELINE_LABELS[key] ?? key} <span className="text-white">{Math.round(v * 100)}%</span>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Features */}
      <div className="glass-card rounded-xl p-4">
        <p className="text-xs font-display text-cockpit-muted uppercase tracking-wider mb-3">Model inputs</p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-cockpit-muted">
                <th className="font-normal pb-2">Feature</th>
                <th className="font-normal pb-2">Source</th>
                <th className="font-normal pb-2 text-right">Current</th>
              </tr>
            </thead>
            <tbody>
              {MODEL_FEATURES.map((name) => {
                const meta = FEATURE_INFO[name];
                const value = assessment?.features?.[name];
                return (
                  <tr key={name} className="border-t border-cockpit-border/60">
                    <td className="py-1.5 text-white">{meta.label}</td>
                    <td className="py-1.5 text-cockpit-muted text-xs">{meta.source}</td>
                    <td className="py-1.5 text-right font-mono tabular-nums text-white">
                      {typeof value === 'number' ? meta.format(value) : <span className="text-cockpit-muted">—</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-cockpit-muted mt-3">
          A dash means that source is not available, so the network treats it as average.
        </p>
      </div>

      <div className="glass-card rounded-xl p-4 text-sm text-cockpit-muted space-y-2">
        <p className="text-xs font-display uppercase tracking-wider">Train on your own data</p>
        <p>Record with the label set to Alert, Drowsy and Distracted (at least 30 rows of each), then run:</p>
        <pre className="bg-cockpit-bg border border-cockpit-border rounded-lg px-3 py-2 text-cockpit-cyan font-mono text-xs overflow-x-auto">
          python3 model_server/train.py --data model_server/data/wheel_data.csv
        </pre>
        <p>Restart the model server afterwards.</p>
      </div>
    </div>
  );
}

function Stat({ label, value, unit }: { label: string; value: string; unit: string }) {
  return (
    <div>
      <p className="text-xs text-cockpit-muted mb-1">{label}</p>
      <p className="font-display text-2xl font-bold text-white tabular-nums">
        {value}
        <span className="text-sm text-cockpit-muted font-normal"> {unit}</span>
      </p>
    </div>
  );
}
