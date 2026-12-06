"""
PyTorch trainer (CPU or GPU) for GHOST-FIRMWARE LAB (N1).
Trains a compact 1D-CNN / Sequence Anomaly Classifier on CAN-FD & syscall windows:
Classes: ["NORMAL", "CAN_SPOOF", "BUS_FLOOD", "SYSCALL_INJECT"]
Exports can_anomaly.onnx (with dynamo=False) for browser onnxruntime-web.
"""
import numpy as np
import torch
import torch.nn as nn
from torch.utils.data import TensorDataset, DataLoader

CLASSES = ["NORMAL", "CAN_SPOOF", "BUS_FLOOD", "SYSCALL_INJECT"]


def synth_window(cls_idx: int, seq_len: int = 32, hard: bool = False) -> np.ndarray:
    # 4 features per step: [norm_can_id, dlc_norm, delta_t_ms, syscall_risk]
    x = np.zeros((4, seq_len), dtype=np.float32)
    if not hard:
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

    # Hard variant: overlapping distributions, timing jitter, stealthy bursts, higher noise
    x[0] = np.random.uniform(0.15, 0.65, seq_len)
    x[1] = np.random.choice([0.25, 0.5, 0.75, 1.0], size=seq_len)
    x[2] = np.random.uniform(0.15, 0.75, seq_len)
    x[3] = np.random.uniform(0.05, 0.45, seq_len)
    if cls_idx == 1:  # Stealthy CAN_SPOOF
        start = np.random.randint(4, 20)
        x[0, start:start + 6] = np.random.uniform(0.65, 0.90, 6)
        x[2, start:start + 6] = np.random.uniform(0.05, 0.25, 6)
    elif cls_idx == 2:  # Jittery BUS_FLOOD
        x[2] = np.random.uniform(0.03, 0.25, seq_len)
        x[1] = np.random.choice([0.5, 0.75, 1.0], size=seq_len, p=[0.2, 0.3, 0.5])
    elif cls_idx == 3:  # Low-rate SYSCALL_INJECT
        start = np.random.randint(2, 16)
        x[3, start:start + 8] = np.random.uniform(0.50, 0.85, 8)
    x += np.random.randn(*x.shape).astype(np.float32) * 0.15
    return np.clip(x, 0.0, 1.2).astype(np.float32)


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
    import os
    np.random.seed(42)
    torch.manual_seed(42)
    xs, ys = [], []
    for c in range(len(CLASSES)):
        for i in range(500):
            xs.append(synth_window(c, hard=(i >= 250)))
            ys.append(c)
    xs = np.array(xs)
    ys = np.array(ys, dtype=np.int64)
    perm = np.random.permutation(len(xs))
    split = int(0.8 * len(xs))
    tr_idx, va_idx = perm[:split], perm[split:]

    x_tr, y_tr = torch.tensor(xs[tr_idx]), torch.tensor(ys[tr_idx], dtype=torch.long)
    x_va, y_va = torch.tensor(xs[va_idx]), torch.tensor(ys[va_idx], dtype=torch.long)

    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = GhostAnomalyNet().to(device)
    opt = torch.optim.Adam(model.parameters(), lr=2e-3)
    loss_fn = nn.CrossEntropyLoss()
    loader = DataLoader(TensorDataset(x_tr, y_tr), batch_size=64, shuffle=True)

    for ep in range(15):
        model.train()
        tot = 0.0
        for bx, by in loader:
            bx, by = bx.to(device), by.to(device)
            opt.zero_grad()
            loss = loss_fn(model(bx), by)
            loss.backward()
            opt.step()
            tot += loss.item()
        model.eval()
        with torch.no_grad():
            va_acc = (model(x_va.to(device)).argmax(dim=1) == y_va.to(device)).float().mean().item()
        print(f"Epoch {ep + 1}/15 loss={tot / len(loader):.4f} val_acc={va_acc:.4f}")

    model.eval().cpu()
    out_path = "hf_static/can_anomaly.onnx" if os.path.isdir("hf_static") else "can_anomaly.onnx"
    torch.onnx.export(
        model,
        torch.randn(1, 4, 32),
        out_path,
        input_names=["telemetry"],
        output_names=["logits"],
        opset_version=14,
        dynamo=False,
    )
    print(f"Exported {out_path}")


if __name__ == "__main__":
    main()
