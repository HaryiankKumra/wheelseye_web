#!/usr/bin/env python3
"""Train the drowsiness / distraction neural network (standard library only).

    python3 model_server/train.py                                      # synthetic data
    python3 model_server/train.py --data model_server/data/wheel_data.csv   # your recordings

SYNTHETIC MODE: there is no labelled driving dataset in this repository, so the
default model is fitted to data produced by `synth_row`, which encodes assumed
directions of effect (drowsy: eyes close more, yawns and head nods rise, heart
rate, skin conductance and grip fall; distracted: head and gaze move away).
Its hold-out accuracy only shows that training worked. It says nothing about
real drivers. Record labelled data and retrain with --data.
"""
from __future__ import annotations

import argparse
import csv
import datetime
import glob
import json
import math
import random
from typing import List, Optional, Tuple

from drowsiness import FEATURES, GROUPS, MODEL_PATH, OUTPUTS, sigmoid

Row = List[Optional[float]]
Target = List[int]  # [drowsy, distracted]
LABELS = {"alert": [0, 0], "drowsy": [1, 0], "distracted": [0, 1]}


def _clip(x: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, x))


def _poisson(rng: random.Random, lam: float) -> int:
    limit, k, p = math.exp(-lam), 0, 1.0
    while True:
        p *= rng.random()
        if p <= limit:
            return k
        k += 1


def synth_row(rng: random.Random) -> Tuple[Row, Target]:
    """One synthetic window. d = latent drowsiness, x = latent distraction (0..1)."""
    d = rng.random()
    x = rng.random() ** 1.3
    g = rng.gauss
    mean_closure = max(60.0, 140 + 300 * d ** 1.5 + g(0, 40))
    held = rng.random() < 0.02 + 0.2 * d ** 2
    away = x > 0.5
    f = {
        "perclos": _clip(0.02 + 0.35 * d ** 2 + g(0, 0.03), 0, 1),
        "blink_rate": max(0.0, 15 + 8 * d + g(0, 5)),
        "mean_closure_ms": mean_closure,
        "max_closure_ms": max(mean_closure, mean_closure * (1.5 + 3 * d) + g(0, 100)),
        "long_closures": float(_poisson(rng, 6 * d ** 3)),
        "closed_now_ms": rng.uniform(800, 4000) if held else (rng.uniform(40, 300) if rng.random() < 0.05 else 0.0),
        "head_yaw_abs": abs(g(0, 6)) + (35 * x if away and rng.random() < 0.7 else 0),
        "head_pitch": g(0, 5) - 12 * d ** 2 + (g(0, 18) if away else 0),
        "gaze_x_abs": abs(g(0, 0.07)) + (0.35 * x if away and rng.random() < 0.7 else 0),
        "gaze_y": g(0, 0.1) + (g(0, 0.3) if away else 0),
        "away_frac": _clip(0.03 + 0.55 * x ** 2 + g(0, 0.04), 0, 1),
        "away_now_s": rng.uniform(1, 6) * x if away and rng.random() < 0.7 else 0.0,
        "head_nods": float(_poisson(rng, 4 * d ** 3)),
        "yawns": float(_poisson(rng, 2.5 * d ** 2)),
        "hr_delta_pct": -8 * d + g(0, 4),
        "rmssd_delta_pct": 25 * d + g(0, 20),
        "gsr_delta_pct": -20 * d + g(0, 15),
        "grip_delta_pct": -35 * d + g(0, 20),
        "hands_off_frac": _clip(0.02 + 0.1 * d ** 2 + 0.2 * x ** 3 + abs(g(0, 0.08)), 0, 1),
        "steer_rate_std": max(0.0, 8 - 4 * d + 12 * x ** 2 + g(0, 3)),
    }
    # A long closure that is happening right now counts as drowsy on its own.
    target = [int(d + g(0, 0.07) > 0.55 or f["closed_now_ms"] > 1500), int(x + g(0, 0.07) > 0.55)]
    return [f[name] for name in FEATURES], target


def synth_dataset(n: int, seed: int) -> Tuple[List[Row], List[Target]]:
    rng = random.Random(seed)
    pairs = [synth_row(rng) for _ in range(n)]
    return [p[0] for p in pairs], [p[1] for p in pairs]


def drop_modalities(xs: List[Row], seed: int) -> None:
    """Randomly blank whole sensor groups so the network copes when the camera
    or a sensor node is missing at run time."""
    rng = random.Random(seed)
    names = list(GROUPS)
    for row in xs:
        dropped = [g for g in names if rng.random() < 0.2]
        if len(dropped) == len(names):
            dropped.remove(rng.choice(dropped))
        for group in dropped:
            for feat in GROUPS[group]:
                row[FEATURES.index(feat)] = None


