import { useState } from 'react';
import { useStore } from '@/store/useStore';
import { supabase } from '@/lib/supabase';
import { Download, FileJson, FileText } from 'lucide-react';
import { toast } from 'sonner';

const EXPORT_WINDOW = {
  ppg: 6000,
  gsr: 6000,
  fsr: 12000,
  imu: 6000,
};

function download(filename: string, content: string, mime = 'text/plain') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type: mime }));
  a.download = filename;
  a.click();
}

export default function ExportPage() {
  const { irRing, redRing, gsrRing, fsrRings, imuRings, imuCalibration, session, hrv } = useStore();
  const [exporting, setExporting] = useState<string | null>(null);

  const exportCSV = (name: string, tsArr: Float64Array, valArr: Float64Array) => {
    const rows = ['ts_us,value'];
    for (let i = 0; i < tsArr.length; i++) rows.push(`${tsArr[i]},${valArr[i]}`);
    download(`${session.driverName || 'session'}_${name}.csv`, rows.join('\n'), 'text/csv');
  };

  const exportAllCSV = () => {
    setExporting('csv');
    exportCSV('ir', irRing.ts.last(EXPORT_WINDOW.ppg), irRing.val.last(EXPORT_WINDOW.ppg));
    exportCSV('red', redRing.ts.last(EXPORT_WINDOW.ppg), redRing.val.last(EXPORT_WINDOW.ppg));
    exportCSV('gsr', gsrRing.ts.last(EXPORT_WINDOW.gsr), gsrRing.val.last(EXPORT_WINDOW.gsr));
    for (let i = 0; i < 4; i++) {
      exportCSV(`fsr_ch${i+1}`, fsrRings[i].ts.last(EXPORT_WINDOW.fsr), fsrRings[i].val.last(EXPORT_WINDOW.fsr));
    }
    const imuAxes = ['ax_g', 'ay_g', 'az_g', 'gx_dps', 'gy_dps', 'gz_dps'];
    for (let i = 0; i < imuRings.length; i++) {
      exportCSV(`imu_${imuAxes[i]}`, imuRings[i].ts.last(EXPORT_WINDOW.imu), imuRings[i].val.last(EXPORT_WINDOW.imu));
    }
    toast.success('CSV files exported');
    setExporting(null);
  };

  const exportJSON = () => {
    setExporting('json');
    const data = {
      meta: {
        session_id: session.id,
        driver_name: session.driverName,
        vehicle: session.vehicle,
        tags: session.tags,
        export_ts: new Date().toISOString(),
        sample_rates: { ppg_hz: 100, gsr_hz: 100, fsr_hz: 200, imu_hz: 100 },
        units: { ppg: '18-bit_counts', gsr: '0.1mV', fsr: '0.1mV', imu_accel: 'g', imu_gyro: 'degrees/second' },
        imu_calibration: {
          status: imuCalibration.status,
          gyro_bias_dps: imuCalibration.gyroBias,
        },
        last_hrv: hrv,
      },
      ir: Array.from(irRing.val.last(EXPORT_WINDOW.ppg)),
      ir_ts: Array.from(irRing.ts.last(EXPORT_WINDOW.ppg)),
      red: Array.from(redRing.val.last(EXPORT_WINDOW.ppg)),
      gsr: Array.from(gsrRing.val.last(EXPORT_WINDOW.gsr)),
      gsr_ts: Array.from(gsrRing.ts.last(EXPORT_WINDOW.gsr)),
      fsr: fsrRings.map(r => Array.from(r.val.last(EXPORT_WINDOW.fsr))),
      fsr_ts: Array.from(fsrRings[0].ts.last(EXPORT_WINDOW.fsr)),
      imu: imuRings.map(r => Array.from(r.val.last(EXPORT_WINDOW.imu))),
      imu_ts: Array.from(imuRings[0].ts.last(EXPORT_WINDOW.imu)),
    };
    download(`${session.driverName || 'session'}_data.json`, JSON.stringify(data, null, 2), 'application/json');
    toast.success('JSON exported');
    setExporting(null);
  };

  const exportMatlab = () => {
    // Export as Python/MATLAB compatible JSON with explicit metadata
    const meta = {
      description: 'WHEEL driver drowsiness dataset export',
      format_version: '1.0',
      session_id: session.id,
      driver: session.driverName,
      vehicle: session.vehicle,
      tags: session.tags,
      sampling: {
        ppg_ir_hz: 100,
        ppg_red_hz: 100,
        gsr_hz: 100,
        fsr_ch1_hz: 200,
        fsr_ch2_hz: 200,
        fsr_ch3_hz: 200,
        fsr_ch4_hz: 200,
        imu_hz: 100,
      },
      units: {
        ppg: '18-bit ADC counts (MAX30102)',
        gsr: '0.1mV units (EDA front-end); V = value/10000',
        fsr: '0.1mV units; V = value/10000; R_fsr = 10000*(3.3-V)/V',
        imu_acceleration: 'g (raw MPU6050 counts / 8192)',
        imu_gyroscope: 'degrees/second (raw MPU6050 counts / 65.5)',
        ts: 'microseconds (master ESP32 clock)',
        temp: 'degrees Celsius',
      },
      imu_calibration: {
        status: imuCalibration.status,
        gyro_bias_dps: imuCalibration.gyroBias,
      },
      notes: 'Filter settings applied display-only. All data is raw/unfiltered.',
    };
    const data = { meta, arrays: {
      ppg_ir: Array.from(irRing.val.last(EXPORT_WINDOW.ppg)),
      ppg_red: Array.from(redRing.val.last(EXPORT_WINDOW.ppg)),
      ppg_ts_us: Array.from(irRing.ts.last(EXPORT_WINDOW.ppg)),
      gsr: Array.from(gsrRing.val.last(EXPORT_WINDOW.gsr)),
      gsr_ts_us: Array.from(gsrRing.ts.last(EXPORT_WINDOW.gsr)),
      fsr_ch1: Array.from(fsrRings[0].val.last(EXPORT_WINDOW.fsr)),
      fsr_ch2: Array.from(fsrRings[1].val.last(EXPORT_WINDOW.fsr)),
      fsr_ch3: Array.from(fsrRings[2].val.last(EXPORT_WINDOW.fsr)),
      fsr_ch4: Array.from(fsrRings[3].val.last(EXPORT_WINDOW.fsr)),
      fsr_ts_us: Array.from(fsrRings[0].ts.last(EXPORT_WINDOW.fsr)),
      imu_ax_g: Array.from(imuRings[0].val.last(EXPORT_WINDOW.imu)),
      imu_ay_g: Array.from(imuRings[1].val.last(EXPORT_WINDOW.imu)),
      imu_az_g: Array.from(imuRings[2].val.last(EXPORT_WINDOW.imu)),
      imu_gx_dps: Array.from(imuRings[3].val.last(EXPORT_WINDOW.imu)),
      imu_gy_dps: Array.from(imuRings[4].val.last(EXPORT_WINDOW.imu)),
      imu_gz_dps: Array.from(imuRings[5].val.last(EXPORT_WINDOW.imu)),
      imu_ts_us: Array.from(imuRings[0].ts.last(EXPORT_WINDOW.imu)),
    }};
    download(`${session.driverName || 'session'}_matlab.json`, JSON.stringify(data, null, 2), 'application/json');
    toast.success('MATLAB/Python export ready');
  };

  return (
    <div className="p-4 max-w-2xl mx-auto space-y-4">
      <h1 className="font-display text-lg text-white uppercase tracking-widest">Export Data</h1>
      
      <div className="text-xs text-cockpit-muted glass-card rounded-lg p-3">
        Exporting last 60 s of buffered data · Session: <span className="font-mono text-white">{session.id ?? 'No active session'}</span>
      </div>
      
      <div className="grid grid-cols-1 gap-3">
        <ExportButton
          icon={FileText}
          label="Export as CSV"
          description="Separate timestamped CSVs for PPG, GSR, FSR, and six IMU axes"
          color="#10b981"
          onClick={exportAllCSV}
          loading={exporting === 'csv'}
        />
        <ExportButton
          icon={FileJson}
          label="Export as JSON"
          description="All streams in one JSON file with metadata"
          color="#00d4ff"
          onClick={exportJSON}
          loading={exporting === 'json'}
        />
        <ExportButton
          icon={Download}
          label="Export for MATLAB / Python"
          description="Annotated JSON with explicit sample rates, units, filter settings, firmware version"
          color="#a78bfa"
          onClick={exportMatlab}
          loading={exporting === 'matlab'}
        />
      </div>
      
      <div className="glass-card rounded-xl p-4 text-xs text-cockpit-muted space-y-1">
        <p className="font-semibold text-white">Python quick-load example:</p>
        <pre className="font-mono text-xs text-cockpit-muted whitespace-pre-wrap mt-1">{`import json, numpy as np
with open('session_matlab.json') as f: d = json.load(f)
ir = np.array(d['arrays']['ppg_ir'])
ts = np.array(d['arrays']['ppg_ts_us']) / 1e6  # → seconds
# fs = d['meta']['sampling']['ppg_ir_hz']  # 100`}</pre>
      </div>
    </div>
  );
}

function ExportButton({ icon: Icon, label, description, color, onClick, loading }: any) {
  return (
    <button
      onClick={onClick}
      disabled={loading}
      className="glass-card rounded-xl p-4 text-left flex items-center gap-4 hover:border-opacity-60 transition-all group disabled:opacity-50"
      style={{ borderColor: `${color}33` }}
    >
      <div className="w-10 h-10 rounded-lg flex items-center justify-center shrink-0" style={{ background: `${color}15` }}>
        <Icon size={20} style={{ color }} />
      </div>
      <div className="flex-1">
        <p className="font-semibold text-white text-sm">{label}</p>
        <p className="text-xs text-cockpit-muted mt-0.5">{description}</p>
      </div>
      <Download size={16} className="text-cockpit-muted group-hover:text-white transition-colors" />
    </button>
  );
}
