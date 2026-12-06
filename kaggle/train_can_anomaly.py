"""
Kaggle GPU Trainer for GHOST-FIRMWARE LAB (N1).
Trains a compact 1D-CNN / Sequence Anomaly Classifier on CAN-FD & syscall windows:
Classes: ["NORMAL", "CAN_SPOOF", "BUS_FLOOD", "SYSCALL_INJECT"]
Exports can_anomaly.onnx (with dynamo=False) for browser onnxruntime-web.
"""
import numpy as np
import torch
import torch.nn as nn
from torch.utils.data import TensorDataset, DataLoader

CLASSES = ["NORMAL", "CAN_SPOOF", "BUS_FLOOD", "SYSCALL_INJECT"]


def synth_window(cls_idx: int, seq_len: int = 32) -> np.ndarray:
    # 4 features per step: [norm_can_id, dlc_norm, delta_t_ms, syscall_risk]
    x = np.zeros((4, seq_len), dtype=np.float32)
    x[0] = np.random.uniform(0.1, 0.4, seq_len)
    x[1] = 0.5
    x[2] = np.random.uniform(0.4, 0.7, seq_len)
    x[3] = np.random.uniform(0.05, 0.2, seq_len)
    if cls_idx == 1:  # CAN_SPOOF
        x[0, 8:20] = np.random.uniform(0.8, 1.0, 12)
        x[2, 8:20] = np.random.uniform(0.02, 0.15, 12)
    elif cls_idx == 2:  # BUS_FLOOD
        x[2] = np.random.uniform(0.01, 0.08, seq_len)
        x[1] = 1.0
    elif cls_idx == 3:  # SYSCALL_INJECT
        x[3, 10:26] = np.random.uniform(0.75, 1.0, 16)
    x += np.random.randn(*x.shape).astype(np.float32) * 0.03
    return x


class GhostAnomalyNet(nn.Module):
    def __init__(self, num_classes: int = len(CLASSES)):
        super().__init__()
        self.net = nn.Sequential(
            nn.Conv1d(4, 16, kernel_size=3, padding=1),
            nn.ReLU(),
            nn.Conv1d(16, 32, kernel_size=3, padding=1),
            nn.ReLU(),
            nn.AdaptiveAvgPool1d(1),
            nn.Flatten(),
            nn.Linear(32, num_classes),
        )

    def forward(self, x):
        return self.net(x)


def main():
    np.random.seed(42)
    torch.manual_seed(42)
    xs, ys = [], []
    for c in range(len(CLASSES)):
        for _ in range(500):
            xs.append(synth_window(c))
            ys.append(c)
    x = torch.tensor(np.array(xs))
    y = torch.tensor(np.array(ys), dtype=torch.long)

    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = GhostAnomalyNet().to(device)
    opt = torch.optim.Adam(model.parameters(), lr=2e-3)
    loss_fn = nn.CrossEntropyLoss()
    loader = DataLoader(TensorDataset(x, y), batch_size=64, shuffle=True)

    for ep in range(10):
        tot = 0.0
        for bx, by in loader:
            bx, by = bx.to(device), by.to(device)
            opt.zero_grad()
            loss = loss_fn(model(bx), by)
            loss.backward()
            opt.step()
            tot += loss.item()
        print(f"Epoch {ep + 1}/10 loss={tot / len(loader):.4f}")

    model.eval().cpu()
    torch.onnx.export(
        model,
        torch.randn(1, 4, 32),
        "can_anomaly.onnx",
        input_names=["telemetry"],
        output_names=["logits"],
        opset_version=14,
        dynamo=False,
    )
    print("Exported can_anomaly.onnx")


if __name__ == "__main__":
    main()
