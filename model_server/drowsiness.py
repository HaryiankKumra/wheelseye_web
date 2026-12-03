"""Feature derivation and neural-network inference.

Standard library only (Python 3.9+). Shared by server.py and train.py.

Research/demo code: the bundled model is trained on SYNTHETIC data and none of
this is a validated drowsiness or distraction detector.
"""
from __future__ import annotations

import json
import math
import os
from typing import Dict, List, Optional

HERE = os.path.dirname(os.path.abspath(__file__))
MODEL_PATH = os.path.join(HERE, "model.json")

# Feature order is the network's input order.
GROUPS: Dict[str, List[str]] = {
    "eye": ["perclos", "blink_rate", "mean_closure_ms", "max_closure_ms", "long_closures", "closed_now_ms"],
    "head": ["head_yaw_abs", "head_pitch", "gaze_x_abs", "gaze_y", "away_frac", "away_now_s", "head_nods", "yawns"],
    "physio": ["hr_delta_pct", "rmssd_delta_pct", "gsr_delta_pct"],
    "grip": ["grip_delta_pct", "hands_off_frac", "steer_rate_std"],
}
FEATURES: List[str] = [name for names in GROUPS.values() for name in names]
OUTPUTS = ["drowsy", "distracted"]

# Safety alarm, independent of the model: eyes continuously closed this long.
ALARM_CLOSED_MS = 1500
# Scores (0..100) at or above this trigger the beep and the DROWSY / DISTRACTED states.
ALERT_THRESHOLD = 65


def label_for(score: float, distraction: float) -> str:
    if score >= 85:
        return "CRITICAL"
    if score >= ALERT_THRESHOLD:
        return "DROWSY"
    if distraction >= ALERT_THRESHOLD:
        return "DISTRACTED"
    if score >= 35:
        return "MILD_FATIGUE"
    return "ALERT"


def out_of_ten(score: float) -> int:
    # Half rounds up, like Math.round in the dashboard (Python round() would give 6 for 6.5).
    return int(min(10, max(0, math.floor(score / 10.0 + 0.5))))


def _num(value) -> Optional[float]:
    """Return a finite float or None."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    value = float(value)
    return value if math.isfinite(value) else None


def _median(values: List[float]) -> float:
    s = sorted(values)
    mid = len(s) // 2
    return s[mid] if len(s) % 2 else (s[mid - 1] + s[mid]) / 2.0


class Baseline:
    """Per-session resting baseline for signals that only mean something
    relative to the same person and sensor placement (HR, HRV, GSR, grip).

    The first WARMUP valid windows are skipped (filters settling), then the
    median of the next COLLECT windows becomes the baseline. If the driver is
    already drowsy during this period the deltas will understate drowsiness.
    """

    WARMUP = 15
    COLLECT = 45
    KEYS = ("hr", "rmssd", "gsr_tonic_mv", "grip_mean_mv")
    MIN_VALUE = {"hr": 30.0, "rmssd": 2.0, "gsr_tonic_mv": 1.0, "grip_mean_mv": 1.0}

    def __init__(self) -> None:
        self.seen: Dict[str, int] = {k: 0 for k in self.KEYS}
        self.samples: Dict[str, List[float]] = {k: [] for k in self.KEYS}
        self.value: Dict[str, Optional[float]] = {k: None for k in self.KEYS}

    def update(self, key: str, x: Optional[float]) -> None:
        if x is None or self.value[key] is not None or x < self.MIN_VALUE[key]:
            return
        self.seen[key] += 1
        if self.seen[key] <= self.WARMUP:
            return
        self.samples[key].append(x)
        if len(self.samples[key]) >= self.COLLECT:
            self.value[key] = _median(self.samples[key])

    def delta_pct(self, key: str, x: Optional[float]) -> Optional[float]:
        base = self.value[key]
        if x is None or base is None:
            return None
        return 100.0 * (x - base) / base

    def progress(self) -> Dict[str, float]:
        total = float(self.WARMUP + self.COLLECT)
        return {
            k: 1.0 if self.value[k] is not None else min(0.99, (self.seen[k]) / total)
            for k in self.KEYS
        }


def derive_features(payload: dict, baseline: Baseline) -> Dict[str, Optional[float]]:
    """Turn a /predict payload into the model's feature dict (None = missing)."""
    feats: Dict[str, Optional[float]] = {name: None for name in FEATURES}

    for group in ("eye", "head"):
        data = payload.get(group)
        if isinstance(data, dict):
            for name in GROUPS[group]:
                feats[name] = _num(data.get(name))

    physio = payload.get("physio")
    if isinstance(physio, dict):
        for key, name in (("hr", "hr_delta_pct"), ("rmssd", "rmssd_delta_pct"), ("gsr_tonic_mv", "gsr_delta_pct")):
            x = _num(physio.get(key))
            baseline.update(key, x)
            feats[name] = baseline.delta_pct(key, x)

    grip = payload.get("grip")
    if isinstance(grip, dict):
        x = _num(grip.get("grip_mean_mv"))
        baseline.update("grip_mean_mv", x)
        feats["grip_delta_pct"] = baseline.delta_pct("grip_mean_mv", x)
        feats["hands_off_frac"] = _num(grip.get("hands_off_frac"))
        feats["steer_rate_std"] = _num(grip.get("steer_rate_std"))

    return feats


