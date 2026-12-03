/**
 * Camera + face-landmark service (singleton).
 *
 * Owns the webcam stream and the MediaPipe face landmarker so tracking keeps
 * running while the user moves between pages. Video frames are processed in
 * the browser only; nothing but the derived eye numbers leaves this module.
 */
import type { FaceLandmarker } from '@mediapipe/tasks-vision';
import { EyeTracker, earFromLandmarks, type Pt } from '@/lib/eye';
import { FACE_CONFIG, FaceTracker, gaze, headPose, neutralFrom, NO_NEUTRAL, type FaceFeatures, type FaceRaw } from '@/lib/face';
import { useStore } from '@/store/useStore';
import { beep } from '@/lib/sound';

const LOCAL_BASE = '/mediapipe';
const HOSTED_MODEL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
const PUBLISH_INTERVAL_MS = 150;
const CALIB_STORAGE_KEY = 'wheel.eyeCalibration.v1';

const tracker = new EyeTracker();
const faceTracker = new FaceTracker();
let neutralSamples: FaceRaw[] = [];
let faceFeatures: FaceFeatures | null = null;
let earPair = { left: 0, right: 0 };
let landmarker: FaceLandmarker | null = null;
let stream: MediaStream | null = null;
let video: HTMLVideoElement | null = null;
let rafId = 0;
let running = false;
let lastVideoTime = -1;
let lastPublish = 0;
let frameCount = 0;
let fpsWindowStart = 0;
let fps = 0;
let latestLandmarks: Pt[] | null = null;
let lastPhase = tracker.calibration.phase;

export const getStream = () => stream;
export const getLatestLandmarks = () => latestLandmarks;

async function localModelAvailable(): Promise<boolean> {
  try {
    const res = await fetch(`${LOCAL_BASE}/face_landmarker.task`, { method: 'HEAD' });
    // Vite's dev server answers missing files with index.html, so check the type too.
    return res.ok && !(res.headers.get('content-type') ?? '').includes('text/html');
  } catch {
    return false;
  }
}

async function loadLandmarker(): Promise<FaceLandmarker> {
  const { FaceLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision');
  const fileset = await FilesetResolver.forVisionTasks(`${LOCAL_BASE}/wasm`);
  const modelAssetPath = (await localModelAvailable()) ? `${LOCAL_BASE}/face_landmarker.task` : HOSTED_MODEL;
  const create = (delegate: 'GPU' | 'CPU') =>
    FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath, delegate },
      runningMode: 'VIDEO',
      numFaces: 1,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
    });
  try {
    return await create('GPU');
  } catch {
    return create('CPU');
  }
}

function publish(now: number, force = false) {
  if (!force && now - lastPublish < PUBLISH_INTERVAL_MS) return;
  lastPublish = now;
  useStore.getState().setEye({ features: tracker.features, face: faceFeatures, ears: earPair, calibration: tracker.calibration, fps });
}

function onCalibrationPhaseChange() {
  const { phase, earOpen, earClosed } = tracker.calibration;
  if (phase === lastPhase) return;
  lastPhase = phase;
  if (phase === 'closed') {
    // The eyes-open phase doubles as the "looking straight ahead" reference.
    faceTracker.neutral = neutralFrom(neutralSamples);
    faceTracker.reset();
    beep(1);
  } else if (phase === 'done') {
    beep(2, 1175);
    try {
      localStorage.setItem(CALIB_STORAGE_KEY, JSON.stringify({ earOpen, earClosed, neutral: faceTracker.neutral, savedAt: Date.now() }));
    } catch {
      // Storage may be unavailable; calibration still applies to this session.
    }
    useStore.getState().addEvent({ ts_us: Date.now() * 1000, type: 'calibration', label: 'Eye calibration complete' });
  } else if (phase === 'error') {
    beep(3, 330);
  }
}

