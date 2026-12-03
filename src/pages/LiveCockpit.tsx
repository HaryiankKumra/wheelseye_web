import { DriverStateCard } from '@/components/gauges/DriverStateCard';
import { InstrumentCluster } from '@/components/gauges/InstrumentCluster';
import { SteeringWheel } from '@/components/gauges/SteeringWheel';
import { LiveCharts } from '@/components/charts/LiveCharts';
import { EventTimeline } from '@/components/panels/EventTimeline';
import { LinkHealthPanel } from '@/components/panels/LinkHealthPanel';
import { ConnectPanel } from '@/components/panels/ConnectPanel';
import { EyeCameraPanel } from '@/components/panels/EyeCameraPanel';
import { RecordBar } from '@/components/panels/RecordBar';
import { useStore } from '@/store/useStore';
import type { DemoSimulator } from '@/lib/simulator';

interface Props {
  worker: Worker | null;
  sendLine: (line: string) => void;
  sim: DemoSimulator | null;
  onSimulator: (sim: DemoSimulator | null) => void;
}

export default function LiveCockpit({ worker, sendLine, sim, onSimulator }: Props) {
  const connectionMode = useStore((s) => s.connectionMode);

  return (
    <div className="flex flex-col gap-4 p-4 h-full overflow-auto">
      <RecordBar />

      {/* Verdict and camera */}
      <div className="grid grid-cols-12 gap-4 min-w-0 shrink-0">
        <div className="col-span-12 md:col-span-4 xl:col-span-3 min-w-0">
          <DriverStateCard />
        </div>
        <div className="col-span-12 md:col-span-8 xl:col-span-9 min-w-0">
          <EyeCameraPanel />
        </div>
      </div>

      {/* Body signals and device connection */}
      <div className="grid grid-cols-12 gap-4 min-w-0 shrink-0">
        <div className="col-span-12 xl:col-span-9 min-w-0">
          <InstrumentCluster />
        </div>
        <div className="col-span-12 xl:col-span-3 min-w-0">
          <ConnectPanel worker={worker} sendLine={sendLine} onSimulator={onSimulator} currentSim={sim} />
        </div>
      </div>

      <EventTimeline />

      {/* Row 2: steering wheel and link health */}
      <div className="grid grid-cols-12 gap-4 min-w-0">
        <div className="col-span-12 xl:col-span-7 min-w-0">
          <SteeringWheel />
        </div>
        <div className="col-span-12 xl:col-span-5 min-w-0">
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
          <p className="font-display text-sm uppercase tracking-widest">No sensor signal — connect USB or start Demo</p>
        </div>
      )}
    </div>
  );
}