def available_groups(feats: Dict[str, Optional[float]]) -> List[str]:
    return [g for g, names in GROUPS.items() if any(feats[n] is not None for n in names)]


def sigmoid(z: float) -> float:
    return 1.0 / (1.0 + math.exp(-max(-30.0, min(30.0, z))))


class NeuralNet:
    """One tanh hidden layer, one sigmoid output per entry in OUTPUTS."""

    def __init__(self, spec: dict) -> None:
        if spec.get("features") != FEATURES or spec.get("outputs") != OUTPUTS:
            raise ValueError("model.json does not match this code; retrain with train.py")
        self.spec = spec
        self.mean: List[float] = spec["mean"]
        self.std: List[float] = spec["std"]
        self.w1: List[List[float]] = spec["w1"]
        self.b1: List[float] = spec["b1"]
        self.w2: List[List[float]] = spec["w2"]
        self.b2: List[float] = spec["b2"]

    @classmethod
    def load(cls, path: str = MODEL_PATH) -> "NeuralNet":
        with open(path, "r", encoding="utf-8") as fh:
            return cls(json.load(fh))

    def standardize(self, feats: Dict[str, Optional[float]]) -> List[float]:
        """Missing features sit at the training mean (0 after scaling)."""
        out = []
        for i, name in enumerate(FEATURES):
            x = feats.get(name)
            z = 0.0 if x is None else (x - self.mean[i]) / self.std[i]
            out.append(max(-6.0, min(6.0, z)))
        return out

    def logits(self, z: List[float]) -> List[float]:
        hidden = [math.tanh(b + sum(w * v for w, v in zip(row, z))) for row, b in zip(self.w1, self.b1)]
        return [b + sum(w * h for w, h in zip(row, hidden)) for row, b in zip(self.w2, self.b2)]

    def predict(self, feats: Dict[str, Optional[float]]) -> Dict[str, float]:
        return {name: sigmoid(v) for name, v in zip(OUTPUTS, self.logits(self.standardize(feats)))}

    def explain(self, feats: Dict[str, Optional[float]], output: str, top: int = 3) -> List[str]:
        """Which inputs push this output up most: compare with each one reset to average."""
        k = OUTPUTS.index(output)
        z = self.standardize(feats)
        full = self.logits(z)[k]
        effects = []
        for i, name in enumerate(FEATURES):
            # Only report values that are unusual in the worrying direction.
            x = feats.get(name)
            if x is None or (abs(z[i]) if name in EITHER_WAY else z[i] * (-1 if name in LOWER_IS_WORSE else 1)) < 0.5:
                continue
            without = list(z)
            without[i] = 0.0
            effect = full - self.logits(without)[k]
            if effect > 0.4:
                effects.append((effect, "%s %s" % (DESCRIPTIONS[name][0], DESCRIPTIONS[name][1] % (feats[name] * DESCRIPTIONS[name][2]))))
        effects.sort(key=lambda e: -e[0])
        return [text for _, text in effects[:top]]


