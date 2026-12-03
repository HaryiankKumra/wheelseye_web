import { useState } from 'react';
import { motion } from 'framer-motion';
import { Usb, Play, AlertCircle, Chrome } from 'lucide-react';
import { SerialManager } from '@/lib/serial';
import { DemoSimulator } from '@/lib/simulator';
import { useStore } from '@/store/useStore';

interface Props {
  worker: Worker | null;
  sendLine: (line: string) => void;
  onSimulator: (sim: DemoSimulator | null) => void;
  currentSim: DemoSimulator | null;
}

let activeSerialManager: SerialManager | null = null;

export function ConnectPanel({ worker, sendLine, onSimulator, currentSim }: Props) {
  const connectionMode = useStore((s) => s.connectionMode);
  const serialStatus = useStore((s) => s.serialStatus);
  const setConnectionMode = useStore((s) => s.setConnectionMode);
  const setSerialStatus = useStore((s) => s.setSerialStatus);
  const setDeviceMac = useStore((s) => s.setDeviceMac);
  const [, setHandleTick] = useState(0);
  const serialSupported = SerialManager.isSupported();

  const connectSerial = async () => {
    if (connectionMode === 'serial') {
      await activeSerialManager?.disconnect();
      activeSerialManager = null;
      setHandleTick((t) => t + 1);
      setConnectionMode('disconnected');
      return;
    }
    const mgr = new SerialManager({
      onLine: (line) => sendLine(line),
      onStatus: (status, error) => {
        setConnectionMode(status === 'connected' ? 'serial' : 'disconnected');
        setSerialStatus(error ?? status);
      },
      onBoot: (mac) => setDeviceMac(mac),
    });
    activeSerialManager = mgr;
    setHandleTick((t) => t + 1);
    await mgr.connect();
  };

  const toggleDemo = () => {
    if (currentSim) {
      currentSim.stop();
      onSimulator(null);
      setConnectionMode('disconnected');
    } else {
      const sim = new DemoSimulator((line) => {
        if (worker) sendLine(line);
        else sendLine(line);
      });
      sim.start();
      onSimulator(sim);
      setConnectionMode('demo');
    }
  };

  return (
    <div className="glass-card rounded-xl p-4 space-y-3">
      <span className="text-xs font-display text-cockpit-muted uppercase tracking-wider block">Device Connection</span>
      
      {!serialSupported && (
        <div className="flex items-start gap-2 p-3 bg-amber-500/10 border border-amber-500/30 rounded-lg text-xs text-amber-400">
          <AlertCircle size={14} className="mt-0.5 shrink-0" />
          <div>
            <p className="font-semibold">Web Serial API not supported</p>
            <p>Use Chrome or Edge (version 89+) over HTTPS or localhost.</p>
          </div>
        </div>
      )}
      
      <button
        onClick={connectSerial}
        disabled={!serialSupported}
        className={`w-full flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-semibold transition-all ${
          connectionMode === 'serial'
            ? 'bg-red-500/20 border border-red-500/40 text-red-400 hover:bg-red-500/30'
            : 'bg-cockpit-cyan/10 border border-cockpit-cyan/30 text-cockpit-cyan hover:bg-cockpit-cyan/20 disabled:opacity-40 disabled:cursor-not-allowed'
        }`}
      >
        <Usb size={16} />
        {connectionMode === 'serial' ? 'Disconnect USB' : 'Connect USB Device'}
      </button>
      
      <button
        onClick={toggleDemo}
        disabled={connectionMode === 'serial'}
        className={`w-full flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-semibold transition-all ${
          connectionMode === 'demo'
            ? 'bg-amber-500/20 border border-amber-500/40 text-amber-400 hover:bg-amber-500/30'
            : 'bg-cockpit-border/50 border border-cockpit-border text-cockpit-muted hover:text-white hover:border-white/20 disabled:opacity-40'
        }`}
      >
        <Play size={16} />
        {connectionMode === 'demo' ? 'Stop Demo' : 'Start Demo Mode'}
      </button>
      
      {serialStatus && (
        <p className="text-xs text-cockpit-muted text-center">{serialStatus}</p>
      )}
    </div>
  );
}
