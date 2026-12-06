# Threat Model — GHOST-FIRMWARE LAB

## 1. Assets & Scope
- **User-uploaded firmware binaries (`.bin`, `.img`)** inspected in Tab 3 (*Firmware Entropy*).
- **Browser runtime & DOM** executing `twin_engine.js`, `app.js`, and `can_anomaly.onnx`.

## 2. What Is Protected
- **Firmware Binary Privacy:** Uploaded `.bin`/`.img` files are read strictly into browser memory (`Uint8Array`) and analyzed locally. **Zero bytes are uploaded to any server.**
- **Tab Availability (DoS Mitigation):** Firmware uploads are capped at **25 MB** to prevent browser OOM crashes.
- **DOM Injection Hardening:** Telemetry rows in `#can-frames` are rendered via `textContent` and explicit DOM nodes rather than raw HTML string interpolation.

## 3. What Is NOT Protected / Out of Scope
- **Real ECU / Hardware Isolation:** This is a browser-based digital twin, not a hardware-enforced sandbox or real `socketCAN` firewall.
- **Malicious Firmware Execution:** The entropy analyzer only computes byte-frequency Shannon entropy; it does not disassemble, emulate, or safely sandbox untrusted executables.
- **Adversarial ML Evasion:** `can_anomaly.onnx` is a compact 1D-CNN trained on synthetic windows and is not hardened against adversarial CAN-frame crafting.
- **CDN Dependencies:** `tailwindcss` and `onnxruntime-web` are loaded from public CDNs (`cdn.tailwindcss.com`, `cdn.jsdelivr.net`).
