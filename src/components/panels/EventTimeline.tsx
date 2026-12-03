import { useEffect, useState } from 'react';
import { useStore } from '@/store/useStore';
import { EVENT_COLORS, type TimelineEventType } from '@/types/events';

const LEGEND: Array<[TimelineEventType, string]> = [
  ['eye_closure', 'long eye closure'],
  ['state_change', 'state change'],
  ['calibration', 'calibration'],
];

interface Props {
  windowMs?: number;
}

/** Live strip of detected events (newest on the right) plus the most recent entries. */
export function EventTimeline({ windowMs = 120_000 }: Props) {
  const events = useStore((s) => s.events);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const startUs = (now - windowMs) * 1000;
  const visible = events.filter((e) => e.ts_us >= startUs);
  const recent = events.slice(-4).reverse();

  return (
    <div className="glass-card rounded-xl p-3">
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <span className="text-xs font-display text-cockpit-muted uppercase tracking-wider">
          Event Timeline · last {Math.round(windowMs / 60_000)} min
        </span>
        <div className="flex flex-wrap gap-3 ml-auto">
          {LEGEND.map(([type, label]) => (
            <span key={type} className="flex items-center gap-1 text-xs text-cockpit-muted">
              <span className="w-2 h-2 rounded-full" style={{ background: EVENT_COLORS[type] }} />
              {label}
            </span>
          ))}
        </div>
      </div>

      <div className="relative h-8 bg-cockpit-bg rounded overflow-hidden border border-cockpit-border">
        {visible.map((ev) => (
          <div
            key={ev.id}
            className="absolute top-0 bottom-0 w-0.5"
            style={{ left: `${((ev.ts_us - startUs) / (windowMs * 1000)) * 100}%`, background: EVENT_COLORS[ev.type] }}
            title={`${new Date(ev.ts_us / 1000).toLocaleTimeString()} · ${ev.label}`}
          />
        ))}
        {visible.length === 0 && (
          <span className="absolute inset-0 flex items-center justify-center text-[11px] text-cockpit-muted">
            No events yet
          </span>
        )}
      </div>

      {recent.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs font-mono">
          {recent.map((ev) => (
            <li key={ev.id} className="flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full" style={{ background: EVENT_COLORS[ev.type] }} />
              <span className="text-cockpit-muted">{new Date(ev.ts_us / 1000).toLocaleTimeString()}</span>
              <span style={{ color: EVENT_COLORS[ev.type] }}>{ev.label}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