LOWER_IS_WORSE = {"hr_delta_pct", "gsr_delta_pct", "grip_delta_pct"}
EITHER_WAY = {"head_pitch", "gaze_y", "steer_rate_std"}

DESCRIPTIONS = {
    "perclos": ("eyes closed", "%.0f%% of the time", 100),
    "blink_rate": ("blink rate", "%.0f/min", 1),
    "mean_closure_ms": ("average closure", "%.0f ms", 1),
    "max_closure_ms": ("longest closure", "%.0f ms", 1),
    "long_closures": ("long closures:", "%.0f", 1),
    "closed_now_ms": ("eyes closed now", "%.1f s", 0.001),
    "head_yaw_abs": ("head turned", "%.0f deg", 1),
    "head_pitch": ("head pitch", "%+.0f deg", 1),
    "gaze_x_abs": ("eyes sideways", "%.2f", 1),
    "gaze_y": ("eyes vertical", "%+.2f", 1),
    "away_frac": ("looking away", "%.0f%% of the time", 100),
    "away_now_s": ("looking away now", "%.1f s", 1),
    "head_nods": ("head nods:", "%.0f", 1),
    "yawns": ("yawns:", "%.0f", 1),
    "hr_delta_pct": ("heart rate", "%+.0f%% vs baseline", 1),
    "rmssd_delta_pct": ("HRV", "%+.0f%% vs baseline", 1),
    "gsr_delta_pct": ("GSR", "%+.0f%% vs baseline", 1),
    "grip_delta_pct": ("grip", "%+.0f%% vs baseline", 1),
    "hands_off_frac": ("hands off", "%.0f%% of the time", 100),
    "steer_rate_std": ("steering variation", "%.0f deg/s", 1),
}


class Session:
    """Per-driver-session state: baseline and score smoothing."""

    SMOOTHING = 0.4

    def __init__(self) -> None:
        self.baseline = Baseline()
        self.score: Optional[float] = None
        self.distraction: Optional[float] = None
        self.count = 0


def assess(payload: dict, session: Session, model: NeuralNet) -> dict:
    """Full assessment for one feature window."""
    feats = derive_features(payload, session.baseline)
    groups = available_groups(feats)
    session.count += 1

    result = {
        "score": 0.0,
        "distraction": 0.0,
        "label": "NO_DATA",
        "drowsy_prob": None,
        "distract_prob": None,
        "modalities": groups,
        "reasons": [],
        "alarm": False,
        "features": feats,
        "baseline": session.baseline.progress(),
        "n": session.count,
    }
    if not groups:
        session.score = session.distraction = None
        return result

    probs = model.predict(feats)

    def smooth(prev: Optional[float], new: float) -> float:
        return new if prev is None else prev + Session.SMOOTHING * (new - prev)

    score = smooth(session.score, 100.0 * probs["drowsy"])
    distraction = smooth(session.distraction, 100.0 * probs["distracted"])

    reasons: List[str] = []
    if score >= 35:
        reasons += model.explain(feats, "drowsy")
    if distraction >= ALERT_THRESHOLD:
        reasons += [r for r in model.explain(feats, "distracted") if r not in reasons]

    eye = payload.get("eye") if isinstance(payload.get("eye"), dict) else {}
    closed_now = _num(eye.get("closed_now_ms")) or 0.0
    alarm = closed_now >= ALARM_CLOSED_MS
    if alarm:
        score = max(score, 90.0)
        reasons.insert(0, "ALARM: eyes closed %.1f s" % (closed_now / 1000.0))

    session.score, session.distraction = score, distraction
    result.update(
        score=round(score, 1),
        distraction=round(distraction, 1),
        label=label_for(score, distraction),
        drowsy_prob=round(probs["drowsy"], 4),
        distract_prob=round(probs["distracted"], 4),
        reasons=reasons[:4],
        alarm=alarm,
    )
    return result
