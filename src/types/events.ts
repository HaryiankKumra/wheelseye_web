export type TimelineEventType =
  | 'eye_closure'
  | 'state_change'
  | 'hands_off'
  | 'calibration'
  | 'manual';

export interface TimelineEvent {
  id: string;
  /** Wall-clock time in microseconds (Date.now() * 1000). */
  ts_us: number;
  type: TimelineEventType;
  label: string;
}

export const EVENT_COLORS: Record<TimelineEventType, string> = {
  eye_closure: '#ef4444',
  state_change: '#00d4ff',
  hands_off: '#f97316',
  calibration: '#10b981',
  manual: '#f59e0b',
};
