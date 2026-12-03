import { FatigueGauge } from '@/components/gauges/FatigueGauge';
import { InstrumentCluster } from '@/components/gauges/InstrumentCluster';
import { SteeringWheel } from '@/components/gauges/SteeringWheel';
import { LiveCharts } from '@/components/charts/LiveCharts';
import { EventTimeline } from '@/components/panels/EventTimeline';
import { LinkHealthPanel } from '@/components/panels/LinkHealthPanel';
import { ConnectPanel } from '@/components/panels/ConnectPanel';
import { useStore } from '@/store/useStore';
import type { DemoSimulator } from '@/lib/simulator';
import type { TimelineEvent } from '@/components/panels/EventTimeline';

interface Props {
  worker: Worker | null;
  sendLine: (line: string) => void;
  sim: DemoSimulator | null;
  onSimulator: (sim: DemoSimulator | null) => void;
}

const MOCK_EVENTS: TimelineEvent[] = [
  { id: '1', ts_us: Date.now() * 1000 - 30e9, type: 'hands_off', label: 'Hands off (3.2s)', color: '#ef4444' },
  { id: '2', ts_us: Date.now() * 1000 - 20e9, type: 'scr_peak', label: 'SCR peak +0.14µS', color: '#10b981' },
  { id: '3', ts_us: Date.now() * 1000 - 10e9, type: 'hrv_drop', label: 'HRV drop RMSSD<20', color: '#a78bfa' },
];

export default function LiveCockpit({ worker, sendLine, sim, onSimulator }: Props) {
  const connectionMode = useStore((s) => s.connectionMode);

  return (
    <div className="flex flex-col gap-4 p-4 h-full overflow-auto">
      {/* Top row: Gauge + Cluster + Wheel + Connect */}
      <div className="grid grid-cols-12 gap-4 min-w-0">
        {/* Fatigue gauge - hero */}
        <div className="col-span-12 lg:col-span-4 min-w-0">
          <FatigueGauge />
        </div>
        
        {/* Instrument cluster */}
        <div className="col-span-12 lg:col-span-5 flex flex-col gap-3 min-w-0">
          <InstrumentCluster />
          <SteeringWheel />
        </div>
        
        {/* Right panel: Connect + Link Health */}
        <div className="col-span-12 lg:col-span-3 flex flex-col gap-3 min-w-0">
          <ConnectPanel 
            worker={worker}
            sendLine={sendLine}
            onSimulator={onSimulator} 
            currentSim={sim} 
          />
          <LinkHealthPanel />
        </div>
      </div>
      
      {/* Charts */}
      {connectionMode !== 'disconnected' ? (
        <LiveCharts />
      ) : (
        <div className="glass-card rounded-xl p-8 flex flex-col items-center justify-center gap-3 text-cockpit-muted">
          <div className="w-16 h-16 rounded-full border-2 border-cockpit-border flex items-center justify-center">
            <span className="font-display text-2xl text-cockpit-border">W</span>
          </div>
          <p className="font-display text-sm uppercase tracking-widest">No signal — connect USB or start Demo</p>
        </div>
      )}
      
      {/* Event timeline */}
      <EventTimeline events={MOCK_EVENTS} />
    </div>
  );
}
