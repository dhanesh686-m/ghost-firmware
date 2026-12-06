/* GHOST-FIRMWARE LAB: Virtual CAN-FD Generator, Anomaly Scorer & Firmware Entropy Analyzer */

export const ANOMALY_CLASSES = ["NORMAL", "CAN_SPOOF", "BUS_FLOOD", "SYSCALL_INJECT"];

export const BASE_CAN_IDS = [
  { id: "0x101", name: "VENT_PRESSURE", dlc: 16 },
  { id: "0x102", name: "FLOW_SENSOR", dlc: 16 },
  { id: "0x204", name: "VALVE_CTRL", dlc: 8 },
  { id: "0x310", name: "SYS_HEARTBEAT", dlc: 8 },
];

export function generateCanFrame(attackMode = "NORMAL") {
  const base = BASE_CAN_IDS[Math.floor(Math.random() * BASE_CAN_IDS.length)];
  const hexByte = () => Math.floor(Math.random() * 256).toString(16).padStart(2, "0").toUpperCase();

  if (attackMode === "CAN_SPOOF") {
    return {
      id: "0x7FF",
      name: "UNAUTH_UDS_SPOOF",
      dlc: 8,
      deltaMs: 2,
      syscallRisk: 0.25,
      data: Array.from({ length: 8 }, hexByte).join(" "),
      suspicious: true,
    };
  }
  if (attackMode === "BUS_FLOOD") {
    return {
      id: "0x000",
      name: "ARBITRATION_FLOOD",
      dlc: 64,
      deltaMs: 1,
      syscallRisk: 0.35,
      data: Array.from({ length: 12 }, hexByte).join(" ") + " ...",
      suspicious: true,
    };
  }
  if (attackMode === "SYSCALL_INJECT") {
    return {
      id: base.id,
      name: base.name,
      dlc: base.dlc,
      deltaMs: 18,
      syscallRisk: 0.92,
      data: Array.from({ length: 8 }, hexByte).join(" "),
      suspicious: true,
    };
  }
  return {
    id: base.id,
    name: base.name,
    dlc: base.dlc,
    deltaMs: 15 + Math.floor(Math.random() * 12),
    syscallRisk: 0.08 + Math.random() * 0.1,
    data: Array.from({ length: 8 }, hexByte).join(" "),
    suspicious: false,
  };
}

export function scoreCanWindow(frames) {
  if (!frames.length) return { label: "NORMAL", confidence: 0.95, score: 6 };
  const recent = frames.slice(0, 16);
  const spoofCount = recent.filter((f) => f.id === "0x7FF").length;
  const floodCount = recent.filter((f) => f.deltaMs <= 3 && f.dlc >= 32).length;
  const sysAvg = recent.reduce((a, b) => a + b.syscallRisk, 0) / recent.length;

  if (floodCount >= 3) return { label: "BUS_FLOOD", confidence: 0.96, score: 92 };
  if (spoofCount >= 2) return { label: "CAN_SPOOF", confidence: 0.94, score: 86 };
  if (sysAvg > 0.55) return { label: "SYSCALL_INJECT", confidence: 0.91, score: 84 };
  return { label: "NORMAL", confidence: 0.97, score: 8, engine: "HEURISTIC" };
}

let canOnnxSession = null;

