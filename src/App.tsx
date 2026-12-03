import { Routes, Route } from 'react-router-dom';
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { Sidebar } from '@/components/layout/Sidebar';
import { TopBar } from '@/components/layout/TopBar';
import { useStore } from '@/store/useStore';
import { useFusionLoop } from '@/hooks/useFusionLoop';
import { useAlertSounds } from '@/hooks/useAlertSounds';
import type { DemoSimulator } from '@/lib/simulator';
import type { DeviceStats, LinkHealth } from '@/types/packets';

function toLinkHealth(stats: DeviceStats, previousCount: number, elapsedSeconds: number): Partial<LinkHealth> {
  const total = stats.n + stats.lost;
  return {
    pktRate: elapsedSeconds > 0 ? Math.max(0, stats.n - previousCount) / elapsedSeconds : 0,
    lossPercent: total > 0 ? (stats.lost / total) * 100 : 0,
    rssi: stats.rssi,
    ageMss: stats.age,
    seqGaps: stats.lost,
    dropped: 0,
  };
}

const LiveCockpit = lazy(() => import('@/pages/LiveCockpit'));
const Recording = lazy(() => import('@/pages/Recording'));
const Analytics = lazy(() => import('@/pages/Analytics'));
const SignalQuality = lazy(() => import('@/pages/SignalQuality'));
const ModelPage = lazy(() => import('@/pages/ModelPage'));
const ExportPage = lazy(() => import('@/pages/ExportPage'));
const SettingsPage = lazy(() => import('@/pages/SettingsPage'));

function PageSkeleton() {
  return (
    <div className="flex-1 p-4 space-y-4">
      {[200, 150, 180].map((h, i) => (
        <div
          key={i}
          className="glass-card rounded-xl animate-pulse"
          style={{ height: h }}
        />
      ))}
    </div>
  );
}

export default function App() {
  const nightMode = useStore((s) => s.nightMode);
  const pushBatch = useStore((s) => s.pushBatch);
  const setLinkHealth = useStore((s) => s.setLinkHealth);
  const setDeviceMac = useStore((s) => s.setDeviceMac);
  const setConnectionMode = useStore((s) => s.setConnectionMode);
  const [worker, setWorker] = useState<Worker | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const [sim, setSim] = useState<DemoSimulator | null>(null);
  const lastHeartbeatRef = useRef({ ts: 0, phys: 0, fsr: 0, imu: 0 });

  useFusionLoop();
  useAlertSounds();

  const sendLine = useCallback((line: string) => {
    workerRef.current?.postMessage({ type: 'line', data: line });
  }, []);

  useEffect(() => {
    const w = new Worker(
      new URL('./workers/sensorWorker.ts', import.meta.url),
      { type: 'module' }
    );
    workerRef.current = w;
    setWorker(w);

    w.addEventListener('message', (e: MessageEvent) => {
      const { type, data } = e.data;
      if (type === 'batch') {
        pushBatch(e.data);
      } else if (type === 'boot') {
        setDeviceMac((data as { mac?: string }).mac ?? '');
        setConnectionMode('serial');
      } else if (type === 'hb') {
        const now = performance.now();
        const previous = lastHeartbeatRef.current;
        const elapsed = previous.ts > 0 ? (now - previous.ts) / 1000 : 0;
        const health = {
          phys: data?.phys ? toLinkHealth(data.phys, previous.phys, elapsed) : {},
          fsr: data?.fsr ? toLinkHealth(data.fsr, previous.fsr, elapsed) : {},
          imu: data?.imu ? toLinkHealth(data.imu, previous.imu, elapsed) : {},
        };
        lastHeartbeatRef.current = {
          ts: now,
          phys: data?.phys?.n ?? previous.phys,
          fsr: data?.fsr?.n ?? previous.fsr,
          imu: data?.imu?.n ?? previous.imu,
        };
        setLinkHealth({
          phys: health.phys,
          fsr: health.fsr,
          imu: health.imu,
        });
      }
    });

    return () => {
      w.terminate();
      if (workerRef.current === w) {
        workerRef.current = null;
      }
      setWorker(null);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keyboard shortcut: ? for help
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === '?') {
        console.info(
          'WHEEL shortcuts: D=drowsy self-report | Y=yawn | M=micro-sleep | N=note | ?=help'
        );
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  return (
    <div
      className={`flex h-screen overflow-hidden bg-cockpit-bg ${
        nightMode ? 'night-mode' : ''
      }`}
    >
      <Sidebar />
      <div className="flex flex-col flex-1 overflow-hidden">
        <TopBar />
        <main className="flex-1 overflow-auto bg-carbon">
          <Suspense fallback={<PageSkeleton />}>
            <Routes>
              <Route path="/" element={<LiveCockpit worker={worker} sendLine={sendLine} sim={sim} onSimulator={setSim} />} />
              <Route path="/recording" element={<Recording />} />
              <Route path="/analytics" element={<Analytics />} />
              <Route path="/signal" element={<SignalQuality />} />
              <Route path="/model" element={<ModelPage />} />
              <Route path="/export" element={<ExportPage />} />
              <Route path="/settings" element={<SettingsPage />} />
            </Routes>
          </Suspense>
        </main>
      </div>
    </div>
  );
}
