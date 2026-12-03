# WHEEL — Driver Drowsiness Monitoring Dashboard

> A research and demo dashboard for visualizing driver-monitoring sensor telemetry.
> It is not a validated driver-safety system or medical device.

For an AI-ready source map, sensor units, graph guidance, known limitations, and next steps, read [AGENT.md](./AGENT.md).

![Dashboard preview](docs/preview.png)

---

## Stack

| Layer | Technology |
|-------|-----------|
| UI | React 18 + Vite + TypeScript |
| Styling | Tailwind CSS v3 + Framer Motion |
| Charts | **uPlot** |
| State | Zustand + typed Ring Buffers (Float64Array) |
| Processing | Web Worker (parser + DSP, approximately 25 Hz batching) |
| Serial I/O | Web Serial API (Chrome/Edge, HTTPS or localhost) |
| Database | Supabase (Postgres + Auth + RLS) |

---

## Quick Start

```bash
git clone <repo>
cd wheel
npm install

# Copy env file and fill in Supabase credentials
cp .env.example .env

# Start dev server
npm run dev
```

Then open [http://localhost:5173](http://localhost:5173) in **Chrome or Edge** (required for Web Serial API).

---

## Environment Variables (`.env`)

```env
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-key-here
VITE_MODEL_URL=http://localhost:8000
```

---

## Demo Mode (no hardware required)

1. Open the app → **Live Cockpit** page.
2. Click **"Start Demo Mode"** in the connection panel.
3. The simulator emits synthetic PPG (100 Hz), GSR (100 Hz), FSR (200 Hz), and IMU (100 Hz)
   telemetry to exercise the UI. Demo data does not verify hardware, sensor quality, or model validity.
4. On the steering-wheel panel, click **Calibrate IMU** and keep the wheel still for 5 seconds.
   Live IMU previews are visible immediately; steering animation begins after bias calibration.
   Select the gyro axis that changes as you turn the wheel, then center and reverse direction if needed.

---

## Connecting a Real Device

1. Flash the ESP32 master firmware (firmware sketches are not included in this repo).
2. Plug in via USB.
3. Open the app in **Chrome or Edge** on `localhost` or an HTTPS origin.
4. Connect the master ESP32 using **"Connect USB Device"**; the browser prompts for port selection.
5. Baud rate: **921600** (fixed to match firmware).
6. On the steering-wheel panel, click **Calibrate IMU** and keep the wheel still for 5 seconds.
   Live IMU previews are visible immediately; steering animation begins after bias calibration.
   Select the gyro axis that changes as you turn the wheel, then center and reverse direction if needed.

**Note:** The Web Serial API requires Chrome/Edge ≥ 89. Firefox is not supported.
Safari does not implement this API.

---

## Supabase Setup (Cloud)

1. Create a project at [supabase.com](https://supabase.com).
2. Run the schema:
   ```bash
   psql "$DATABASE_URL" -f supabase/schema.sql
   ```
   Or paste `supabase/schema.sql` into the Supabase SQL editor.
3. Copy your project URL and anon key into `.env`.

---

## Self-Hosted / Docker (Local Dev)

```bash
docker compose up -d
```

This starts:
- **Postgres** on port `5432`
- **PostgREST** on port `54321` (the Supabase REST API)
- **Supabase Studio** on port `54323`

Then set in `.env`:
```env
VITE_SUPABASE_URL=http://localhost:54321
VITE_SUPABASE_ANON_KEY=<your-local-anon-key>
```

Apply schema:
```bash
psql -h localhost -U postgres -f supabase/schema.sql
```

---

## Face Camera

1. On **Live Cockpit**, click **Start camera** and allow access.
2. Click **Calibrate eyes**: look straight ahead with eyes open (4 s), then close them at the beep until
   the double beep. The first phase also sets the "looking ahead" centre.
3. The panel shows eye ratio, openness, blink rate, closure times, PERCLOS, where the driver is looking
   (their own left / right / up / down, from head pose and iris position), time looking away, yawns and
   head nods.

Video is processed in the browser and is not uploaded or saved. Recalibrate when the driver or camera
position changes. `npm run setup:vision` re-fetches the face model if `npm install` ran offline.

## Model Server and Recording

In a second terminal (Python 3.9+, no packages needed):

```bash
python3 model_server/server.py
```

Once a second the dashboard sends face, eye, heart, GSR, grip and steering values. A small neural network
returns drowsiness and distraction scores, shown as whole numbers out of 10, with the inputs that drove them.
When either score reaches 65 % (6.5/10) the dashboard beeps (three low tones for drowsy, two high tones for
distracted) every 2.5 s until it drops; **Beep on / Muted** turns this off. The terminal rings its bell once
per crossing. The CSV keeps the 0-100 values. Separately from the
network, eyes held closed for 1.5 s raise an alarm. Heart rate, HRV, GSR and grip are compared with a
baseline from roughly the first minute after the page is opened.

Press **Record** to save. All recordings are appended to one file, `model_server/data/wheel_data.csv`
(one row per second, with a recording id, name and label), also available from **Download CSV**. Sensor
columns are about one-second averages; raw high-rate waveforms are not stored. If the column layout
changes, the old file is renamed rather than mixed.

**The bundled model is trained on synthetic data.** Its scores are illustrative, not validated. To train
on your own recordings (at least 30 rows each of Alert, Drowsy and Distracted):

```bash
python3 model_server/train.py --data model_server/data/wheel_data.csv
```

Restart the server afterwards. Demo Mode rows are skipped by the trainer.

---

## Signal Processing

Sensor parsing and processing run in `src/workers/sensorWorker.ts`:

| Signal | Processing |
|--------|-----------|
| PPG IR | 4th-order Butterworth bandpass 0.5–5 Hz (causal) |
| Pulse rate | Autocorrelation over the last 8 s picks the beat period (40-180 bpm), so the dicrotic notch is not counted as a second beat; no reading when the signal is not periodic |
| Peak detection | Local maxima, one per period (60 % refractory), intervals more than 35 % off the period are dropped |
| IBI → HRV | RMSSD, SDNN, pNN50 from the last 60 beats |
| GSR | 0.05 Hz low-pass tonic; phasic = raw − tonic; values are voltage-derived, not calibrated µS |
| FSR | Baseline subtraction; L/R grip aggregation |
| IMU | MPU6050 raw axes converted to g and degrees/second; 5 s stationary gyro-bias calibration, selectable steering axis, relative angle integration |
| Drowsiness / distraction | Neural network on eye, head, physiological and wheel features (`model_server/`) — **not a validated model or diagnosis** |

Raw and derived values are kept distinct in the live data path. Sensor samples are buffered in memory;
the app does not currently persist continuous raw data to Supabase.

## Recording and Data Persistence

The Recording page can save session metadata to Supabase and provides in-page manual markers.
However, live sensor samples and manual event markers are not currently written as session data,
so historical charts remain empty unless another process populates the database tables.

---

## Export Formats

| Format | Contents |
|--------|---------|
| CSV | Separate files per channel, including six IMU axes. Columns: `ts_us`, `value`. |
| JSON | Buffered streams and calibration/session metadata in one file. |
| MATLAB/Python JSON | Buffered streams annotated with sample rates, units, and notes. Load with `numpy`. |

Exports contain the latest buffered data (up to 60 seconds per stream), not a full recording.

**Python quick-load:**
```python
import json, numpy as np
with open('session_matlab.json') as f:
    d = json.load(f)
ir = np.array(d['arrays']['ppg_ir'])
ts = np.array(d['arrays']['ppg_ts_us']) / 1e6   # → seconds
fs = d['meta']['sampling']['ppg_ir_hz']           # 100
```

---

## Keyboard Shortcuts

| Key | Action |
|-----|--------|
| `D` | Add a **Drowsy self-report** marker on the Recording page |
| `Y` | Add a **Yawn** marker on the Recording page |
| `M` | Add a **Micro-sleep** marker on the Recording page |
| `N` | Add a **Note** marker on the Recording page |
| `?` | Show shortcut help (console) |

---

## Project Structure

```
wheel/
├── src/
│   ├── App.tsx                   # Root + router + Worker init
│   ├── main.tsx
│   ├── index.css                 # Global styles + cockpit theme
│   ├── types/
│   │   └── packets.ts            # ESP32 JSON packet types
│   ├── lib/
│   │   ├── ringBuffer.ts         # Typed ring buffers
│   │   ├── parser.ts             # JSON-line parser + packet-loss tracking
│   │   ├── dsp.ts, imu.ts        # Signal processing + IMU utilities
│   │   ├── grip.ts               # FSR baseline utilities
│   │   ├── serial.ts             # Web Serial API manager
│   │   ├── simulator.ts          # Synthetic demo telemetry
│   │   ├── model.ts              # Prediction stub
│   │   ├── supabase.ts           # Supabase client
│   │   └── offlineQueue.ts       # IndexedDB queue utility
│   ├── store/
│   │   └── useStore.ts           # Zustand store and live buffers
│   ├── workers/
│   │   └── sensorWorker.ts       # Web Worker: parsing + DSP
│   ├── components/               # Layout, charts, gauges, and panels
│   ├── pages/                    # Cockpit, recording, analytics, signal, model, export, settings
│   └── tests/                    # Parser, DSP, IMU, and ring-buffer tests
├── supabase/
│   └── schema.sql
├── docker-compose.yml
├── .env.example
├── package.json
└── README.md
```

---

## Running Tests

```bash
npm test
```

Tests cover JSON-line parsing, DSP utilities, IMU behavior, and ring buffers.

---

## License

MIT · For research use. Not a medical device.