def load_csv(patterns: List[str]) -> Tuple[List[Row], List[Target], List[str]]:
    xs: List[Row] = []
    ys: List[Target] = []
    groups: List[str] = []
    for pattern in patterns:
        for path in sorted(glob.glob(pattern)):
            with open(path, newline="", encoding="utf-8") as fh:
                for rec in csv.DictReader(fh):
                    label = (rec.get("label") or "").strip().lower()
                    if label not in LABELS or rec.get("demo") == "1":
                        continue  # unlabelled or simulated window
                    row: Row = []
                    for name in FEATURES:
                        raw = (rec.get(name) or "").strip()
                        row.append(float(raw) if raw else None)
                    if all(v is None for v in row):
                        continue
                    xs.append(row)
                    ys.append(LABELS[label])
                    groups.append(rec.get("recording_id") or path)
    return xs, ys, groups


def fit_scaler(xs: List[Row]) -> Tuple[List[float], List[float]]:
    mean: List[float] = []
    std: List[float] = []
    for j in range(len(FEATURES)):
        col = [r[j] for r in xs if r[j] is not None]
        if not col:
            mean.append(0.0)
            std.append(1.0)
            continue
        m = sum(col) / len(col)
        s = math.sqrt(sum((v - m) ** 2 for v in col) / len(col))
        mean.append(m)
        std.append(s if s > 1e-9 else 1.0)
    return mean, std


def standardize(xs: List[Row], mean: List[float], std: List[float]) -> List[List[float]]:
    return [[0.0 if v is None else _clip((v - mean[j]) / std[j], -6, 6) for j, v in enumerate(r)] for r in xs]


def forward(net, z):
    w1, b1, w2, b2 = net
    hidden = [math.tanh(b + sum(w * v for w, v in zip(row, z))) for row, b in zip(w1, b1)]
    out = [sigmoid(b + sum(w * h for w, h in zip(row, hidden))) for row, b in zip(w2, b2)]
    return hidden, out


def train_net(zs, ys, hidden: int, epochs: int, seed: int, lr: float = 0.03, momentum: float = 0.9, l2: float = 1e-4):
    rng = random.Random(seed)
    n_in, n_out = len(FEATURES), len(OUTPUTS)
    w1 = [[rng.gauss(0, 1 / math.sqrt(n_in)) for _ in range(n_in)] for _ in range(hidden)]
    w2 = [[rng.gauss(0, 1 / math.sqrt(hidden)) for _ in range(hidden)] for _ in range(n_out)]
    b1, b2 = [0.0] * hidden, [0.0] * n_out
    v1 = [[0.0] * n_in for _ in range(hidden)]
    v2 = [[0.0] * hidden for _ in range(n_out)]
    order = list(range(len(zs)))
    batch = 16
    for epoch in range(epochs):
        rng.shuffle(order)
        step = lr / (1.0 + 0.08 * epoch)
        for start in range(0, len(order), batch):
            chunk = order[start:start + batch]
            g1 = [[0.0] * n_in for _ in range(hidden)]
            g2 = [[0.0] * hidden for _ in range(n_out)]
            gb1, gb2 = [0.0] * hidden, [0.0] * n_out
            for i in chunk:
                z = zs[i]
                h, out = forward((w1, b1, w2, b2), z)
                d2 = [out[k] - ys[i][k] for k in range(n_out)]
                for k in range(n_out):
                    gb2[k] += d2[k]
                    g2[k] = [g + d2[k] * hv for g, hv in zip(g2[k], h)]
                for j in range(hidden):
                    d1 = sum(d2[k] * w2[k][j] for k in range(n_out)) * (1 - h[j] * h[j])
                    gb1[j] += d1
                    g1[j] = [g + d1 * v for g, v in zip(g1[j], z)]
            scale = 1.0 / len(chunk)
            for weights, vel, grads in ((w1, v1, g1), (w2, v2, g2)):
                for j in range(len(weights)):
                    vel[j] = [momentum * v - step * (g * scale + l2 * w) for v, g, w in zip(vel[j], grads[j], weights[j])]
                    weights[j] = [w + v for w, v in zip(weights[j], vel[j])]
            b1 = [b - step * g * scale for b, g in zip(b1, gb1)]
            b2 = [b - step * g * scale for b, g in zip(b2, gb2)]
    return w1, b1, w2, b2


