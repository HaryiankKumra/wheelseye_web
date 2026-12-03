import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Dot } from 'lucide-react';
import { useStore } from '@/store/useStore';
import type { Direction } from '@/lib/face';

const CELLS: Array<{ dir: Direction; icon: typeof ArrowUp; pos: string }> = [
  { dir: 'UP', icon: ArrowUp, pos: 'col-start-2 row-start-1' },
  { dir: 'LEFT', icon: ArrowLeft, pos: 'col-start-1 row-start-2' },
  { dir: 'CENTER', icon: Dot, pos: 'col-start-2 row-start-2' },
  { dir: 'RIGHT', icon: ArrowRight, pos: 'col-start-3 row-start-2' },
  { dir: 'DOWN', icon: ArrowDown, pos: 'col-start-2 row-start-3' },
];

/** Shows where the driver is looking (their own left and right). */
export function HeadDirectionPad() {
  const face = useStore((s) => s.eye.face);
  const calibrated = useStore((s) => s.eye.calibration.phase === 'done');
  const looking = face && calibrated ? face.looking : null;
  const show = (v: number, digits = 0) => `${v >= 0 ? '+' : ''}${v.toFixed(digits)}`;

  return (
    <div className="bg-cockpit-bg rounded-lg p-3 flex flex-wrap items-center gap-4">
      <div className="grid grid-cols-3 grid-rows-3 gap-1 shrink-0">
        {CELLS.map(({ dir, icon: Icon, pos }) => {
          const active = looking === dir;
          const tone = dir === 'CENTER' ? 'bg-green-500/25 text-green-400 border-green-500/50' : 'bg-purple-500/30 text-purple-200 border-purple-400/60';
          return (
            <div
              key={dir}
              aria-label={dir.toLowerCase()}
              className={`${pos} w-9 h-9 rounded-md border flex items-center justify-center ${active ? tone : 'border-cockpit-border text-cockpit-muted/60'}`}
            >
              <Icon size={dir === 'CENTER' ? 28 : 18} />
            </div>
          );
        })}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-[10px] font-display text-cockpit-muted uppercase tracking-wider">Looking</p>
        <p className="font-display text-2xl font-bold text-white">{looking ?? '—'}</p>
        {face && calibrated ? (
          <dl className="grid grid-cols-2 gap-x-4 text-[11px] font-mono text-cockpit-muted">
            <div>head turn <span className="text-white">{show(face.yaw)}°</span></div>
            <div>head tilt <span className="text-white">{show(face.pitch)}°</span></div>
            <div>eyes ↔ <span className="text-white">{show(face.gazeX, 2)}</span></div>
            <div>eyes ↕ <span className="text-white">{show(face.gazeY, 2)}</span></div>
            <div>away now <span className="text-white">{face.awayNowS.toFixed(1)} s</span></div>
            <div>away 60 s <span className="text-white">{(face.awayFrac * 100).toFixed(0)}%</span></div>
            <div>yawns <span className="text-white">{face.yawns}</span></div>
            <div>head nods <span className="text-white">{face.headNods}</span></div>
          </dl>
        ) : (
          <p className="text-[11px] text-cockpit-muted">Calibrate while looking straight ahead to set the centre.</p>
        )}
      </div>
    </div>
  );
}
