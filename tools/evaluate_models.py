"""
Held-out synthetic evaluation for can_anomaly.onnx and scoreCanWindow() heuristic.
Uses seed=2026 (never used in training/validation).
"""
import json
import os
import subprocess
import sys
import numpy as np
import onnxruntime as ort

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
from kaggle.train_can_anomaly import CLASSES, synth_window


def compute_metrics(y_true, y_pred, num_classes=4):
    cm = [[0] * num_classes for _ in range(num_classes)]
    for t, p in zip(y_true, y_pred):
        cm[t][p] += 1
    acc = sum(cm[i][i] for i in range(num_classes)) / len(y_true)
    per_class = []
    for i, name in enumerate(CLASSES):
        tp = cm[i][i]
        fp = sum(cm[r][i] for r in range(num_classes) if r != i)
        fn = sum(cm[i][c] for c in range(num_classes) if c != i)
        prec = tp / (tp + fp) if (tp + fp) > 0 else 0.0
        rec = tp / (tp + fn) if (tp + fn) > 0 else 0.0
        f1 = (2 * prec * rec / (prec + rec)) if (prec + rec) > 0 else 0.0
        per_class.append((name, prec, rec, f1))
    return acc, per_class, cm


def eval_onnx(sess, xs):
    inp_name = sess.get_inputs()[0].name
    preds = []
    for x in xs:
        logits = sess.run(None, {inp_name: x[None, ...]})[0][0]
        preds.append(int(np.argmax(logits)))
    return preds


def eval_heuristic(xs):
    payload = json.dumps(xs.tolist())
    js = (
        "import { scoreCanWindow } from './hf_static/twin_engine.js';\n"
        "const fs = await import('node:fs');\n"
        "const xs = JSON.parse(fs.readFileSync(0, 'utf8'));\n"
        "const classes = ['NORMAL', 'CAN_SPOOF', 'BUS_FLOOD', 'SYSCALL_INJECT'];\n"
        "const preds = xs.map(w => {\n"
        "  const frames = [];\n"
        "  for (let i = 0; i < 32; i++) {\n"
        "    frames.push({\n"
        "      id: w[0][i] >= 0.85 ? '0x7FF' : '0x' + Math.round(w[0][i] * 0x7ff).toString(16),\n"
        "      dlc: Math.round(w[1][i] * 64),\n"
        "      deltaMs: w[2][i] * 25.0,\n"
        "      syscallRisk: w[3][i],\n"
        "    });\n"
        "  }\n"
        "  return classes.indexOf(scoreCanWindow(frames).label);\n"
        "});\n"
        "console.log(JSON.stringify(preds));\n"
    )
    res = subprocess.run(
        ["node", "--input-type=module", "-e", js],
        input=payload,
        text=True,
        capture_output=True,
        check=True,
    )
    return json.loads(res.stdout.strip())


def main():
    np.random.seed(2026)
    sess = ort.InferenceSession("hf_static/can_anomaly.onnx", providers=["CPUExecutionProvider"])

    for variant, hard in [("EASY", False), ("HARD", True)]:
        xs, ys = [], []
        for c in range(len(CLASSES)):
            for _ in range(100):
                xs.append(synth_window(c, hard=hard))
                ys.append(c)
        xs = np.array(xs, dtype=np.float32)

        for model_name, preds in [("ONNX", eval_onnx(sess, xs)), ("HEURISTIC", eval_heuristic(xs))]:
            acc, per_cls, cm = compute_metrics(ys, preds)
            print(f"=== {variant} | {model_name} | ACC={acc:.4f} ===")
            for name, p, r, f1 in per_cls:
                print(f"  {name:15s} P={p:.4f} R={r:.4f} F1={f1:.4f}")
            print(f"  CM={cm}")


if __name__ == "__main__":
    main()
