# Model Card — `can_anomaly.onnx`

## Model Overview
- **Architecture:** Compact 1D-CNN (`GhostAnomalyNet`: `Conv1d(4->16) -> ReLU -> Conv1d(16->32) -> ReLU -> AdaptiveAvgPool1d(1) -> Linear(32->4)`)
- **Input Tensor:** `telemetry` of shape `[1, 4, 32]` (`[norm_can_id, dlc_norm, delta_t_ms, syscall_risk]`)
- **Output Tensor:** `logits` of shape `[1, 4]` for `["NORMAL", "CAN_SPOOF", "BUS_FLOOD", "SYSCALL_INJECT"]`
- **Reproducibility:** `D:\ghost-firmware\.venv\Scripts\python.exe kaggle\train_can_anomaly.py` (`seed=42`, `torch==2.15.0`, `onnx==1.23.2`, `numpy==2.5.5`, Epoch 10/10 `loss=0.0024`)

## Training Data Origin (100% Synthetic)
All training and evaluation data is **100% synthetic** (`synth_window()` in `kaggle/train_can_anomaly.py`). **The 100% accuracy on the easy synthetic set is NOT evidence of real-world CAN-FD performance.**

## Evaluation Results: Easy vs. Hard Synthetic Sets (400 Windows Each, 100/Class)

| Model | Easy Set Accuracy | Hard Set Accuracy (Overlapping + Noise 0.15 + Stealthy) |
| :--- | :--- | :--- |
| **ONNX 1D-CNN (`can_anomaly.onnx`)** | **100.0%** (`1.0000`) | **46.5%** (`0.4650`) |
| **Heuristic (`scoreCanWindow`)** | **75.0%** (`0.7500`) | **25.0%** (`0.2500`) |

### ONNX 1D-CNN Confusion Matrix — Easy Set (`seed=99`)
```text
[[100,   0,   0,   0],
 [  0, 100,   0,   0],
 [  0,   0, 100,   0],
 [  0,   0,   0, 100]]
```

### ONNX 1D-CNN Confusion Matrix — Hard Set (`seed=99`)
```text
[[97,  3,  0,  0],   # NORMAL
 [64, 36,  0,  0],   # CAN_SPOOF (64 missed as NORMAL)
 [ 0, 91,  8,  1],   # BUS_FLOOD (91 confused with CAN_SPOOF)
 [53,  2,  0, 45]]   # SYSCALL_INJECT (53 missed as NORMAL)
```

### Observed Failures
- **ONNX on Hard Set:** Stealthy 4-frame `CAN_SPOOF` bursts are mostly missed (`64/100` as `NORMAL`), and `BUS_FLOOD` with `0.12–0.28` inter-frame delta is confused with `CAN_SPOOF` (`91/100`).
- **Heuristic on Easy/Hard Sets:** `scoreCanWindow()` inspects only the newest 16 frames and relies on fixed thresholds (`0x7FF`, `deltaMs <= 3`, `sysAvg > 0.55`), scoring `25.0%` (all `NORMAL`) on stealthy attacks.
