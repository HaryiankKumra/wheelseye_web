import { useEffect, useState } from 'react';
import { Circle, Download, Square } from 'lucide-react';
import { toast } from 'sonner';
import { useStore } from '@/store/useStore';
import { CSV_URL } from '@/lib/model';
import type { GroundTruth } from '@/types/assessment';

const LABELS: Array<{ value: GroundTruth; text: string; active: string }> = [
  { value: null, text: 'No label', active: 'bg-white/10 text-white' },
  { value: 'alert', text: 'Alert', active: 'bg-green-500/20 text-green-400' },
  { value: 'drowsy', text: 'Drowsy', active: 'bg-amber-500/20 text-amber-400' },
  { value: 'distracted', text: 'Distracted', active: 'bg-purple-500/20 text-purple-300' },
];

/** Start / stop recording. Every recording goes into the same CSV on the model server. */
export function RecordBar() {
  const recording = useStore((s) => s.recording);
  const label = useStore((s) => s.groundTruth);
  const server = useStore((s) => s.modelServer);
  const startRecording = useStore((s) => s.startRecording);
  const stopRecording = useStore((s) => s.stopRecording);
  const setGroundTruth = useStore((s) => s.setGroundTruth);
  const [name, setName] = useState('');
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!recording.active) return;
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [recording.active]);

  const seconds = recording.active ? Math.max(0, Math.floor((now - recording.startedAt) / 1000)) : 0;
  const clock = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  const stalled = recording.active && (!server.online || seconds - recording.rows > 5);

  return (
    <div className={`glass-card rounded-xl px-4 py-3 flex flex-wrap items-center gap-3 ${recording.active ? 'border-red-500/50' : ''}`}>
      {recording.active ? (
        <button
          onClick={() => {
            stopRecording();
            toast.success(`Saved ${recording.rows} rows to wheel_data.csv`);
          }}
          className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold bg-red-500/20 border border-red-500/50 text-red-400 hover:bg-red-500/30"
        >
          <Square size={14} className="fill-current" /> Stop
        </button>
      ) : (
        <button
          onClick={() => {
            setNow(Date.now());
            startRecording(name.trim() || 'session');
          }}
          disabled={!server.online}
          title={server.online ? 'Record all sensor and face values' : 'Start the model server first'}
          className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold bg-red-500/10 border border-red-500/40 text-red-400 hover:bg-red-500/20 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <Circle size={14} className="fill-current" /> Record
        </button>
      )}

      <input
        value={recording.active ? recording.name : name}
        onChange={(e) => setName(e.target.value)}
        disabled={recording.active}
        maxLength={60}
        placeholder="Driver / session name"
        className="bg-cockpit-bg border border-cockpit-border rounded-lg px-3 py-2 text-sm text-white w-52 outline-none focus:border-cockpit-cyan disabled:opacity-60"
      />

      <div className="flex items-center gap-1 rounded-lg border border-cockpit-border p-1" role="group" aria-label="Driver state label">
        {LABELS.map((l) => (
          <button
            key={l.text}
            onClick={() => setGroundTruth(l.value)}
            aria-pressed={label === l.value}
            className={`px-2.5 py-1 rounded text-xs font-semibold ${label === l.value ? l.active : 'text-cockpit-muted hover:text-white'}`}
          >
            {l.text}
          </button>
        ))}
      </div>

      <div className="ml-auto flex flex-wrap items-center gap-3 text-xs font-mono">
        {recording.active && (
          <span className="flex items-center gap-1.5 text-white">
            <Circle size={8} className="rec-dot text-red-500 fill-red-500" />
            {clock} · {recording.rows} rows
          </span>
        )}
        {stalled && <span className="text-amber-400">not saving: check model server</span>}
        <span className="text-cockpit-muted">{server.online ? `${server.csvRows.toLocaleString()} rows in file` : 'model server offline'}</span>
        <a
          href={server.online && server.csvRows > 0 ? CSV_URL : undefined}
          aria-disabled={!(server.online && server.csvRows > 0)}
          className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-cockpit-cyan/30 bg-cockpit-cyan/10 text-cockpit-cyan font-semibold aria-disabled:opacity-40 aria-disabled:cursor-not-allowed"
        >
          <Download size={13} /> Download CSV
        </a>
      </div>
    </div>
  );
}
