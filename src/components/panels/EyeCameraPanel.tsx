import { useEffect, useRef, useState } from 'react';
import { Camera, CameraOff, Eye, RotateCcw, ScanFace } from 'lucide-react';
import { useStore } from '@/store/useStore';
import {
  applySavedCalibration,
  clearEyeCalibration,
  getLatestLandmarks,
  getSavedCalibration,
  getStream,
  startCamera,
  startEyeCalibration,
  stopCamera,
} from '@/lib/eyeCamera';
import { LEFT_EYE_IDX, RIGHT_EYE_IDX } from '@/lib/eye';
import { HeadDirectionPad } from '@/components/panels/HeadDirectionPad';

function Metric({ label, value, unit, warn, hint }: { label: string; value: string; unit?: string; warn?: boolean; hint: string }) {
  return (
    <div className="bg-cockpit-bg rounded-lg px-2.5 py-2 min-w-0" title={hint}>
      <div className="text-[10px] font-display text-cockpit-muted uppercase tracking-wider truncate">{label}</div>
      <div className="flex items-baseline gap-1">
        <span className={`font-display text-lg font-bold tabular-nums ${warn ? 'text-amber-400' : 'text-white'}`}>{value}</span>
        {unit && <span className="text-[10px] text-cockpit-muted">{unit}</span>}
      </div>
    </div>
  );
}

