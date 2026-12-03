import { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';

export interface TimelineEvent {
  id: string;
  ts_us: number;
  type: 'hands_off' | 'grip_release' | 'scr_peak' | 'hrv_drop' | 'model_call' | 'manual' | 'kss';
  label: string;
  color: string;
}

const TYPE_COLORS: Record<TimelineEvent['type'], string> = {
  hands_off: '#ef4444',
  grip_release: '#f97316',
  scr_peak: '#10b981',
  hrv_drop: '#a78bfa',
  model_call: '#00d4ff',
  manual: '#f59e0b',
  kss: '#ec4899',
};

interface Props {
  events: TimelineEvent[];
  windowMs?: number;
}

export function EventTimeline({ events, windowMs = 60000 }: Props) {
  const now = Date.now() * 1000;
  const start = now - windowMs * 1000;
  
  const visible = events.filter(e => e.ts_us >= start);
  
  return (
    <div className="glass-card rounded-xl p-3">
      <div className="flex items-center gap-2 mb-2">
        <span className="text-xs font-display text-cockpit-muted uppercase tracking-wider">Event Timeline</span>
        <div className="flex gap-2 ml-auto">
          {Object.entries(TYPE_COLORS).map(([type, color]) => (
            <span key={type} className="flex items-center gap-1 text-xs text-cockpit-muted">
              <span className="w-2 h-2 rounded-full" style={{ background: color }} />
              {type.replace('_', ' ')}
            </span>
          ))}
        </div>
      </div>
      
      <div className="relative h-8 bg-cockpit-bg rounded overflow-hidden border border-cockpit-border">
        <AnimatePresence>
          {visible.map(ev => {
            const pct = ((ev.ts_us - start) / (windowMs * 1000)) * 100;
            return (
              <motion.div
                key={ev.id}
                initial={{ opacity: 0, scaleY: 0 }}
                animate={{ opacity: 1, scaleY: 1 }}
                exit={{ opacity: 0 }}
                className="absolute top-0 bottom-0 w-0.5 group"
                style={{ left: `${pct}%`, background: ev.color }}
                title={ev.label}
              >
                <div className="absolute -top-6 left-1 text-xs whitespace-nowrap bg-cockpit-card px-1 rounded opacity-0 group-hover:opacity-100 pointer-events-none z-10"
                  style={{ color: ev.color }}>
                  {ev.label}
                </div>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </div>
  );
}
