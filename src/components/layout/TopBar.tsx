import { useStore } from '@/store/useStore';
import { Wifi, WifiOff, Circle, AlertTriangle, Camera, Cpu } from 'lucide-react';
import { useState, useEffect, type ReactNode } from 'react';
import { intervalToDuration } from 'date-fns';

export function TopBar() {
  const session = useStore((s) => s.session);
  const connectionMode = useStore((s) => s.connectionMode);
  const deviceMac = useStore((s) => s.deviceMac);
  const linkHealth = useStore((s) => s.linkHealth);
  const fatigueLabel = useStore((s) => s.fatigue.label);
  const [elapsed, setElapsed] = useState('00:00:00');
  const cameraOn = useStore((s) => s.eye.camera === 'on');
  const eyeCalibrated = useStore((s) => s.eye.calibration.phase === 'done');
  const modelOnline = useStore((s) => s.modelServer.online);

  useEffect(() => {
    if (!session.startedAt || !session.recording) return;
    const id = setInterval(() => {
      const dur = intervalToDuration({ start: session.startedAt!, end: Date.now() });
      setElapsed(
        [dur.hours ?? 0, dur.minutes ?? 0, dur.seconds ?? 0]
          .map(v => String(v).padStart(2, '0'))
          .join(':')
      );
    }, 1000);
    return () => clearInterval(id);
  }, [session.startedAt, session.recording]);

  const statusColor = fatigueLabel === 'CRITICAL' ? 'bg-red-500' 
    : fatigueLabel === 'DROWSY' ? 'bg-amber-500'
    : fatigueLabel === 'MILD_FATIGUE' ? 'bg-yellow-500'
    : fatigueLabel === 'NO_DATA' ? 'bg-gray-600'
    : fatigueLabel === 'DISTRACTED' ? 'bg-purple-400'
    : 'bg-green-500';

  return (
    <header className="h-12 bg-cockpit-surface border-b border-cockpit-border flex items-center px-4 gap-4 z-20">
      {/* LED status strip */}
      <div className={`w-2 h-2 rounded-full ${statusColor} shadow-lg`} />
      
      {/* Driver */}
      <span className="font-display text-xs text-cockpit-muted uppercase tracking-widest">
        {session.driverName || 'No Driver'}
      </span>
      
      {/* Timer */}
      {session.recording && (
        <div className="flex items-center gap-1.5">
          <Circle size={8} className="text-red-500 rec-dot fill-red-500" />
          <span className="font-mono text-sm text-white tabular-nums">{elapsed}</span>
        </div>
      )}
      
      <div className="flex-1" />
      
      {/* Camera + model server status */}
      <StatusChip
        icon={<Camera size={12} />}
        label={cameraOn ? (eyeCalibrated ? 'Camera' : 'Camera · uncalibrated') : 'Camera off'}
        tone={cameraOn ? (eyeCalibrated ? 'ok' : 'warn') : 'off'}
      />
      <StatusChip icon={<Cpu size={12} />} label={modelOnline ? 'Model server' : 'Model offline'} tone={modelOnline ? 'ok' : 'off'} />

      {/* Link health chips */}
      <div className="flex gap-2">
        <LinkChip label="PHYS" data={linkHealth.phys} />
        <LinkChip label="FSR" data={linkHealth.fsr} />
        <LinkChip label="IMU" data={linkHealth.imu} />
      </div>
      
      {/* Connection chip */}
      <ConnectionChip mode={connectionMode} mac={deviceMac} />
    </header>
  );
}

function StatusChip({ icon, label, tone }: { icon: ReactNode; label: string; tone: 'ok' | 'warn' | 'off' }) {
  const cls =
    tone === 'ok'
      ? 'text-green-400 border-green-500/30 bg-green-500/5'
      : tone === 'warn'
        ? 'text-amber-400 border-amber-500/30 bg-amber-500/5'
        : 'text-cockpit-muted border-cockpit-border';
  return (
    <div className={`hidden md:flex items-center gap-1.5 text-xs px-2 py-0.5 rounded border ${cls}`}>
      {icon}
      <span>{label}</span>
    </div>
  );
}

function LinkChip({ label, data }: { label: string; data: any }) {
  const loss = data.lossPercent ?? 0;
  const color = loss > 5 ? 'text-red-400' : loss > 1 ? 'text-amber-400' : 'text-green-400';
  return (
    <div className={`flex items-center gap-1 text-xs font-mono px-2 py-0.5 rounded bg-cockpit-card border border-cockpit-border ${color}`}>
      <span>{label}</span>
      <span>{loss.toFixed(1)}%</span>
      {data.rssi && <span>{data.rssi}dB</span>}
    </div>
  );
}

function ConnectionChip({ mode, mac }: { mode: string; mac: string }) {
  if (mode === 'disconnected') {
    return (
      <div className="flex items-center gap-1.5 text-xs text-cockpit-muted px-2 py-1 rounded border border-cockpit-border">
        <WifiOff size={12} />
        <span>Disconnected</span>
      </div>
    );
  }
  if (mode === 'demo') {
    return (
      <div className="flex items-center gap-1.5 text-xs text-cockpit-amber px-2 py-1 rounded border border-cockpit-amber/30 bg-cockpit-amber/5">
        <AlertTriangle size={12} />
        <span>DEMO</span>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-1.5 text-xs text-cockpit-cyan px-2 py-1 rounded border border-cockpit-cyan/30 bg-cockpit-cyan/5">
      <Wifi size={12} />
      <span>USB {mac ? `· ${mac.slice(-5)}` : ''}</span>
    </div>
  );
}