export function EyeCameraPanel() {
  const camera = useStore((s) => s.eye.camera);
  const error = useStore((s) => s.eye.error);
  const fps = useStore((s) => s.eye.fps);
  const calibration = useStore((s) => s.eye.calibration);
  const features = useStore((s) => s.eye.features);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hasSaved, setHasSaved] = useState(() => getSavedCalibration() !== null);

  const on = camera === 'on';
  const calibrating = calibration.phase === 'open' || calibration.phase === 'closed';
  const calibrated = calibration.phase === 'done';

  // Show the shared stream and draw the eye outline over it.
  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!on || !video || !canvas) return;
    video.srcObject = getStream();
    video.play().catch(() => undefined);

    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const ctx = canvas.getContext('2d');
      if (!ctx || !video.videoWidth) return;
      if (canvas.width !== video.videoWidth) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const lm = getLatestLandmarks();
      if (!lm) return;
      const eyeState = useStore.getState().eye;
      const closed = (eyeState.features?.closedNowMs ?? 0) > 0;
      ctx.strokeStyle = closed ? '#ef4444' : '#00d4ff';
      ctx.fillStyle = ctx.strokeStyle;
      ctx.lineWidth = 2;
      for (const idx of [LEFT_EYE_IDX, RIGHT_EYE_IDX]) {
        ctx.beginPath();
        idx.forEach((i, k) => {
          const x = lm[i].x * canvas.width;
          const y = lm[i].y * canvas.height;
          if (k === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.closePath();
        ctx.stroke();
        for (const i of idx) {
          ctx.beginPath();
          ctx.arc(lm[i].x * canvas.width, lm[i].y * canvas.height, 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      video.srcObject = null;
    };
  }, [on]);

  useEffect(() => {
    if (calibrated) setHasSaved(true);
  }, [calibrated]);

  const f = features;
  const faceOk = Boolean(f?.faceDetected);
  const ratesReady = Boolean(f && f.calibrated && f.windowS >= 10);
  const dash = '—';

  let prompt: { text: string; tone: string } | null = null;
  if (calibration.phase === 'open') {
    prompt = { text: 'Look straight ahead with eyes OPEN', tone: 'text-cockpit-cyan' };
  } else if (calibration.phase === 'closed') {
    prompt = { text: 'CLOSE your eyes until the double beep', tone: 'text-amber-400' };
  } else if (on && !faceOk) {
    prompt = { text: 'No face detected', tone: 'text-red-400' };
  }

  return (
    <div className="glass-card rounded-xl p-4 flex flex-col gap-3 h-full">
      <div className="flex items-center gap-2">
        <Eye size={14} className="text-cockpit-cyan" />
        <span className="text-xs font-display text-cockpit-muted uppercase tracking-wider">Face Camera</span>
        <div className="ml-auto flex items-center gap-2 text-[11px] font-mono">
          {on && <span className="text-cockpit-muted">{fps.toFixed(0)} fps</span>}
          <span
            className={`px-2 py-0.5 rounded border ${
              calibrated
                ? 'text-green-400 border-green-500/30 bg-green-500/5'
                : 'text-cockpit-muted border-cockpit-border'
            }`}
          >
            {calibrated ? 'calibrated' : calibrating ? 'calibrating…' : 'not calibrated'}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {/* Preview */}
        <div className="relative aspect-[4/3] rounded-lg overflow-hidden bg-black border border-cockpit-border">
          {on ? (
            <>
              <video ref={videoRef} muted playsInline className="absolute inset-0 w-full h-full object-cover -scale-x-100" />
              <canvas ref={canvasRef} className="absolute inset-0 w-full h-full object-cover -scale-x-100" />
            </>
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-cockpit-muted px-4 text-center">
              <ScanFace size={32} className="text-cockpit-border" />
              <p className="text-xs">
                {camera === 'starting'
                  ? 'Starting camera and loading face model…'
                  : 'Camera is off. Video is processed in this browser and never uploaded.'}
              </p>
            </div>
          )}
          {prompt && (
            <div className={`absolute inset-x-0 bottom-0 bg-black/75 px-2 py-1.5 text-xs font-semibold text-center ${prompt.tone}`}>
              {prompt.text}
            </div>
          )}
          {calibrating && (
            <div className="absolute inset-x-0 top-0 h-1 bg-cockpit-border">
              <div
                className="h-full bg-cockpit-cyan transition-[width] duration-150"
                style={{ width: `${Math.round(calibration.progress * 100)}%` }}
              />
            </div>
          )}
        </div>

        {/* Direction + eye metrics */}
        <div className="flex flex-col gap-3">
          <HeadDirectionPad />
          <div className="grid grid-cols-3 gap-2 content-start">
          <Metric
            label="Eye ratio"
            value={on && faceOk ? f!.ear.toFixed(3) : dash}
            hint="Eye Aspect Ratio (EAR): eyelid opening divided by eye width, averaged over both eyes."
          />
          <Metric
            label="Openness"
            value={calibrated && faceOk ? (Math.min(1, f!.openness) * 100).toFixed(0) : dash}
            unit="%"
            warn={calibrated && faceOk && f!.openness < 0.3}
            hint="Where the current eye ratio sits between your calibrated closed (0 %) and open (100 %) values."
          />
          <Metric
            label="Blink rate"
            value={ratesReady ? f!.blinkRate.toFixed(0) : dash}
            unit="/min"
            warn={ratesReady && f!.blinkRate > 30}
            hint="Eye closures per minute over the last 60 s of face-visible time."
          />
          <Metric
            label="PERCLOS"
            value={ratesReady ? (f!.perclos * 100).toFixed(1) : dash}
            unit="%"
            warn={ratesReady && f!.perclos > 0.15}
            hint="Share of the last 60 s with eyes at least 80 % closed."
          />
          <Metric
            label="Avg closure"
            value={calibrated && f && f.meanClosureMs > 0 ? f.meanClosureMs.toFixed(0) : dash}
            unit="ms"
            warn={Boolean(calibrated && f && f.meanClosureMs > 400)}
            hint="Mean duration of eye closures in the last 60 s."
          />
          <Metric
            label="Closed now"
            value={calibrated && f ? (f.closedNowMs / 1000).toFixed(1) : dash}
            unit="s"
            warn={Boolean(f && f.closedNowMs >= 800)}
            hint="How long the eyes have been continuously closed right now."
          />
          <div className="col-span-3 text-[11px] text-cockpit-muted leading-snug">
            {calibrated ? (
              <>
                Open {calibration.earOpen.toFixed(3)} · closed {calibration.earClosed.toFixed(3)} ·{' '}
                {f ? `${f.totalBlinks} blinks, ${f.longClosures} long closures` : ''}
                {f && !ratesReady ? ` · rates in ${Math.max(0, Math.ceil(10 - f.windowS))} s` : ''}
              </>
            ) : (
              'Calibrate to turn the raw eye ratio into openness, blink and PERCLOS values for this driver.'
            )}
          </div>
          </div>
        </div>
      </div>

      {(error || calibration.error) && (
        <p className="text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2">
          {error ?? calibration.error}
        </p>
      )}

      <div className="flex flex-wrap gap-2 mt-auto">
        <button
          onClick={() => (on ? stopCamera() : startCamera())}
          disabled={camera === 'starting'}
          className={`flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-semibold transition-all disabled:opacity-40 ${
            on
              ? 'bg-red-500/20 border border-red-500/40 text-red-400 hover:bg-red-500/30'
              : 'bg-cockpit-cyan/10 border border-cockpit-cyan/30 text-cockpit-cyan hover:bg-cockpit-cyan/20'
          }`}
        >
          {on ? <CameraOff size={15} /> : <Camera size={15} />}
          {on ? 'Stop camera' : camera === 'starting' ? 'Starting…' : 'Start camera'}
        </button>
        <button
          onClick={startEyeCalibration}
          disabled={!on || calibrating || !faceOk}
          title="About 8 seconds: eyes open, then eyes closed until the double beep"
          className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-semibold bg-cockpit-border/50 border border-cockpit-border text-white hover:border-white/20 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <RotateCcw size={15} />
          {calibrated ? 'Recalibrate' : 'Calibrate eyes'}
        </button>
        {on && !calibrated && !calibrating && hasSaved && (
          <button
            onClick={() => applySavedCalibration()}
            title="Only valid for the same driver and camera position"
            className="px-3 py-2 rounded-lg text-sm text-cockpit-muted border border-cockpit-border hover:text-white hover:border-white/20 transition-all"
          >
            Use last calibration
          </button>
        )}
        {calibrated && (
          <button
            onClick={() => {
              clearEyeCalibration();
              setHasSaved(false);
            }}
            className="px-3 py-2 rounded-lg text-sm text-cockpit-muted border border-cockpit-border hover:text-white hover:border-white/20 transition-all"
          >
            Clear
          </button>
        )}
      </div>
    </div>
  );
}
