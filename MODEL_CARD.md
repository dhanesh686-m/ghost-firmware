# Model Card — `can_anomaly.onnx`

## Model Overview
- **Architecture:** Compact 1D-CNN (`GhostAnomalyNet`: `Conv1d(4->16) -> ReLU -> Conv1d(16->32) -> ReLU -> AdaptiveAvgPool1d(1) -> Linear(32->4)`)
- **Input Tensor:** `telemetry` of shape `[1, 4, 32]` (`[norm_can_id, dlc_norm, delta_t_ms, syscall_risk]`)
- **Output Tensor:** `logits` of shape `[1, 4]` for `["NORMAL", "CAN_SPOOF", "BUS_FLOOD", "SYSCALL_INJECT"]`
- **Reproducibility:** `.\.venv\Scripts\python.exe kaggle\train_can_anomaly.py` (`seed=42`, mixed 50% easy + 50% hard synthetic windows, 80/20 train/val split, Epoch 15/15 `loss=0.0991`, `val_acc=0.9675`)

## Training Data Origin (100% Synthetic)
All training and evaluation data is **100% synthetic** (`synth_window()` in `kaggle/train_can_anomaly.py`). **The 100% accuracy on the easy synthetic set is NOT evidence of real-world CAN-FD performance.**

## Held-Out Evaluation (`seed=2026`, 400 Windows/Set, 100/Class)
Re-run command:
```powershell
.\.venv\Scripts\python.exe tools\evaluate_models.py
```

| Model | Easy Set Accuracy | Hard Set Accuracy |
| :--- | :--- | :--- |
| **ONNX 1D-CNN (`can_anomaly.onnx`)** | **100.0%** (`1.0000`) | **93.75%** (`0.9375`) |
| **Heuristic (`scoreCanWindow`)** | **55.25%** (`0.5525`) | **53.75%** (`0.5375`) |

### ONNX 1D-CNN — Easy Set (`ACC=1.0000`)
| Class | Precision | Recall | F1 |
| :--- | :--- | :--- | :--- |
| `NORMAL` | `1.0000` | `1.0000` | `1.0000` |
| `CAN_SPOOF` | `1.0000` | `1.0000` | `1.0000` |
| `BUS_FLOOD` | `1.0000` | `1.0000` | `1.0000` |
| `SYSCALL_INJECT` | `1.0000` | `1.0000` | `1.0000` |

```text
[[100,   0,   0,   0],
 [  0, 100,   0,   0],
 [  0,   0, 100,   0],
 [  0,   0,   0, 100]]
```

### ONNX 1D-CNN — Hard Set (`ACC=0.9375`)
| Class | Precision | Recall | F1 |
| :--- | :--- | :--- | :--- |
| `NORMAL` | `0.9432` | `0.8300` | `0.8830` |
| `CAN_SPOOF` | `0.9208` | `0.9300` | `0.9254` |
| `BUS_FLOOD` | `1.0000` | `1.0000` | `1.0000` |
| `SYSCALL_INJECT` | `0.8919` | `0.9900` | `0.9384` |

```text
[[ 83,   8,   0,   9],
 [  4,  93,   0,   3],
 [  0,   0, 100,   0],
 [  1,   0,   0,  99]]
```

### Heuristic (`scoreCanWindow`) — Easy (`ACC=0.5525`) & Hard (`ACC=0.5375`)
- **Easy Set:** `NORMAL` (`P=0.5000 R=1.0000 F1=0.6667`), `CAN_SPOOF` (`P=1.0000 R=0.2100 F1=0.3471`), `BUS_FLOOD` (`P=0.5587 R=1.0000 F1=0.7168`), `SYSCALL_INJECT` (`0.0000`). CM: `[[100,0,0,0],[0,21,79,0],[0,0,100,0],[100,0,0,0]]`.
- **Hard Set:** `NORMAL` (`P=0.3843 R=0.9300 F1=0.5439`), `CAN_SPOOF` (`P=0.9583 R=0.2300 F1=0.3710`), `BUS_FLOOD` (`P=0.7368 R=0.9800 F1=0.8412`), `SYSCALL_INJECT` (`P=1.0000 R=0.0100 F1=0.0198`). CM: `[[93,1,6,0],[53,23,24,0],[2,0,98,0],[94,0,5,1]]`.

## Known Failure Modes
- **Most confused classes on the hard set (`seed=2026`):**
  - `NORMAL` false positives: **17/100** `NORMAL` windows are misclassified — **9** as `SYSCALL_INJECT` and **8** as `CAN_SPOOF` (recall `0.8300`).
  - `CAN_SPOOF` misses: **4/100** `CAN_SPOOF` windows are missed as `NORMAL`, and **3/100** are misclassified as `SYSCALL_INJECT`.
  - `SYSCALL_INJECT` precision drop: **12** non-syscall windows (`9` `NORMAL`, `3` `CAN_SPOOF`) are flagged as `SYSCALL_INJECT`, lowering `SYSCALL_INJECT` precision to `0.8919`.
  - `scoreCanWindow()` heuristic: relies on fixed thresholds on the newest 16 frames, predicting `NORMAL` for almost all windows (`25.00%` easy, `25.25%` hard).
- **Synthetic-only disclaimer:** All training, validation, and test data is **100% synthetic**. These results say **nothing** about real vehicle or medical CAN-FD traffic.