function loop() {
  if (!running || !video || !landmarker) return;
  rafId = requestAnimationFrame(loop);
  if (video.readyState < 2 || video.currentTime === lastVideoTime) return;
  lastVideoTime = video.currentTime;

  const now = performance.now();
  let ear: number | null = null;
  let raw: FaceRaw | null = null;
  try {
    const result = landmarker.detectForVideo(video, now);
    const face = result.faceLandmarks?.[0] ?? null;
    latestLandmarks = face;
    if (face) {
      const ears = earFromLandmarks(face, video.videoWidth, video.videoHeight);
      ear = ears?.mean ?? null;
      earPair = ears ? { left: ears.left, right: ears.right } : { left: 0, right: 0 };
      const shapes: Record<string, number> = {};
      for (const c of result.faceBlendshapes?.[0]?.categories ?? []) shapes[c.categoryName] = c.score;
      const matrix = result.facialTransformationMatrixes?.[0]?.data;
      if (matrix) raw = { ...headPose(matrix), ...gaze(face, shapes), mouthOpen: shapes.jawOpen ?? 0 };
    }
  } catch (err) {
    console.warn('Face landmark detection failed for a frame', err);
    return;
  }
  if (raw && tracker.calibration.phase === 'open') neutralSamples.push(raw);
  faceFeatures = faceTracker.update(raw, now);
  const eyesReadable =
    !faceFeatures ||
    (Math.abs(faceFeatures.yaw) < FACE_CONFIG.eyeUnreliableYawDeg &&
      faceFeatures.pitch > -FACE_CONFIG.eyeUnreliablePitchDeg);

  frameCount++;
  if (now - fpsWindowStart >= 1000) {
    fps = (frameCount * 1000) / (now - fpsWindowStart);
    frameCount = 0;
    fpsWindowStart = now;
  }

  const event = tracker.update(ear, now, eyesReadable);
  const phaseChanged = tracker.calibration.phase !== lastPhase;
  onCalibrationPhaseChange();
  if (event?.type === 'long_closure') {
    useStore.getState().addEvent({
      ts_us: Date.now() * 1000,
      type: 'eye_closure',
      label: `Eyes closed ${(event.durationMs / 1000).toFixed(1)} s`,
    });
  }
  publish(now, phaseChanged || event !== null);
}

/** Calibration saved from an earlier run, if any. It is only valid for the same person and camera position. */
export function getSavedCalibration(): { earOpen: number; earClosed: number; neutral?: typeof NO_NEUTRAL; savedAt: number } | null {
  try {
    const raw = localStorage.getItem(CALIB_STORAGE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw);
    return typeof v?.earOpen === 'number' && typeof v?.earClosed === 'number' ? v : null;
  } catch {
    return null;
  }
}

export function applySavedCalibration(): boolean {
  const saved = getSavedCalibration();
  if (!saved || !tracker.setCalibration(saved.earOpen, saved.earClosed)) return false;
  faceTracker.neutral = saved.neutral ?? { ...NO_NEUTRAL };
  faceTracker.reset();
  lastPhase = tracker.calibration.phase;
  publish(performance.now(), true);
  return true;
}

export async function startCamera(): Promise<void> {
  const { eye, setEye } = useStore.getState();
  if (eye.camera === 'starting' || eye.camera === 'on') return;
  setEye({ camera: 'starting', error: null });
  try {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Camera access needs a secure page (localhost or HTTPS) in a modern browser.');
    }
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
      audio: false,
    });
    landmarker ??= await loadLandmarker();

    video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await video.play();

    running = true;
    lastVideoTime = -1;
    frameCount = 0;
    fpsWindowStart = performance.now();
    setEye({ camera: 'on', error: null, features: tracker.features, calibration: tracker.calibration });
    rafId = requestAnimationFrame(loop);
  } catch (err) {
    stopCamera();
    const e = err as Error;
    const message =
      e.name === 'NotAllowedError'
        ? 'Camera permission was denied. Allow camera access for this site and try again.'
        : e.name === 'NotFoundError'
          ? 'No camera was found on this device.'
          : e.message || 'Could not start the camera.';
    setEye({ camera: 'error', error: message });
  }
}

export function stopCamera(): void {
  running = false;
  cancelAnimationFrame(rafId);
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  if (video) video.srcObject = null;
  video = null;
  latestLandmarks = null;
  faceFeatures = null;
  faceTracker.reset();
  fps = 0;
  useStore.getState().setEye({ camera: 'off', error: null, fps: 0, features: null, face: null });
}

export function startEyeCalibration(): void {
  if (!running) return;
  neutralSamples = [];
  faceTracker.neutral = { ...NO_NEUTRAL };
  faceTracker.reset();
  tracker.startCalibration(performance.now());
  lastPhase = tracker.calibration.phase;
  beep(1, 660);
  publish(performance.now(), true);
}

export function clearEyeCalibration(): void {
  tracker.clearCalibration();
  faceTracker.neutral = { ...NO_NEUTRAL };
  faceTracker.reset();
  lastPhase = tracker.calibration.phase;
  try {
    localStorage.removeItem(CALIB_STORAGE_KEY);
  } catch {
    // ignore
  }
  publish(performance.now(), true);
}
