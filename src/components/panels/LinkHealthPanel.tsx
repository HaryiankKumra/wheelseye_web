import { useStore } from '@/store/useStore';
import { Signal, Wifi } from 'lucide-react';

export function LinkHealthPanel() {
  const linkHealth = useStore((s) => s.linkHealth);
  
  return (
    <div className="glass-card rounded-xl p-4">
      <div className="flex items-center gap-2 mb-3">
        <Signal size={14} className="text-cockpit-cyan" />
        <span className="text-xs font-display text-cockpit-muted uppercase tracking-wider">Link Health</span>
      </div>
      
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <DeviceHealth label="PHYS (Watch)" data={linkHealth.phys} />
        <DeviceHealth label="FSR (Wheel)" data={linkHealth.fsr} />
        <DeviceHealth label="IMU (Wheel)" data={linkHealth.imu} />
      </div>
    </div>
  );
}

function DeviceHealth({ label, data }: { label: string; data: any }) {
  const lossOk = (data.lossPercent ?? 0) < 1;
  const rssiOk = (data.rssi ?? -100) > -70;
  
  return (
    <div className="bg-cockpit-bg rounded-lg p-3 space-y-1.5">
      <span className="text-xs font-display text-cockpit-cyan">{label}</span>
      <Row label="Packet Rate" value={`${(data.pktRate ?? 0).toFixed(1)} /s`} ok />
      <Row label="Packet Loss" value={`${(data.lossPercent ?? 0).toFixed(2)}%`} ok={lossOk} />
      <Row label="RSSI" value={`${data.rssi ?? '—'} dBm`} ok={rssiOk} />
      <Row label="Age" value={`${data.ageMss ?? '—'} ms`} ok />
      <Row label="Seq Gaps" value={String(data.seqGaps ?? 0)} ok={(data.seqGaps ?? 0) === 0} />
    </div>
  );
}

function Row({ label, value, ok }: { label: string; value: string; ok: boolean }) {
  return (
    <div className="flex justify-between text-xs">
      <span className="text-cockpit-muted">{label}</span>
      <span className={ok ? 'text-green-400' : 'text-red-400'} style={{ fontFamily: 'monospace' }}>{value}</span>
    </div>
  );
}
