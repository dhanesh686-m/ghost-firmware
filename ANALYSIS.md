# GHOST-FIRMWARE LAB — Codebase Analysis

## 1. Architecture
`D:\ghost-firmware` is a browser-native Embedded Security & CAN-FD Digital Twin designed for $0 static hosting (Hugging Face Static Spaces):
- **`hf_static/index.html`**: Tailwind CSS UI with 3 tabs:
  1. *CAN-FD Oscilloscope* (`#tab-canfd`): Virtual `vcan0` stream, fault injector, differential CAN-H/CAN-L canvas, and AI bus state readout.
  2. *ARM64 QEMU Console* (`#tab-qemu`): Sandboxed RK3568 Yocto Linux shell simulator.
  3. *Firmware Entropy* (`#tab-entropy`): 32-chunk Shannon entropy analyzer for `.bin`/`.img` files and built-in samples.
- **`hf_static/twin_engine.js`**: Pure ES6 module implementing `generateCanFrame()`, `scoreCanWindow()` (heuristic), `tryAutoLoadCanOnnx()` + `scoreCanWindowWithOnnx()` (`onnxruntime-web` WASM), and `analyzeFirmwareEntropy()`.
- **`hf_static/app.js`**: DOM controller, `setInterval` telemetry loop (550 ms), canvas rendering, and file-upload handlers.
- **`hf_static/can_anomaly.onnx`**: Pre-trained 8,753-byte 1D-CNN ONNX model (`[1, 4, 32]` -> 4 classes).
- **`kaggle/train_can_anomaly.py`**: PyTorch `GhostAnomalyNet` trainer generating synthetic telemetry windows and exporting `can_anomaly.onnx`.

---

## 2. Weak Spots
1. **Simulation vs. Real Hardware Clarity:**
   - The CAN-FD stream, differential oscilloscope, and ARM64 QEMU console are synthetic/simulated in the browser, but the UI header and tab titles do not explicitly badge them as `SIMULATED` (only `VIRTUAL vcan0` and `sandbox` in fallback text).
   - `drawScope(frame)` in `app.js` draws random square-wave bits (`Math.random()`) rather than encoding the actual `frame.data` bytes.
2. **ONNX Loading Visibility:**
   - `tryAutoLoadCanOnnx()` silently falls back to `HEURISTIC` on any error without surfacing whether `./can_anomaly.onnx` was found or failed to initialize.
3. **Edge Cases in `analyzeFirmwareEntropy()`:**
   - If `bytes.length < chunks` (e.g., a 10-byte file with `chunks = 32`), `chunkSize` clamps to `1`, causing trailing chunks to slice empty arrays (`slice.length === 0`) or duplicate boundaries.

---

## 3. Security Issues
1. **Unbounded File Upload (`#fw-file`):**
   - Reading an arbitrarily large `.bin`/`.img` file into memory via `await f.arrayBuffer()` without a size guard can exhaust browser tab memory (DoS).
2. **`innerHTML` Rendering in `#can-frames`:**
   - `app.js` builds frame rows with template strings assigned to `innerHTML`. While `generateCanFrame()` currently produces controlled hex/strings, using `textContent` / DOM creation is safer against future data-source changes.
3. **Missing `THREAT_MODEL.md`:**
   - No documented threat model explaining what is protected (client-side binary inspection privacy) vs. what is not (synthetic bus telemetry, no real hardware/kernel isolation).

---

## 4. Missing Tests & CI
- **No unit tests** for `generateCanFrame()`, `scoreCanWindow()`, `scoreCanWindowWithOnnx()`, or `analyzeFirmwareEntropy()`.
- **No linter or GitHub Actions workflow** (`.github/workflows/`) to run syntax checks and unit tests automatically on push/PR.
- **No `README.md`** documenting architecture (Mermaid), how to run locally, and explicit limitations.
