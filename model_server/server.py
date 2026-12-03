#!/usr/bin/env python3
"""WHEEL drowsiness model server. Run it in a terminal next to the dashboard:

    python3 model_server/server.py

The dashboard posts one window per second (face, eye, wearable and steering
values) to POST /predict. A small neural network scores drowsiness and
distraction and the result is printed here. While "Record" is on in the
dashboard, every window is appended to ONE file: model_server/data/wheel_data.csv

Standard library only (Python 3.9+). Research/demo code, not a safety system.
"""
from __future__ import annotations

import argparse
import csv
import datetime
import json
import os
import re
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Dict, Optional

from drowsiness import ALERT_THRESHOLD, FEATURES, HERE, MODEL_PATH, NeuralNet, Session, assess, out_of_ten

DATA_DIR = os.path.join(HERE, "data")
CSV_PATH = os.path.join(DATA_DIR, "wheel_data.csv")
SESSION_TTL_S = 3600
MAX_BODY = 64 * 1024
LOCAL_ORIGIN = re.compile(r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$")

COLORS = {"ALERT": "32", "MILD_FATIGUE": "33", "DROWSY": "38;5;208", "CRITICAL": "1;31", "DISTRACTED": "35", "NO_DATA": "90"}
USE_COLOR = sys.stdout.isatty()

# Everything the dashboard sends in payload["raw"], one column each.
RAW_COLUMNS = [
    "face_detected", "ear_left", "ear_right", "ear", "openness", "total_blinks",
    "head_yaw", "head_pitch_deg", "head_roll", "gaze_x", "gaze_y_raw", "head_dir", "gaze_dir", "looking", "mouth_open",
    "hr", "rmssd", "sdnn", "pnn50", "ppg_ir", "ppg_red", "gsr_raw_mv", "gsr_tonic_mv", "gsr_phasic_mv", "skin_temp",
    "fsr1_mv", "fsr2_mv", "fsr3_mv", "fsr4_mv", "grip_mean_mv",
    "acc_x", "acc_y", "acc_z", "gyro_x", "gyro_y", "gyro_z", "steering_angle",
]
CSV_COLUMNS = (
    ["time", "unix_ms", "recording_id", "recording_name", "label", "demo"]
    + RAW_COLUMNS
    + FEATURES
    + ["drowsy_prob", "distract_prob", "score", "distraction", "state", "alarm"]
)


def paint(text: str, code: str) -> str:
    return "\033[%sm%s\033[0m" % (code, text) if USE_COLOR else text


def _cell(value):
    """Safe CSV cell: blank for missing, no spreadsheet formulas from text."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return int(value)
    if isinstance(value, (int, float)):
        return round(value, 4)
    text = str(value)[:80].replace("\n", " ")
    return "'" + text if text[:1] in ("=", "+", "-", "@") else text


class CsvStore:
    """Appends every recording to a single CSV file."""

    def __init__(self, path: str = CSV_PATH) -> None:
        self.path = path
        self.rows = 0
        if os.path.exists(path):
            with open(path, newline="", encoding="utf-8") as fh:
                reader = csv.reader(fh)
                header = next(reader, None)
                self.rows = sum(1 for _ in reader)
            if header != CSV_COLUMNS:
                # Never mix column layouts: keep the old file under a new name.
                os.replace(path, path[:-4] + "_old_%d.csv" % int(time.time()))
                self.rows = 0

    def append(self, payload: dict, result: dict) -> None:
        recording = payload.get("recording")
        raw = payload.get("raw") if isinstance(payload.get("raw"), dict) else {}
        row = {
            "time": datetime.datetime.now().isoformat(timespec="seconds"),
            "unix_ms": payload.get("ts"),
            "recording_id": recording.get("id"),
            "recording_name": recording.get("name"),
            "label": payload.get("label"),
            "demo": bool(payload.get("demo")),
        }
        for name in RAW_COLUMNS:
            row[name] = raw.get(name)
        row.update(result["features"])
        for name in ("drowsy_prob", "distract_prob", "score", "distraction", "alarm"):
            row[name] = result[name]
        row["state"] = result["label"]
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        new = not os.path.exists(self.path)
        with open(self.path, "a", newline="", encoding="utf-8") as fh:
            writer = csv.DictWriter(fh, fieldnames=CSV_COLUMNS)
            if new:
                writer.writeheader()
                self.rows = 0
            writer.writerow({k: _cell(row.get(k)) for k in CSV_COLUMNS})
        self.rows += 1


class State:
    def __init__(self, model: NeuralNet, store: CsvStore) -> None:
        self.model = model
        self.store = store
        self.lock = threading.Lock()
        self.sessions: Dict[str, Session] = {}
        self.last_seen: Dict[str, float] = {}
        self.last_label: Dict[str, str] = {}
        self.over: Dict[str, bool] = {}

    def session(self, sid: str) -> Session:
        now = time.time()
        for old in [s for s, t in self.last_seen.items() if now - t > SESSION_TTL_S]:
            self.sessions.pop(old, None)
            self.last_seen.pop(old, None)
            self.last_label.pop(old, None)
        if sid not in self.sessions:
            self.sessions[sid] = Session()
            print(paint("-- new session %s: collecting a ~60 s resting baseline for HR / HRV / GSR / grip" % sid, "36"))
        self.last_seen[sid] = now
        return self.sessions[sid]


def fmt(value, pattern: str, missing: str = "--") -> str:
    return missing if value is None else pattern % value


def status_line(payload: dict, result: dict, rows: int) -> str:
    f = result["features"]
    raw = payload.get("raw") if isinstance(payload.get("raw"), dict) else {}
    label = result["label"]
    clock = datetime.datetime.now().strftime("%H:%M:%S")
    head = "%s  %s" % (clock, paint("%-12s" % label.replace("_", " "), COLORS.get(label, "0")))
    if label == "NO_DATA":
        return head + "  waiting for camera calibration or sensor data"
    line = "%s drowsy %2d/10  distracted %2d/10 | look %-6s | PERCLOS %s blink %s/min | HR %s HRV %s GSR %s grip %s" % (
        head,
        out_of_ten(result["score"]),
        out_of_ten(result["distraction"]),
        str(raw.get("looking") or "--"),
        fmt(None if f["perclos"] is None else 100 * f["perclos"], "%.0f%%"),
        fmt(f["blink_rate"], "%.0f"),
        fmt(raw.get("hr"), "%.0f"),
        fmt(f["rmssd_delta_pct"], "%+.0f%%", "base.."),
        fmt(f["gsr_delta_pct"], "%+.0f%%", "base.."),
        fmt(f["grip_delta_pct"], "%+.0f%%", "base.."),
    )
    if result["reasons"]:
        line += "  " + paint("<- " + "; ".join(result["reasons"]), COLORS.get(label, "0"))
    if payload.get("recording"):
        line += paint("  [REC %d rows]" % rows, "1;31")
    if payload.get("demo"):
        line += paint("  [demo sensors]", "90")
    return line


def make_handler(state: State):
    class Handler(BaseHTTPRequestHandler):
        server_version = "WheelModel/1.0"

        def log_message(self, *_args) -> None:  # silence default access log
            pass

        def _cors(self) -> None:
            # Only pages served from this machine may read recorded data.
            origin = self.headers.get("Origin", "")
            if LOCAL_ORIGIN.match(origin):
                self.send_header("Access-Control-Allow-Origin", origin)

        def _send_csv(self) -> None:
            with state.lock:
                if not os.path.exists(state.store.path):
                    self._send(404, {"error": "nothing recorded yet"})
                    return
                with open(state.store.path, "rb") as fh:
                    data = fh.read()
            self.send_response(200)
            self.send_header("Content-Type", "text/csv; charset=utf-8")
            self.send_header("Content-Disposition", 'attachment; filename="wheel_data.csv"')
            self.send_header("Content-Length", str(len(data)))
            self._cors()
            self.end_headers()
            self.wfile.write(data)

        def _send(self, code: int, body: dict) -> None:
            data = json.dumps(body).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self._cors()
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Max-Age", "600")
            self.end_headers()
            self.wfile.write(data)

        def do_OPTIONS(self) -> None:
            self._send(200, {})

        def do_GET(self) -> None:
            path = self.path.split("?")[0]
            if path == "/data.csv":
                self._send_csv()
                return
            if path != "/health":
                self._send(404, {"error": "not found"})
                return
            spec = state.model.spec
            keys = ("type", "trained_on", "created", "n_train", "hidden", "holdout_metrics", "note")
            self._send(200, {
                "ok": True,
                "model": {k: spec[k] for k in keys},
                "features": FEATURES,
                "csv": {"path": state.store.path, "rows": state.store.rows},
            })

        def do_POST(self) -> None:
            if self.path.split("?")[0] != "/predict":
                self._send(404, {"error": "not found"})
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if length <= 0 or length > MAX_BODY:
                    raise ValueError("bad content length")
                payload = json.loads(self.rfile.read(length))
                if not isinstance(payload, dict):
                    raise ValueError("payload must be a JSON object")
            except (ValueError, json.JSONDecodeError) as err:
                self._send(400, {"error": str(err)})
                return

            sid = re.sub(r"[^A-Za-z0-9_-]", "", str(payload.get("session_id") or "default"))[:40] or "default"
            with state.lock:
                result = assess(payload, state.session(sid), state.model)
                saved = False
                if isinstance(payload.get("recording"), dict):
                    try:
                        state.store.append(payload, result)
                        saved = True
                    except OSError as err:
                        print("CSV write failed: %s" % err, file=sys.stderr)
                # While nothing is connected, print the waiting line once instead of every second.
                over = result["score"] >= ALERT_THRESHOLD or result["distraction"] >= ALERT_THRESHOLD
                # Terminal bell once each time a score crosses the threshold.
                bell = "\a" if over and not state.over.get(sid) else ""
                state.over[sid] = over
                if result["label"] != "NO_DATA" or state.last_label.get(sid) != "NO_DATA":
                    print(bell + status_line(payload, result, state.store.rows), flush=True)
                state.last_label[sid] = result["label"]
                result["saved"] = saved
                result["rows"] = state.store.rows
            self._send(200, result)

    return Handler


def load_or_train_model() -> NeuralNet:
    try:
        return NeuralNet.load()
    except (OSError, ValueError, KeyError) as err:
        print("No usable model.json (%s); training on synthetic data, about a minute..." % err)
        import train
        train.train(quiet=True)
        return NeuralNet.load()


def main() -> None:
    ap = argparse.ArgumentParser(description="WHEEL drowsiness model server")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8000)
    args = ap.parse_args()

    model = load_or_train_model()
    store = CsvStore()
    httpd = ThreadingHTTPServer((args.host, args.port), make_handler(State(model, store)))

    spec = model.spec
    print(paint("WHEEL drowsiness model server", "1;36"))
    print("  listening   http://%s:%d" % (args.host, args.port))
    print("  model       neural network (%d inputs, %d hidden), trained on %s data" % (len(FEATURES), spec["hidden"], spec["trained_on"]))
    if spec["trained_on"] == "synthetic":
        print(paint("  warning     synthetic training data: scores are illustrative, not validated", "33"))
    print("  recordings  %s (%d rows; written while Record is on)" % (store.path, store.rows))
    print("  waiting for the dashboard... (Ctrl+C to stop)\n")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nstopped")
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
