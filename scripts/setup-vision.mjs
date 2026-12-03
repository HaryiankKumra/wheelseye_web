// Prepares the face-landmark assets the camera panel needs, served from /mediapipe/:
//   - the MediaPipe WASM runtime, copied from node_modules (no network needed)
//   - the face landmarker model, downloaded once (about 4 MB)
// Runs automatically after `npm install`; re-run with `npm run setup:vision`.
// It never fails the install: the app falls back to the hosted model if the download fails.
import { cp, mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'public', 'mediapipe');
const wasmSrc = path.join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
const modelPath = path.join(outDir, 'face_landmarker.task');
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

const exists = (p) => stat(p).then(() => true, () => false);

try {
  await mkdir(outDir, { recursive: true });

  if (await exists(wasmSrc)) {
    await cp(wasmSrc, path.join(outDir, 'wasm'), { recursive: true });
    console.log('[setup-vision] WASM runtime copied to public/mediapipe/wasm');
  } else {
    console.warn('[setup-vision] @mediapipe/tasks-vision is not installed yet; run npm install first.');
  }

  if (await exists(modelPath)) {
    console.log('[setup-vision] Face model already present.');
  } else {
    const res = await fetch(MODEL_URL);
    if (!res.ok) throw new Error(`model download failed: HTTP ${res.status}`);
    await writeFile(modelPath, Buffer.from(await res.arrayBuffer()));
    console.log('[setup-vision] Face model downloaded to public/mediapipe/face_landmarker.task');
  }
} catch (err) {
  console.warn(`[setup-vision] ${err.message}. The app will try the hosted model at runtime.`);
}