def evaluate(net, zs, ys) -> dict:
    probs = [forward(net, z)[1] for z in zs]
    metrics = {}
    for k, name in enumerate(OUTPUTS):
        pairs = [(p[k], y[k]) for p, y in zip(probs, ys)]
        pos = sum(y for _, y in pairs)
        neg = len(pairs) - pos
        auc = None
        if pos and neg:
            ranked = sorted(pairs)
            rank_sum = sum(rank for rank, (_, y) in enumerate(ranked, start=1) if y == 1)
            auc = round((rank_sum - pos * (pos + 1) / 2.0) / (pos * neg), 4)
        acc = sum((p >= 0.5) == (y == 1) for p, y in pairs) / len(pairs)
        metrics[name] = {"n": len(pairs), "accuracy": round(acc, 4), "auc": auc}
    return metrics


def train(data: Optional[List[str]] = None, n: int = 6000, epochs: int = 20, hidden: int = 14,
          seed: int = 7, out: str = MODEL_PATH, quiet: bool = False) -> dict:
    note = "Fitted to SYNTHETIC data; hold-out metrics describe the simulator, not real drivers."
    if data:
        xs, ys, groups = load_csv(data)
        counts = {name: sum(1 for y in ys if y == target) for name, target in LABELS.items()}
        if min(counts.values()) < 30:
            raise SystemExit("Need at least 30 labelled rows each of alert, drowsy and distracted; found %s." % counts)
        source = "recorded"
        rng = random.Random(seed)
        names = sorted(set(groups))
        rng.shuffle(names)
        held = set(names[: max(1, len(names) // 5)])
        test_idx = [i for i, g in enumerate(groups) if g in held]
        train_idx = [i for i, g in enumerate(groups) if g not in held]
        by_recording = len(names) >= 5 and all(any(ys[i][k] for i in train_idx) for k in range(len(OUTPUTS)))
        if by_recording:
            note = "Fitted to recorded data; hold-out is whole recordings not used in training."
        else:
            order = list(range(len(xs)))
            rng.shuffle(order)
            cut = int(0.8 * len(order))
            train_idx, test_idx = order[:cut], order[cut:]
            note = "Fitted to recorded data; random row split, so hold-out metrics are optimistic."
        train_x = [list(xs[i]) for i in train_idx]
        train_y = [ys[i] for i in train_idx]
        test_x = [xs[i] for i in test_idx]
        test_y = [ys[i] for i in test_idx]
    else:
        source = "synthetic"
        xs, ys = synth_dataset(n, seed)
        split = int(0.8 * n)
        train_x, test_x, train_y, test_y = xs[:split], xs[split:], ys[:split], ys[split:]

    mean, std = fit_scaler(train_x)
    if source == "synthetic":
        drop_modalities(train_x, seed + 1)
    net = train_net(standardize(train_x, mean, std), train_y, hidden, epochs, seed)
    metrics = evaluate(net, standardize(test_x, mean, std), test_y)

    w1, b1, w2, b2 = net
    rounded = lambda rows: [[round(v, 6) for v in row] for row in rows]
    spec = {
        "type": "neural_network",
        "trained_on": source,
        "created": datetime.datetime.now().isoformat(timespec="seconds"),
        "n_train": len(train_x),
        "hidden": hidden,
        "features": FEATURES,
        "outputs": OUTPUTS,
        "holdout_metrics": metrics,
        "note": note,
        "mean": [round(v, 6) for v in mean],
        "std": [round(v, 6) for v in std],
        "w1": rounded(w1), "b1": [round(v, 6) for v in b1],
        "w2": rounded(w2), "b2": [round(v, 6) for v in b2],
    }
    with open(out, "w", encoding="utf-8") as fh:
        json.dump(spec, fh)
        fh.write("\n")

    if not quiet:
        print("Trained neural network on %s data: %d train / %d hold-out rows" % (source, len(train_x), len(test_x)))
        for name, m in metrics.items():
            print("  %-11s accuracy %.3f  AUC %s" % (name, m["accuracy"], m["auc"]))
        print("  note: %s" % note)
        print("Saved %s" % out)
    return spec


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", nargs="+", help="labelled CSV files instead of synthetic data")
    ap.add_argument("--n", type=int, default=6000, help="synthetic rows to generate")
    ap.add_argument("--epochs", type=int, default=20)
    ap.add_argument("--hidden", type=int, default=14)
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--out", default=MODEL_PATH)
    args = ap.parse_args()
    train(args.data, args.n, args.epochs, args.hidden, args.seed, args.out)
