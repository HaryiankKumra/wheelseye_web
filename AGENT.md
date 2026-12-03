# WHEEL: AI Agent Handoff

Read this before changing sensor processing, live graphs, steering behavior, or analytics. This is a map and handoff, not a second copy of the source code: the implementation in `src/` is authoritative.

## Project purpose

WHEEL is a React/Vite dashboard that receives JSON-lines telemetry from an ESP32 master over USB serial, processes sensor streams in a Web Worker, and displays live cockpit and analysis views. It is a research/demo application, not a medical device or a validated driver-safety system.

## Quick start and validation

```powershell
npm install
npm run dev
npm test
npm run build
```

Use Chrome or Edge on `localhost` for Web Serial. Connect to the **master ESP32**, not a watch or steering node. The master uses 921600 baud. Demo Mode tests the software path only; it is not evidence that the hardware is transmitting.

`npm test` (81 tests), `npm run model:test` and `npm run build` pass. Live hardware telemetry has not been verified. `npm run lint` has previously failed because this repository has ESLint 9 installed but no ESLint flat configuration.

## Source map

| Area | Source of truth |
|---|---|
| App setup, worker messages, Web Serial hookup, heartbeat health | `src/App.tsx` |
| JSON-line packet parsing and sequence-gap accounting | `src/lib/parser.ts` |
| Packet/sample types and units | `src/types/packets.ts` |
| Timestamp interpolation and sensor DSP | `src/workers/sensorWorker.ts`, `src/lib/dsp.ts`, `src/lib/imu.ts` |
| Demo telemetry | `src/lib/simulator.ts` |
| Live ring buffers, steering state, FSR baseline | `src/store/useStore.ts`, `src/lib/ringBuffer.ts` |
| Live graphs | `src/components/charts/LiveCharts.tsx`, `src/components/charts/UPlotChart.tsx` |
| Wheel animation, axis/sign controls, grip hotspots | `src/components/gauges/SteeringWheel.tsx` |
| Summary graphs and historical session queries | `src/pages/Analytics.tsx` |
| Sample-rate/packet diagnostics | `src/pages/SignalQuality.tsx` |
| Session metadata and manual markers | `src/pages/Recording.tsx` |
| Database schema | `supabase/schema.sql` |
| Focused IMU/FSR/store tests | `src/tests/imu.test.ts` |

Firmware sketches were supplied separately as `master (1).ino`, `watch_node.ino`, and `steering_node (1).ino`; no `.ino` files are included in this repository. Read the actual sketches before changing the wire format or claiming a firmware fix. Keep firmware and app packet definitions in sync.

## Face camera and drowsiness model

| Area | Source of truth |
|---|---|
| EAR, calibration, blink/closure/PERCLOS (pure, tested) | `src/lib/eye.ts` |
| Head pose, gaze direction, yawns, nods (pure, tested) | `src/lib/face.ts` |
| Webcam + MediaPipe face landmarker | `src/lib/eyeCamera.ts`, `src/components/panels/EyeCameraPanel.tsx` |
| Once-a-second payload and CSV raw values | `src/lib/fusion.ts`, `src/hooks/useFusionLoop.ts` |
| Server, neural network, baseline, single CSV, training | `model_server/` (`npm run model:test`) |

Feature names and order are duplicated in `src/types/assessment.ts` and `model_server/drowsiness.py`; raw CSV columns are listed in `model_server/server.py` and checked by `src/tests/fusion.test.ts`. Change them together and retrain. The bundled `model.json` is fitted to synthetic data. The 1.5 s closed-eyes alarm is a fixed rule outside the network. Direction thresholds and left/right signs have not been confirmed with a real moving head.

Recorded hardware sessions before the pulse fix showed heart rate around 158 bpm (double counting), GSR tonic of 0 mV (no electrode contact or no `gsr` samples) and skin temperature around 25 °C (MLX90614 not on skin, or `to`/`ta` swapped in firmware). The dashboard now shows `--` with a hint for missing pulse/GSR and flags temperatures under 30 °C; the GSR and temperature causes still need checking on the hardware.

