import { useEffect, useRef, useCallback, useState } from 'react';
import uPlot from 'uplot';
import { formatAxisNumber, formatElapsedSec, makeGradientFill } from '@/lib/chartUtils';

export interface UPlotSeries {
  label: string;
  stroke: string;
  fill?: boolean | string;
  width?: number;
  scale?: string;
  decimals?: number;
  unit?: string;
}

interface Props {
  data: uPlot.AlignedData;
  series: UPlotSeries[];
  height?: number;
  width?: number;
  className?: string;
  title?: string;
  subtitle?: string;
}

export function UPlotChart({
  data,
  series,
  height = 175,
  width,
  className = '',
  title,
  subtitle,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const plotRef = useRef<uPlot | null>(null);
  const dataRef = useRef<uPlot.AlignedData>(data);
  dataRef.current = data;

  const [hidden, setHidden] = useState<Record<number, boolean>>({});
  const [hoverValues, setHoverValues] = useState<(number | null)[] | null>(null);

  const getWidth = useCallback(() => {
    const el = containerRef.current;
    return Math.max(240, width ?? (el ? el.clientWidth : 600));
  }, [width]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const opts: uPlot.Options = {
      width: getWidth(),
      height,
      padding: [10, 12, 4, 4],
      cursor: {
        sync: { key: 'analytics-sensor' },
        drag: { x: false, y: false },
        points: { size: 7, width: 2 },
      },
      select: { show: false, left: 0, top: 0, width: 0, height: 0 },
      legend: { show: false },
      hooks: {
        setCursor: [
          (u) => {
            const idx = u.cursor.idx;
            if (idx === null || idx === undefined) {
              setHoverValues(null);
              return;
            }
            const vals = series.map((_, sIdx) => {
              const arr = u.data[sIdx + 1];
              const v = arr?.[idx];
              return typeof v === 'number' && Number.isFinite(v) ? v : null;
            });
            setHoverValues(vals);
          },
        ],
      },
      axes: [
        {
          stroke: '#6b7280',
          ticks: { stroke: '#1f2937', width: 1, size: 4 },
          grid: { stroke: 'rgba(31, 41, 55, 0.55)', width: 1, dash: [3, 4] },
          font: '10px JetBrains Mono',
          gap: 6,
          values: formatElapsedSec,
        },
        {
          stroke: '#6b7280',
          size: 48,
          ticks: { stroke: '#1f2937', width: 1, size: 4 },
          grid: { stroke: 'rgba(31, 41, 55, 0.55)', width: 1, dash: [3, 4] },
          font: '10px JetBrains Mono',
          gap: 6,
          values: formatAxisNumber,
        },
      ],
      series: [
        { label: 'Time' },
        ...series.map((s) => ({
          label: s.label,
          stroke: s.stroke,
          fill: s.fill === true
            ? makeGradientFill(s.stroke, 0.2)
            : typeof s.fill === 'string'
              ? s.fill
              : s.fill === undefined && series.length === 1
                ? makeGradientFill(s.stroke, 0.22)
                : undefined,
          width: s.width ?? 1.75,
          scale: s.scale ?? 'y',
          points: { show: false },
        })),
      ],
    };

    plotRef.current = new uPlot(opts, dataRef.current, el);

    const ro = new ResizeObserver(() => {
      if (plotRef.current && containerRef.current) {
        plotRef.current.setSize({ width: getWidth(), height });
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      plotRef.current?.destroy();
      plotRef.current = null;
    };
  }, [getWidth, height, series]);

  useEffect(() => {
    plotRef.current?.setData(data);
  }, [data]);

  const toggleSeries = (idx: number) => {
    const nextHidden = !hidden[idx];
    setHidden((prev) => ({ ...prev, [idx]: nextHidden }));
    plotRef.current?.setSeries(idx + 1, { show: !nextHidden });
  };

  const hasSamples = data[0] && data[0].length > 1;
  const displayValues = hoverValues ?? series.map((_, idx) => {
    const arr = data[idx + 1];
    if (!arr || arr.length === 0) return null;
    const v = arr[arr.length - 1];
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  });

  return (
    <div className={`glass-card rounded-xl overflow-hidden min-w-0 ${className}`}>
      {(title || series.length > 0) && (
        <div className="px-3.5 py-2.5 border-b border-cockpit-border flex flex-wrap items-center justify-between gap-2 bg-cockpit-surface/50">
          <div className="flex items-center gap-2 min-w-0">
            {title && (
              <span className="text-xs font-display text-gray-200 uppercase tracking-wider truncate">
                {title}
              </span>
            )}
            {subtitle && (
              <span className="text-[10px] font-mono text-cockpit-muted px-1.5 py-0.5 rounded bg-cockpit-bg border border-cockpit-border">
                {subtitle}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {series.map((s, idx) => {
              const val = displayValues[idx];
              const isHidden = !!hidden[idx];
              return (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => toggleSeries(idx)}
                  className={`flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-mono border transition-opacity ${
                    isHidden
                      ? 'opacity-40 border-cockpit-border bg-cockpit-bg/40'
                      : 'border-cockpit-border/80 bg-cockpit-bg/80 hover:border-white/20'
                  }`}
                >
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: s.stroke }} />
                  <span className="text-gray-300">{s.label}</span>
                  {val !== null && (
                    <span style={{ color: s.stroke }}>
                      {val.toFixed(s.decimals ?? 1)}{s.unit ? ` ${s.unit}` : ''}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
      <div className="relative p-2">
        <div ref={containerRef} className="w-full" />
        {!hasSamples && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <span className="text-xs font-mono text-cockpit-muted bg-cockpit-bg/80 px-3 py-1 rounded-full border border-cockpit-border">
              Waiting for samples…
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