export async function loadCanOnnxDetailed() {
  if (!window.ort) {
    return { ok: false, error: "ONNX Runtime Web (ort) failed to load from CDN." };
  }
  try {
    const res = await fetch("./can_anomaly.onnx", { method: "HEAD" });
    if (!res.ok) {
      return { ok: false, error: `Model file not found (HTTP ${res.status}).` };
    }
    canOnnxSession = await window.ort.InferenceSession.create("./can_anomaly.onnx", {
      executionProviders: ["wasm"],
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message || "Failed to initialize ONNX inference session." };
  }
}

export async function tryAutoLoadCanOnnx() {
  const res = await loadCanOnnxDetailed();
  return res.ok;
}

export async function scoreCanWindowWithOnnx(frames) {
  if (!canOnnxSession || frames.length < 32) {
    const fb = scoreCanWindow(frames);
    return { ...fb, engine: "HEURISTIC" };
  }
  const win = frames.slice(0, 32).reverse();
  const data = new Float32Array(4 * 32);
  for (let i = 0; i < 32; i++) {
    const f = win[i];
    const idVal = parseInt(f.id, 16) || 0x101;
    data[0 * 32 + i] = Math.min(1.0, idVal / 0x7FF);
    data[1 * 32 + i] = Math.min(1.0, f.dlc / 64.0);
    data[2 * 32 + i] = Math.min(1.0, f.deltaMs / 30.0);
    data[3 * 32 + i] = Math.min(1.0, f.syscallRisk);
  }
  const tensor = new window.ort.Tensor("float32", data, [1, 4, 32]);
  const out = await canOnnxSession.run({ telemetry: tensor });
  const logits = Array.from(out.logits.data);
  const maxL = Math.max(...logits);
  const exps = logits.map((v) => Math.exp(v - maxL));
  const sum = exps.reduce((a, b) => a + b, 0);
  const probs = exps.map((e) => e / sum);
  let bestIdx = 0;
  for (let i = 1; i < probs.length; i++) if (probs[i] > probs[bestIdx]) bestIdx = i;
  const label = ANOMALY_CLASSES[bestIdx] || "NORMAL";
  const riskScore = label === "NORMAL" ? Math.round((1 - probs[0]) * 30) : Math.round(65 + probs[bestIdx] * 35);
  return { label, confidence: probs[bestIdx], score: riskScore, engine: "ONNX 1D-CNN" };
}

export function detectMagicType(slice) {
  if (!slice || slice.length < 2) return "UNKNOWN";
  const b0 = slice[0], b1 = slice[1], b2 = slice[2] ?? 0, b3 = slice[3] ?? 0;
  if (b0 === 0x68 && b1 === 0x73 && b2 === 0x71 && b3 === 0x73) return "SQUASHFS"; // hsqs
  if (b0 === 0x73 && b1 === 0x71 && b2 === 0x73 && b3 === 0x68) return "SQUASHFS"; // sqsh
  if (b0 === 0x1f && b1 === 0x8b) return "GZIP";
  if (slice.length >= 6 && b0 === 0xfd && b1 === 0x37 && b2 === 0x7a && b3 === 0x58 && slice[4] === 0x5a && slice[5] === 0x00) return "XZ";
  if (b0 === 0x7f && b1 === 0x45 && b2 === 0x4c && b3 === 0x46) return "ELF";
  if (b0 === 0x27 && b1 === 0x05 && b2 === 0x19 && b3 === 0x56) return "UIMAGE";
  if (b0 === 0xd0 && b1 === 0x0d && b2 === 0xfe && b3 === 0xed) return "DTB";
  return "UNKNOWN";
}

/**
 * Compute Shannon entropy (0..8 bits/byte) and magic-byte type per section.
 * Flags a section as suspicious ONLY if entropy >= 7.2 AND type === "UNKNOWN".
 */
export function analyzeFirmwareEntropy(bytes, chunks = 32) {
  const len = bytes.length;
  if (!len) return { avgEntropy: 0, chunkEntropies: [], sections: [], suspiciousChunks: 0 };
  const effectiveChunks = Math.min(chunks, len);
  const chunkSize = Math.max(1, Math.floor(len / effectiveChunks));
  const chunkEntropies = [];
  const sections = [];
  let sum = 0;
  let suspiciousChunks = 0;

  for (let c = 0; c < effectiveChunks; c++) {
    const start = c * chunkSize;
    const end = c === effectiveChunks - 1 ? len : Math.min(len, start + chunkSize);
    const slice = bytes.subarray(start, end);
    const counts = new Uint32Array(256);
    for (let i = 0; i < slice.length; i++) counts[slice[i]]++;
    let ent = 0;
    for (let b = 0; b < 256; b++) {
      if (counts[b] > 0) {
        const p = counts[b] / slice.length;
        ent -= p * Math.log2(p);
      }
    }
    const rounded = +ent.toFixed(2);
    const magicType = detectMagicType(slice);
    const suspicious = rounded >= 7.2 && magicType === "UNKNOWN";
    chunkEntropies.push(rounded);
    sections.push({ index: c, start, end, entropy: rounded, magicType, suspicious });
    sum += rounded;
    if (suspicious) suspiciousChunks++;
  }
  return {
    avgEntropy: +(sum / chunkEntropies.length).toFixed(2),
    chunkEntropies,
    sections,
    suspiciousChunks,
  };
}