## Data path

1. The master emits one JSON object per line over USB serial.
2. `src/App.tsx` forwards each line to `src/workers/sensorWorker.ts`.
3. The worker parses packets, tracks packet sequence gaps, reconstructs sample timestamps from packet time/count/rate, converts IMU counts, filters selected signals, and posts batches to the main thread.
4. `src/store/useStore.ts` appends samples to typed timestamp/value rings. IMU preview rings fill before calibration; captured IMU rings are populated after calibration.
5. Live charts read the rings continuously; analytics and quality pages summarize the latest samples and link heartbeat.

Firmware packet timestamps are in the master microsecond clock. Expected sample rates below are sensor rates, not USB JSON-line rates. A node batches samples into packets, so do not equate packet rate with sample rate.

## Sensors: known hardware, rates, units

| Sensor | Firmware behavior | Dashboard interpretation |
|---|---|---|
| MAX30102 PPG (watch) | IR + red raw counts, nominal 100 Hz; 18-bit readings | Keep raw counts distinct from filtered PPG. Heart rate/HRV are derived features, not direct sensor readings. Finger placement, motion, clipping, and ambient light affect quality. |
| GSR/EDA (watch) | ADC sampled at 1 kHz; 20 ms moving average, 8 Hz low-pass, decimated to 100 Hz | Wire value is in 0.1 mV units; current live labels convert to mV. This is **not µS** without calibration for the actual analog circuit/electrode setup. |
| MLX90614 temperature (watch) | Polled at 4 Hz; sensor itself updates about 2 Hz | Temperature is °C and should be plotted at its real update rate, not presented as a fresh 100 Hz measurement. |
| Four FSR402 grip sensors (wheel) | Each sampled at 1 kHz; 20 ms moving average, 40 Hz low-pass, decimated to 200 Hz; sent in ~100 ms packets | Four channel readings are voltage-derived values in 0.1 mV units. UI currently displays mV and subtracts a hands-off baseline. They are **not Newtons** until each sensor is mechanically calibrated. |
| MPU6050 IMU (wheel) | 100 Hz; ±4 g accelerometer and ±500°/s gyro; on-chip DLPF around 42 Hz | Firmware counts convert as `accel = raw / 8192` g and `gyro = raw / 65.5` °/s. Axis orientation depends on physical mounting. |

The master sends a clock-sync beacon every 250 ms on ESP-NOW channel 1. Expected hardware batching is roughly 10 packets/s for the 100 Hz streams and 10 packets/s for FSR (about 20 samples/packet). Demo Mode uses a different FSR packet size/rate (40 samples every 200 ms) but still represents 200 Hz.

## Graph and metric guidance

- Plot timestamped samples in time order; use sample timestamps rather than assuming packets arrive at a perfectly uniform cadence. Preserve gaps when samples are missing—do not silently fill missing data with zeros.
- PPG: label raw counts and filtered counts separately. Use the filtered signal for pulse detection, but retain raw data for diagnostics. A meaningful SNR should compare pulsatile AC content to noise; a mean/standard-deviation ratio on large-offset raw counts is not a validated PPG SNR.
- GSR: show raw voltage and filtered tonic/phasic in matching, clearly stated voltage units until a hardware-specific voltage-to-conductance calibration is measured and versioned.
- FSR: show all four channels and optionally left/right totals and asymmetry. State whether a graph shows raw voltage or baseline-subtracted voltage. Only show force units after per-sensor force calibration.
- IMU: keep acceleration (g) and gyro (°/s) on separate plots/scales. Show X/Y/Z to help find the mounted steering axis. The steering angle is gyro integration relative to the chosen center; it will drift and is not an absolute wheel encoder.
- Temperature: use a slower timeline or explicit hold/interpolation that does not imply a higher sensor update rate.
- For analysis/export, retain raw values, timestamps, calibration metadata, filter parameters, and units. Do not overwrite raw streams with display smoothing.

