import { useState, useRef, useCallback } from 'react';
import { useStore } from '@/store/useStore';
import { motion, AnimatePresence } from 'framer-motion';
import { Play, Pause, Square, Tag, FileText, Mic } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { RecordBar } from '@/components/panels/RecordBar';
import { toast } from 'sonner';

const KSS_LABELS = [
  '', 'Extremely alert', 'Very alert', 'Alert', 'Rather alert', 'Neither alert nor sleepy',
  'Some signs of sleepiness', 'Sleepy, no effort to stay awake', 'Sleepy, some effort to stay awake', 'Very sleepy'
];

type EventType = 'drowsy_self' | 'yawn' | 'micro_sleep' | 'note';
const EVENT_HOTKEYS: Record<string, EventType> = { d: 'drowsy_self', y: 'yawn', m: 'micro_sleep', n: 'note' };
const EVENT_COLORS: Record<EventType, string> = {
  drowsy_self: '#f59e0b', yawn: '#a78bfa', micro_sleep: '#ef4444', note: '#10b981'
};

export default function Recording() {
  const { session, setSession } = useStore();
  const [driverName, setDriverName] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [notes, setNotes] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [manualEvents, setManualEvents] = useState<Array<{type: EventType; ts: number; note?: string}>>([]);
  const [noteText, setNoteText] = useState('');
  const [showKSS, setShowKSS] = useState(false);
  const [kssValue, setKssValue] = useState(0);
  
  const startRecording = async () => {
    setSession({ driverName, vehicle, notes, tags, startedAt: Date.now(), recording: true, paused: false });
    // Create session in Supabase
    if (supabase) {
      const { data, error } = await supabase.from('sessions').insert({
        driver_name: driverName, vehicle, notes, tags,
      }).select().single();
      if (data) setSession({ id: data.id });
      if (error) toast.error('Session DB error: ' + error.message);
    }
    toast.success('Recording started');
  };

  const addManualEvent = useCallback((type: EventType, note?: string) => {
    setManualEvents(prev => [...prev, { type, ts: Date.now(), note }]);
    toast(`Marked: ${type.replace('_', ' ')}`, { duration: 1500 });
  }, []);

  // Keyboard shortcuts
  const handleKey = useCallback((e: React.KeyboardEvent) => {
    const type = EVENT_HOTKEYS[e.key.toLowerCase()];
    if (type && session.recording && !e.defaultPrevented) {
      if (type === 'note') {
        // Show note dialog
      } else {
        addManualEvent(type);
      }
    }
  }, [session.recording, addManualEvent]);

  return (
    <div className="p-4 max-w-3xl mx-auto space-y-4" onKeyDown={handleKey} tabIndex={0}>
      <h1 className="font-display text-lg text-white uppercase tracking-widest">Session Recording</h1>
      <RecordBar />
      <p className="text-xs text-cockpit-muted">The bar above saves data to the CSV. The form below only creates an optional cloud (Supabase) session entry.</p>
      
      {/* Session metadata */}
      <div className="glass-card rounded-xl p-4 space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-xs text-cockpit-muted block mb-1">Driver Name</label>
            <input
              className="w-full bg-cockpit-bg border border-cockpit-border rounded-lg px-3 py-2 text-sm text-white focus:border-cockpit-cyan outline-none"
              value={driverName} onChange={e => setDriverName(e.target.value)}
              disabled={session.recording} placeholder="Enter driver name"
            />
          </div>
          <div>
            <label className="text-xs text-cockpit-muted block mb-1">Vehicle / Simulator</label>
            <input
              className="w-full bg-cockpit-bg border border-cockpit-border rounded-lg px-3 py-2 text-sm text-white focus:border-cockpit-cyan outline-none"
              value={vehicle} onChange={e => setVehicle(e.target.value)}
              disabled={session.recording} placeholder="e.g. Toyota Camry"
            />
          </div>
        </div>
        
        <div>
          <label className="text-xs text-cockpit-muted block mb-1">Notes</label>
          <textarea
            className="w-full bg-cockpit-bg border border-cockpit-border rounded-lg px-3 py-2 text-sm text-white focus:border-cockpit-cyan outline-none resize-none"
            value={notes} onChange={e => setNotes(e.target.value)}
            disabled={session.recording} rows={2} placeholder="Session notes..."
          />
        </div>
        
        {/* Tags */}
        <div>
          <label className="text-xs text-cockpit-muted block mb-1">Tags</label>
          <div className="flex flex-wrap gap-1.5 mb-2">
            {tags.map(tag => (
              <span key={tag} className="flex items-center gap-1 px-2 py-0.5 bg-cockpit-cyan/10 border border-cockpit-cyan/30 rounded text-xs text-cockpit-cyan">
                {tag}
                {!session.recording && (
                  <button onClick={() => setTags(t => t.filter(x => x !== tag))} className="hover:text-red-400">×</button>
                )}
              </span>
            ))}
          </div>
          {!session.recording && (
            <div className="flex gap-2">
              {['night', 'highway', 'simulator', 'urban', 'fatigue-study'].map(t => (
                <button key={t} onClick={() => setTags(prev => prev.includes(t) ? prev : [...prev, t])}
                  className="text-xs px-2 py-0.5 rounded border border-cockpit-border text-cockpit-muted hover:border-cockpit-cyan hover:text-cockpit-cyan transition-colors">
                  {t}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      
      {/* Recording controls */}
      <div className="glass-card rounded-xl p-4 flex items-center gap-3">
        {!session.recording ? (
          <button
            onClick={startRecording}
            disabled={!driverName}
            className="flex items-center gap-2 px-6 py-2.5 bg-green-500/20 border border-green-500/40 text-green-400 rounded-lg font-semibold hover:bg-green-500/30 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Play size={16} /> Start Recording
          </button>
        ) : (
          <>
            <button
              onClick={() => setSession({ paused: !session.paused })}
              className="flex items-center gap-2 px-4 py-2.5 bg-amber-500/20 border border-amber-500/40 text-amber-400 rounded-lg font-semibold hover:bg-amber-500/30"
            >
              {session.paused ? <Play size={16} /> : <Pause size={16} />}
              {session.paused ? 'Resume' : 'Pause'}
            </button>
            <button
              onClick={() => { setSession({ recording: false, paused: false }); toast.success('Recording stopped'); }}
              className="flex items-center gap-2 px-4 py-2.5 bg-red-500/20 border border-red-500/40 text-red-400 rounded-lg font-semibold hover:bg-red-500/30"
            >
              <Square size={16} /> Stop
            </button>
          </>
        )}
        
        {session.recording && (
          <div className="ml-auto flex items-center gap-2 text-sm text-cockpit-muted">
            <span className="font-display text-xs uppercase tracking-wider">Session:</span>
            <span className="font-mono text-white">{session.id?.slice(0,8) ?? '—'}</span>
          </div>
        )}
      </div>
      
      {/* Manual event markers */}
      {session.recording && (
        <div className="glass-card rounded-xl p-4 space-y-3">
          <div className="flex items-center gap-2 mb-2">
            <Tag size={14} className="text-cockpit-amber" />
            <span className="text-xs font-display text-cockpit-muted uppercase tracking-wider">Manual Event Markers</span>
            <span className="ml-auto text-xs text-cockpit-muted">keyboard shortcuts: D Y M N</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {Object.entries(EVENT_HOTKEYS).map(([key, type]) => (
              <button
                key={type}
                onClick={() => addManualEvent(type)}
                className="flex items-center gap-2 px-3 py-2 rounded-lg border text-sm font-semibold transition-all hover:scale-105"
                style={{ borderColor: `${EVENT_COLORS[type]}44`, color: EVENT_COLORS[type], background: `${EVENT_COLORS[type]}11` }}
              >
                <kbd className="text-xs opacity-60 font-mono uppercase">[{key}]</kbd>
                {type.replace('_', ' ')}
              </button>
            ))}
          </div>
          
          {/* Event log */}
          <div className="max-h-40 overflow-auto space-y-1">
            {manualEvents.slice(-20).reverse().map((ev, i) => (
              <div key={i} className="flex items-center gap-2 text-xs py-1 border-b border-cockpit-border">
                <span className="font-mono text-cockpit-muted">{new Date(ev.ts).toLocaleTimeString()}</span>
                <span className="font-semibold" style={{ color: EVENT_COLORS[ev.type] }}>{ev.type.replace('_', ' ')}</span>
                {ev.note && <span className="text-cockpit-muted">{ev.note}</span>}
              </div>
            ))}
          </div>
          
          {/* KSS */}
          <button
            onClick={() => setShowKSS(true)}
            className="text-xs text-cockpit-muted border border-cockpit-border px-3 py-1.5 rounded-lg hover:border-cockpit-cyan hover:text-cockpit-cyan transition-colors"
          >
            KSS Sleepiness Scale
          </button>
        </div>
      )}
      
      {/* KSS Modal */}
      <AnimatePresence>
        {showKSS && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/60 flex items-center justify-center z-50"
            onClick={() => setShowKSS(false)}
          >
            <motion.div
              initial={{ scale: 0.9 }} animate={{ scale: 1 }} exit={{ scale: 0.9 }}
              className="glass-card rounded-2xl p-6 max-w-sm w-full mx-4"
              onClick={e => e.stopPropagation()}
            >
              <h3 className="font-display text-sm text-white uppercase tracking-wider mb-4">Karolinska Sleepiness Scale</h3>
              <div className="space-y-1">
                {KSS_LABELS.slice(1).map((label, i) => (
                  <button
                    key={i + 1}
                    onClick={() => { setKssValue(i + 1); addManualEvent('note', `KSS=${i+1}`); setShowKSS(false); }}
                    className={`w-full text-left px-3 py-2 rounded-lg text-sm transition-all ${
                      kssValue === i + 1 ? 'bg-cockpit-cyan/20 text-cockpit-cyan' : 'text-cockpit-muted hover:bg-white/5'
                    }`}
                  >
                    <span className="font-mono font-bold mr-2">{i + 1}</span> {label}
                  </button>
                ))}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
