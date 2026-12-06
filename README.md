# GHOST-FIRMWARE LAB — Virtual ARM64 & CAN-FD Security Twin

Live Demo: **https://dhanesh686-m-ghost-firmware.static.hf.space**

> **Simulation Notice:** The CAN-FD bus stream, differential oscilloscope, and ARM64 QEMU console are **synthetic browser-side simulations** for hardware-free testing. The Firmware Shannon Entropy analyzer runs **real client-side byte analysis** on uploaded `.bin`/`.img` files, and the anomaly detector runs a **real Kaggle-trained PyTorch 1D-CNN** (`can_anomaly.onnx`) via `onnxruntime-web` WASM.

## Screenshot / Demo Placeholder
`![GHOST-FIRMWARE LAB Screenshot](docs/screenshot_placeholder.png)` *(Add a screenshot or GIF of the CAN-FD Oscilloscope & Entropy Analyzer here)*

## Architecture

```mermaid
flowchart LR
  K["Kaggle GPU Trainer (train_can_anomaly.py)"] -->|"Exports INT8/FP32"| O["can_anomaly.onnx (1x4x32)"]
  O -->|"Auto-loaded by"| W["onnxruntime-web (WASM)"]
  S["Synthetic CAN-FD Generator (vcan0)"] -->|"32-frame window"| W
  S -->|"Fallback"| H["Heuristic Window Scorer"]
  W --> UI["Browser Dashboard (index.html + app.js)"]
  H --> UI
  F["Uploaded Firmware (.bin/.img, <=25MB)"] --> E["Shannon Entropy Analyzer"]
  E --> UI
```

## How to Run Locally
1. Serve `hf_static/` with any static HTTP server (needed for ES6 modules and `fetch("./can_anomaly.onnx")`):
   ```powershell
   cd D:\ghost-firmware\hf_static
   python -m http.server 8080
   ```
2. Open `http://localhost:8080` in your browser.
3. Run unit tests:
   ```powershell
   cd D:\ghost-firmware
   node --test tests/twin_engine.test.mjs
   ```

## Limitations
- **No physical hardware / kernel execution:** Does not execute real QEMU ARM64 binaries or bind to a host Linux `vcan0` socket.
- **Synthetic training data:** `can_anomaly.onnx` was trained on synthetic 4-feature telemetry windows (`[can_id, dlc, delta_ms, syscall_risk]`), not real hospital/automotive CAN captures.
- **Browser memory cap:** Uploaded firmware binaries are capped at **25 MB** to prevent tab memory exhaustion.