Current views include live PPG, GSR, temperature, FSR, and IMU plots in `LiveCharts`; Analytics adds PPG, GSR, grip, and gyro trends; Signal Quality estimates sample rate from timestamps and reports packet health. FFT/spectrum, jitter distribution, and a packet-loss timeline are not implemented yet.

## Current steering and grip behavior

- IMU calibration is five seconds and requires at least 500 samples. Keep the wheel still during calibration.
- The steering gyro axis (X/Y/Z) and direction sign are selectable. Integration uses bias-corrected gyro rate with a 40 ms smoothing constant, a 1.5°/s dead zone, and angle clamping. Center/recalibrate as needed.
- Preview axes/graphs are available before calibration; steering angle animation is only enabled after successful calibration.
- Grip values are averaged over recent samples for display. “Zero grip baseline” must be pressed with hands off. Hands-off detection uses thresholds and a short persistence timer to reduce flicker.
- This animates the dashboard only. There is no game-control output, force feedback, or external game API integration.

## Known gaps and recommended next work

### Priority 1: Verify actual device telemetry

Demo Mode cannot validate ESP-NOW reception, USB bandwidth, wiring, IMU orientation, or sensor quality. Connect the master in Chrome/Edge and record observed sample rates, packet rates, packet loss, RSSI, and data age for watch, FSR, and IMU. Confirm that the master emits parseable newline-delimited JSON at 921600 baud. Earlier attempts could not independently open the active serial port; hardware throughput remains unconfirmed.

### Priority 2: Make sensor-derived metrics trustworthy

- The live UI correctly uses voltage for GSR/FSR, but database columns/comments expect `scl` in µS and `grip_mean` in N. Define and enforce a calibration/version contract before producing or displaying those physical units. Do not trust historical values solely because the columns have those names.
- `mvToMicroSiemens` and `fsrToNewtons` are conversion helpers/stubs, not evidence that either sensor is calibrated. Measure calibration points using the actual analog boards and sensors before enabling them.
- The `zero_fsr` worker message currently only acknowledges a request; the dashboard baseline action is implemented in the main Zustand store. Avoid adding a second competing baseline path without a clear owner.

### Priority 3: Complete persistent recording and history

`Recording.tsx` creates session metadata, but the current app does not persist live raw chunks, IMU samples, manual event markers, or feature windows. `Analytics.tsx` reads `sessions` and `feature_windows`, so history is empty unless another process populates them. The schema's `raw_chunks.kind` currently permits only `phys` and `fsr`, not `imu`. Design a consistent writer, timestamps/units, end-session update, retries/offline handling, and RLS policies before claiming that recording/history works.

### Priority 4: Improve signal diagnostics and calibration UX

- Verify each sensor's observed rate and clock behavior against the expected rates above; show missing/stale data distinctly from a real zero.
- Add plots/statistics that expose jitter and packet loss. Keep signal quality thresholds tied to documented, tested criteria rather than treating “samples exist” as proof of good contact.
- Validate wheel-axis selection with the real mounted device. If integration drift is unacceptable, investigate an encoder or a tested orientation-fusion method; do not hide gyro drift by claiming absolute angle.
- FSR calibration should be performed with known loads on each installed sensor and repeated checks for hysteresis, repeatability, and mounting effects.
- GSR conversion requires a circuit-specific calibration; skin conductance also depends on electrode contact and participant setup.

## Guardrails for future changes

- Do not claim hardware validation based on Demo Mode or a successful build.
- Preserve raw sample timestamps and raw channel values; describe all derived/filter outputs explicitly.
- Keep units in UI labels, chart series, export metadata, database contracts, and tests consistent.
- Add focused tests for packet parsing, timestamp reconstruction, conversion/calibration, and signal processing whenever behavior changes.
- Keep the dashboard's “fatigue” and safety language non-clinical until the model and study protocol are validated.
