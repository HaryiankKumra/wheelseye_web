import { useStore } from '@/store/useStore';
import { isSupabaseConfigured } from '@/lib/supabase';
import { CheckCircle, XCircle } from 'lucide-react';

export default function SettingsPage() {
  const { nightMode, setNightMode } = useStore();
  const sbOk = isSupabaseConfigured();

  return (
    <div className="p-4 max-w-2xl mx-auto space-y-4">
      <h1 className="font-display text-lg text-white uppercase tracking-widest">Settings</h1>
      
      {/* Supabase status */}
      <Section title="Database (Supabase)">
        <div className="flex items-center gap-2 text-sm">
          {sbOk ? <CheckCircle size={16} className="text-green-500" /> : <XCircle size={16} className="text-red-500" />}
          <span className={sbOk ? 'text-green-400' : 'text-red-400'}>
            {sbOk ? 'Supabase connected' : 'Not configured — set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env'}
          </span>
        </div>
        {!sbOk && (
          <p className="text-xs text-cockpit-muted mt-2">
            For local dev: <code className="font-mono text-cockpit-cyan">docker compose up</code> then point to <code className="font-mono text-cockpit-cyan">http://localhost:54321</code>
          </p>
        )}
      </Section>
      
      {/* Serial */}
      <Section title="Serial Connection">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm text-white">Baud Rate</p>
            <p className="text-xs text-cockpit-muted">Fixed at 921600 (matches ESP32 firmware)</p>
          </div>
          <span className="font-mono text-cockpit-cyan text-sm">921600</span>
        </div>
      </Section>
      
      {/* Sensor calibration stubs */}
      <Section title="Sensor Calibration">
        <div className="space-y-3">
          <CalibRow label="GSR → µS" desc="Linear: µS = calA × mV + calB" defaultA="1.0" defaultB="0.0" />
          <CalibRow label="FSR CH1 Baseline" desc="Baseline subtracted from raw values (zero/tare)" defaultA="0" defaultB="" />
        </div>
        <button className="mt-3 text-xs px-3 py-1.5 border border-cockpit-border text-cockpit-muted rounded hover:border-cockpit-cyan hover:text-cockpit-cyan transition-colors">
          Zero / Baseline all FSR channels
        </button>
      </Section>
      
      {/* Fatigue weights */}
      <Section title="Heuristic Fatigue Weights">
        <p className="text-xs text-amber-400 mb-2">These weights control the heuristic fatigue index (not the ML model)</p>
        {[
          { key: 'hrDrop', label: 'HR Drop', default: '0.15' },
          { key: 'hrv', label: 'HRV (RMSSD)', default: '0.35' },
          { key: 'grip', label: 'Grip Force', default: '0.20' },
          { key: 'handsOff', label: 'Hands Off Time', default: '0.20' },
          { key: 'scl', label: 'SCL Drop', default: '0.10' },
        ].map(w => (
          <div key={w.key} className="flex items-center justify-between py-1.5 border-b border-cockpit-border/50 text-sm">
            <span className="text-cockpit-muted">{w.label}</span>
            <input
              type="number" step="0.01" min="0" max="1"
              defaultValue={w.default}
              className="w-20 bg-cockpit-bg border border-cockpit-border rounded px-2 py-0.5 text-sm text-white text-right font-mono focus:border-cockpit-cyan outline-none"
            />
          </div>
        ))}
      </Section>
      
      {/* Theme */}
      <Section title="Theme">
        <label className="flex items-center gap-3 cursor-pointer">
          <div
            className={`relative w-10 h-6 rounded-full transition-colors ${nightMode ? 'bg-cockpit-amber/40' : 'bg-cockpit-border'}`}
            onClick={() => setNightMode(!nightMode)}
          >
            <div className={`absolute top-1 w-4 h-4 bg-white rounded-full transition-transform ${nightMode ? 'translate-x-5' : 'translate-x-1'}`} />
          </div>
          <span className="text-sm text-white">Night / ultra-dim mode</span>
        </label>
      </Section>
      
      {/* Help */}
      <Section title="Docker / Self-hosted">
        <pre className="text-xs font-mono text-cockpit-muted whitespace-pre-wrap">{`# Start local Supabase:
docker compose up -d

# Then set in .env:
VITE_SUPABASE_URL=http://localhost:54321
VITE_SUPABASE_ANON_KEY=<local-anon-key>

# Apply schema:
psql -h localhost -U postgres -f supabase/schema.sql`}</pre>
      </Section>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="glass-card rounded-xl p-4 space-y-3">
      <span className="font-display text-xs text-cockpit-muted uppercase tracking-wider block">{title}</span>
      {children}
    </div>
  );
}

function CalibRow({ label, desc, defaultA, defaultB }: any) {
  return (
    <div className="flex items-center gap-3 text-sm py-1.5 border-b border-cockpit-border/50">
      <div className="flex-1">
        <p className="text-white">{label}</p>
        <p className="text-xs text-cockpit-muted">{desc}</p>
      </div>
      <div className="flex gap-1">
        <input type="number" defaultValue={defaultA} placeholder="A"
          className="w-16 bg-cockpit-bg border border-cockpit-border rounded px-2 py-0.5 text-xs text-white font-mono focus:border-cockpit-cyan outline-none" />
        {defaultB !== '' && (
          <input type="number" defaultValue={defaultB} placeholder="B"
            className="w-16 bg-cockpit-bg border border-cockpit-border rounded px-2 py-0.5 text-xs text-white font-mono focus:border-cockpit-cyan outline-none" />
        )}
      </div>
    </div>
  );
}
