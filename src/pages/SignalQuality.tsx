import { useStore } from '@/store/useStore';
import { AlertTriangle, CheckCircle } from 'lucide-react';

export default function SignalQuality() {
  const { irRing, gsrRing, fsrRings, imuRings, imuPreviewRings, imuCalibration, linkHealth } = useStore();
  
  const ppgSamples = irRing.length;
  const gsrSamples = gsrRing.length;
  const fsrSamples = fsrRings[0].length;
  const imuLiveSamples = imuPreviewRings[0].length;
  
  // Simple SNR estimate from last 1000 samples
  const computeSNR = (vals: Float64Array) => {
    if (vals.length < 2) return 0;
    const mean = Array.from(vals).reduce((a, b) => a + b, 0) / vals.length;
    const variance = Array.from(vals).reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length;
    return mean > 0 ? 20 * Math.log10(mean / Math.sqrt(variance)) : 0;
  };
  
  const ppgVals = irRing.val.last(1000);
  const gsrVals = gsrRing.val.last(1000);
  const ppgSNR = computeSNR(ppgVals);
  const gsrSNR = computeSNR(gsrVals);
  
  // Saturation warning (18-bit max = 262143)
  const satCount = Array.from(ppgVals).filter(v => v > 260000).length;
  const satPct = ppgVals.length > 0 ? (satCount / ppgVals.length * 100) : 0;
  const ppgRate = estimateRate(irRing.ts.last(1000));
  const gsrRate = estimateRate(gsrRing.ts.last(1000));
  const fsrRate = estimateRate(fsrRings[0].ts.last(2000));
  const imuRate = estimateRate(imuPreviewRings[0].ts.last(1000));
  const fsrSignalMv = fsrRings.map(ring => average(ring.val.last(200)) / 10);
  
  return (
    <div className="p-4 max-w-4xl mx-auto space-y-4">
      <h1 className="font-display text-lg text-white uppercase tracking-widest">Signal Quality</h1>
      
      <div className="grid grid-cols-2 gap-4">
        {/* PPG */}
        <div className="glass-card rounded-xl p-4 space-y-3">
          <span className="font-display text-xs text-cockpit-muted uppercase tracking-wider block">PPG (MAX30102)</span>
          <QualityRow label="Buffer samples" value={ppgSamples.toLocaleString()} ok={ppgSamples > 100} />
          <QualityRow label="SNR estimate" value={`${ppgSNR.toFixed(1)} dB`} ok={ppgSNR > 10} />
          <QualityRow label="Saturation" value={`${satPct.toFixed(1)}%`} ok={satPct < 1} warn={satPct > 0 && satPct < 5} />
          <QualityRow label="Est. sample rate" value={ppgRate ? `${ppgRate.toFixed(0)} Hz` : '—'} ok={ppgRate >= 90 && ppgRate <= 110} />
        </div>
        
        {/* GSR */}
        <div className="glass-card rounded-xl p-4 space-y-3">
          <span className="font-display text-xs text-cockpit-muted uppercase tracking-wider block">GSR / EDA</span>
          <QualityRow label="Buffer samples" value={gsrSamples.toLocaleString()} ok={gsrSamples > 100} />
          <QualityRow label="SNR estimate" value={`${gsrSNR.toFixed(1)} dB`} ok={gsrSNR > 5} />
          <QualityRow label="Rail warning" value={gsrSamples > 0 ? 'OK' : '—'} ok={gsrSamples > 0} />
          <QualityRow label="Est. sample rate" value={gsrRate ? `${gsrRate.toFixed(0)} Hz` : '—'} ok={gsrRate >= 90 && gsrRate <= 110} />
        </div>

        {/* Grip sensors */}
        <div className="glass-card rounded-xl p-4 space-y-3">
          <span className="font-display text-xs text-cockpit-muted uppercase tracking-wider block">Grip sensors (FSR)</span>
          <QualityRow label="Buffer samples" value={fsrSamples.toLocaleString()} ok={fsrSamples > 100} />
          <QualityRow label="Est. sample rate" value={fsrRate ? `${fsrRate.toFixed(0)} Hz` : '—'} ok={fsrRate >= 180 && fsrRate <= 220} />
          <QualityRow label="Baseline" value={fsrSamples >= 20 ? 'Ready' : 'Waiting for samples'} ok={fsrSamples >= 20} />
          <div className="grid grid-cols-2 gap-2 text-[11px] text-cockpit-muted">
            {fsrSignalMv.map((value, index) => (
              <span key={index}>CH{index + 1}: <span className="font-mono text-white">{value.toFixed(0)} mV</span></span>
            ))}
          </div>
        </div>

        {/* IMU */}
        <div className="glass-card rounded-xl p-4 space-y-3">
          <span className="font-display text-xs text-cockpit-muted uppercase tracking-wider block">IMU (MPU6050)</span>
          <QualityRow label="Live preview samples" value={imuLiveSamples.toLocaleString()} ok={imuLiveSamples > 100} />
          <QualityRow label="Captured samples" value={imuRings[0].length.toLocaleString()} ok={imuRings[0].length > 100} />
          <QualityRow label="Calibration" value={imuCalibration.status} ok={imuCalibration.status === 'calibrated'} />
          <QualityRow label="Packet loss" value={`${(linkHealth.imu.lossPercent ?? 0).toFixed(2)}%`} ok={(linkHealth.imu.lossPercent ?? 0) < 1} />
          <QualityRow label="RSSI" value={`${linkHealth.imu.rssi ?? '—'} dBm`} ok={(linkHealth.imu.rssi ?? -100) > -70} />
          <QualityRow label="Est. sample rate" value={imuRate ? `${imuRate.toFixed(0)} Hz` : '—'} ok={imuRate >= 90 && imuRate <= 110} />
          {imuCalibration.error && <p role="alert" className="text-xs text-red-400">{imuCalibration.error}</p>}
        </div>
        
        {/* Link health */}
        <div className="glass-card rounded-xl p-4 space-y-3 col-span-2">
          <span className="font-display text-xs text-cockpit-muted uppercase tracking-wider block">Packet Health</span>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <p className="text-xs text-cockpit-cyan mb-2">PHYS Device (Watch)</p>
              <QualityRow label="Packet loss" value={`${(linkHealth.phys.lossPercent ?? 0).toFixed(2)}%`} ok={(linkHealth.phys.lossPercent ?? 0) < 1} />
              <QualityRow label="RSSI" value={`${linkHealth.phys.rssi ?? '—'} dBm`} ok={(linkHealth.phys.rssi ?? -100) > -70} />
            </div>
            <div>
              <p className="text-xs text-cockpit-cyan mb-2">FSR Device (Wheel)</p>
              <QualityRow label="Packet loss" value={`${(linkHealth.fsr.lossPercent ?? 0).toFixed(2)}%`} ok={(linkHealth.fsr.lossPercent ?? 0) < 1} />
              <QualityRow label="RSSI" value={`${linkHealth.fsr.rssi ?? '—'} dBm`} ok={(linkHealth.fsr.rssi ?? -100) > -70} />
            </div>
            <div>
              <p className="text-xs text-cockpit-cyan mb-2">IMU Device (Wheel)</p>
              <QualityRow label="Packet loss" value={`${(linkHealth.imu.lossPercent ?? 0).toFixed(2)}%`} ok={(linkHealth.imu.lossPercent ?? 0) < 1} />
              <QualityRow label="RSSI" value={`${linkHealth.imu.rssi ?? '—'} dBm`} ok={(linkHealth.imu.rssi ?? -100) > -70} />
            </div>
          </div>
        </div>
      </div>
      
      <div className="text-xs text-cockpit-muted p-3 glass-card rounded-lg">
        💡 FFT spectrum plots, jitter histograms, and packet-loss timeline are planned for the next iteration. 
        Use the Export page to get raw data for MATLAB/Python analysis.
      </div>
    </div>
  );
}

function estimateRate(timestamps: Float64Array): number {
  if (timestamps.length < 2) return 0;
  const elapsedSeconds = (timestamps[timestamps.length - 1] - timestamps[0]) / 1_000_000;
  return elapsedSeconds > 0 ? (timestamps.length - 1) / elapsedSeconds : 0;
}

function average(values: Float64Array): number {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function QualityRow({ label, value, ok, warn }: { label: string; value: string; ok: boolean; warn?: boolean }) {
  return (
    <div className="flex justify-between items-center text-xs py-1 border-b border-cockpit-border/50">
      <span className="text-cockpit-muted">{label}</span>
      <div className="flex items-center gap-1.5">
        <span className="font-mono" style={{ color: !ok && !warn ? '#ef4444' : warn ? '#f59e0b' : '#10b981' }}>{value}</span>
        {ok ? <CheckCircle size={10} className="text-green-500" /> : warn ? <AlertTriangle size={10} className="text-amber-500" /> : <AlertTriangle size={10} className="text-red-500" />}
      </div>
    </div>
  );
}
