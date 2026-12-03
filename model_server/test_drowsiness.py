import csv
import os
import tempfile
import unittest

from drowsiness import FEATURES, Baseline, NeuralNet, Session, assess, label_for, out_of_ten
from server import CSV_COLUMNS, CsvStore

MODEL = NeuralNet.load()

ALERT_EYE = {"perclos": 0.02, "blink_rate": 14, "mean_closure_ms": 150, "max_closure_ms": 220,
             "long_closures": 0, "closed_now_ms": 0}
DROWSY_EYE = {"perclos": 0.3, "blink_rate": 25, "mean_closure_ms": 430, "max_closure_ms": 1300,
              "long_closures": 4, "closed_now_ms": 0}
CENTER = {"head_yaw_abs": 3, "head_pitch": 0, "gaze_x_abs": 0.04, "gaze_y": 0, "away_frac": 0.03,
          "away_now_s": 0, "head_nods": 0, "yawns": 0}
AWAY = dict(CENTER, head_yaw_abs=40, gaze_x_abs=0.4, away_frac=0.6, away_now_s=4)


class AssessTests(unittest.TestCase):
    def test_no_input_is_no_data(self):
        self.assertEqual(assess({}, Session(), MODEL)["label"], "NO_DATA")

    def test_alert_and_drowsy(self):
        alert = assess({"eye": ALERT_EYE, "head": CENTER}, Session(), MODEL)
        drowsy = assess({"eye": DROWSY_EYE, "head": CENTER}, Session(), MODEL)
        self.assertEqual(alert["label"], "ALERT")
        self.assertIn(drowsy["label"], ("DROWSY", "CRITICAL"))
        self.assertTrue(drowsy["reasons"])

    def test_looking_away_is_distracted(self):
        result = assess({"eye": ALERT_EYE, "head": AWAY}, Session(), MODEL)
        self.assertEqual(result["label"], "DISTRACTED")

    def test_held_closure_raises_alarm(self):
        result = assess({"eye": dict(ALERT_EYE, closed_now_ms=1800)}, Session(), MODEL)
        self.assertTrue(result["alarm"])
        self.assertEqual(result["label"], "CRITICAL")

    def test_threshold_and_scale(self):
        self.assertEqual(label_for(64, 64), "MILD_FATIGUE")
        self.assertEqual(label_for(65, 0), "DROWSY")
        self.assertEqual(label_for(10, 65), "DISTRACTED")
        self.assertEqual(label_for(90, 90), "CRITICAL")
        self.assertEqual([out_of_ten(v) for v in (0, 4, 65, 100)], [0, 0, 7, 10])

    def test_baseline_then_delta(self):
        base = Baseline()
        for _ in range(Baseline.WARMUP + Baseline.COLLECT):
            base.update("hr", 80.0)
        self.assertAlmostEqual(base.delta_pct("hr", 72.0), -10.0)

    def test_non_finite_values_are_missing(self):
        result = assess({"eye": {"perclos": float("nan"), "blink_rate": "x"}}, Session(), MODEL)
        self.assertEqual(result["label"], "NO_DATA")


class CsvTests(unittest.TestCase):
    def test_all_recordings_share_one_file(self):
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "wheel_data.csv")
            for rec in ("a", "b"):
                payload = {"ts": 1, "recording": {"id": rec, "name": "=bad"}, "label": "alert",
                           "eye": ALERT_EYE, "raw": {"looking": "LEFT", "fsr1_mv": 12.5}}
                CsvStore(path).append(payload, assess(payload, Session(), MODEL))
            with open(path, newline="") as fh:
                rows = list(csv.DictReader(fh))
            self.assertEqual([r["recording_id"] for r in rows], ["a", "b"])
            self.assertEqual(rows[0]["looking"], "LEFT")
            self.assertEqual(rows[0]["recording_name"], "'=bad")
            self.assertEqual(list(rows[0]), CSV_COLUMNS)
            self.assertEqual(len(CSV_COLUMNS), len(set(CSV_COLUMNS)))
            self.assertTrue(set(FEATURES) <= set(CSV_COLUMNS))


if __name__ == "__main__":
    unittest.main()
