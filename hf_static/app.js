import { generateCanFrame, tryAutoLoadCanOnnx, scoreCanWindowWithOnnx, analyzeFirmwareEntropy } from "./twin_engine.js";
import { parseDbc, decodeCanFrameWithDbc } from "./dbc_parser.js";
import { decodeUdsPayload, decodeJ1939Id, computeCanFdTiming } from "./protocols.js";

// --- TABS ---
const tabs = document.querySelectorAll(".tab-btn");
const panes = document.querySelectorAll(".tab-pane");
tabs.forEach((btn) => {
  btn.addEventListener("click", () => {
    const t = btn.dataset.tab;
    tabs.forEach((b) => {
      b.className = b === btn
        ? "tab-btn px-3 py-2 rounded-lg bg-green-500 text-black font-bold"
        : "tab-btn px-3 py-2 rounded-lg bg-white/5 text-gray-300 hover:text-white";
    });
    panes.forEach((p) => p.classList.toggle("hidden", p.id !== `tab-${t}`));
  });
});

// --- TAB 1: CAN-FD OSCILLOSCOPE ---
let canMode = "NORMAL";
let activeDbc = new Map();
let liveFramesSeen = 0;
// Pre-seed 32 frames so ONNX 1D-CNN activates immediately on load instead of waiting 32 * 550ms (~17.6s)
const canHistory = Array.from({ length: 32 }, () => generateCanFrame("NORMAL"));
const scopeCanvas = document.getElementById("scope-canvas");
const sCtx = scopeCanvas.getContext("2d");

document.querySelectorAll(".can-mode").forEach((b) => {
  b.addEventListener("click", () => { canMode = b.dataset.mode; });
});

function drawScope(frame) {
  const w = scopeCanvas.width;
  const h = scopeCanvas.height;
  sCtx.fillStyle = "#030704";
  sCtx.fillRect(0, 0, w, h);

  // Differential CAN-H (top) & CAN-L (bottom)
  sCtx.strokeStyle = frame.suspicious ? "#ef4444" : "#22c55e";
  sCtx.lineWidth = 2;
  sCtx.beginPath();
  for (let x = 0; x < w; x += 12) {
    const bit = Math.random() > (frame.dlc > 16 ? 0.25 : 0.5) ? 1 : 0;
    const y = bit ? 35 : 68;
    if (x === 0) sCtx.moveTo(x, y);
    else sCtx.lineTo(x, y);
  }
  sCtx.stroke();

  sCtx.strokeStyle = "#06b6d4";
  sCtx.beginPath();
  for (let x = 0; x < w; x += 12) {
    const bit = Math.random() > 0.5 ? 1 : 0;
    const y = bit ? 115 : 82;
    if (x === 0) sCtx.moveTo(x, y);
    else sCtx.lineTo(x, y);
  }
  sCtx.stroke();
}

tryAutoLoadCanOnnx();

setInterval(async () => {
  const f = generateCanFrame(canMode);
  liveFramesSeen++;
  canHistory.unshift(f);
  if (canHistory.length > 32) canHistory.pop();
  drawScope(f);

  const diag = await scoreCanWindowWithOnnx(canHistory);
  const stEl = document.getElementById("can-state");
  stEl.textContent = diag.label;
  stEl.className = diag.label === "NORMAL" ? "text-xl font-bold text-green-400" : "text-xl font-bold text-red-400";
  const engEl = document.getElementById("can-engine");
  if (engEl) {
    const warmup = liveFramesSeen < 32 ? " (warm-up: synthetic baseline)" : "";
    engEl.textContent = `${diag.engine}${warmup}`;
    engEl.className = diag.engine === "ONNX 1D-CNN" ? "text-green-400 font-bold" : "text-amber-300";
  }
  document.getElementById("can-conf").textContent = `Confidence: ${Math.round(diag.confidence * 100)}% | Risk: ${diag.score}/100`;

  const framesEl = document.getElementById("can-frames");
  framesEl.innerHTML = "";
  canHistory.slice(0, 10).forEach((item) => {
    const row = document.createElement("div");
    const cls = item.suspicious ? "border-red-500/40 text-red-300" : "border-white/10 text-gray-300";
    row.className = `flex justify-between px-2.5 py-1.5 rounded bg-black/60 border ${cls}`;
    const left = document.createElement("span");
    const strong = document.createElement("strong");
    strong.textContent = item.id;
    left.appendChild(strong);
    left.append(` (${item.name})`);
    const right = document.createElement("span");
    const decoded = activeDbc.size ? decodeCanFrameWithDbc(activeDbc, item.id, item.data) : null;
    right.textContent = decoded
      ? decoded.signals.map((s) => `${s.name}:${s.value}${s.unit}`).join(" | ")
      : `DLC:${item.dlc} Δ${item.deltaMs}ms | ${item.data}`;
    row.append(left, right);
    framesEl.appendChild(row);
  });
}, 550);

function applyDbcText(text, label) {
  activeDbc = parseDbc(text);
  document.getElementById("dbc-status").textContent = `${activeDbc.size} msgs (${label})`;
}

document.getElementById("btn-load-dbc").addEventListener("click", async () => {
  const res = await fetch("./samples/medical_canfd.dbc");
  applyDbcText(await res.text(), "medical_canfd.dbc");
});

const dbcDrop = document.getElementById("dbc-drop");
const dbcFile = document.getElementById("dbc-file");
dbcDrop.addEventListener("click", () => dbcFile.click());
dbcDrop.addEventListener("dragover", (e) => { e.preventDefault(); dbcDrop.classList.add("border-green-400"); });
dbcDrop.addEventListener("dragleave", () => dbcDrop.classList.remove("border-green-400"));
dbcDrop.addEventListener("drop", async (e) => {
  e.preventDefault();
  dbcDrop.classList.remove("border-green-400");
  const f = e.dataTransfer.files[0];
  if (f) applyDbcText(await f.text(), f.name);
});
dbcFile.addEventListener("change", async (e) => {
  const f = e.target.files[0];
  if (f) applyDbcText(await f.text(), f.name);
});

// --- TAB 2: ARM64 QEMU CONSOLE ---
const qemuOut = document.getElementById("qemu-out");
qemuOut.textContent = "[    0.000000] Booting Linux on physical CPU 0x0000000000 [0x412fd050] (RK3568 ARM64)\n" +
  "[    1.142100] can: controller area network core (vcan0 / CAN-FD ready)\n" +
  "[    1.482004] input: rotary-encoder-evdev as /devices/platform/rotary/input/input0\n" +
  "root@rk3568-yocto:~# ";

function runQemuCmd(cmd) {
  const c = cmd.trim();
  if (!c) return;
  const responses = {
    help: "Available: uname -a, candump vcan0, ps, dmesg, clear",
    "uname -a": "Linux rk3568-yocto 6.6.32-poky-arm64 #1 SMP PREEMPT aarch64 GNU/Linux",
    "candump vcan0": "  vcan0  101   [16]  12 04 A8 00 44 19 ...\n  vcan0  204   [08]  01 00 FF 02 10 00 00 8A",
    ps: "  PID USER     COMMAND\n    1 root     /sbin/init\n  142 med      /usr/bin/anesthesia-qt6-hmi\n  188 med      /usr/bin/rotary-evdev-driver",
    dmesg: "[    1.14] vcan0: CAN-FD MTU=72\n[    1.48] rotary-evdev: mapped RIGHT->KEY_TAB LEFT->SHIFT+TAB CLICK->KEY_ENTER",
  };
  if (c === "clear") {
    qemuOut.textContent = "root@rk3568-yocto:~# ";
    return;
  }
  const out = responses[c] || `sh: ${c}: command simulated in sandbox (try 'help')`;
  qemuOut.textContent += `${c}\n${out}\nroot@rk3568-yocto:~# `;
  qemuOut.scrollTop = qemuOut.scrollHeight;
}

document.getElementById("qemu-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const inp = document.getElementById("qemu-cmd");
  runQemuCmd(inp.value);
  inp.value = "";
});
document.querySelectorAll(".q-btn").forEach((b) => {
  b.addEventListener("click", () => runQemuCmd(b.dataset.cmd));
});

// --- TAB 3: FIRMWARE ENTROPY ---
const entCanvas = document.getElementById("ent-canvas");
const eCtx = entCanvas.getContext("2d");

function renderEntropy(bytes, label) {
  const res = analyzeFirmwareEntropy(bytes, 32);
  document.getElementById("ent-summary").textContent =
    `${label} — Size: ${bytes.length} B | Avg Entropy: ${res.avgEntropy} bits/byte | High-Entropy Chunks (>=7.2): ${res.suspiciousChunks}/32`;

  const w = entCanvas.width;
  const h = entCanvas.height;
  eCtx.fillStyle = "#030704";
  eCtx.fillRect(0, 0, w, h);

  const barW = (w - 40) / res.sections.length;
  res.sections.forEach((sec, idx) => {
    const bh = (sec.entropy / 8.0) * (h - 30);
    eCtx.fillStyle = sec.suspicious ? "#ef4444" : sec.magicType !== "UNKNOWN" ? "#06b6d4" : sec.entropy >= 5.5 ? "#f59e0b" : "#22c55e";
    eCtx.fillRect(20 + idx * barW, h - bh - 15, Math.max(4, barW - 4), bh);
  });
}

document.getElementById("btn-ent-clean").addEventListener("click", () => {
  const buf = new Uint8Array(4096);
  for (let i = 0; i < buf.length; i++) buf[i] = (i * 7 + (i % 13)) % 64;
  renderEntropy(buf, "Clean Yocto RootFS Sample");
});

document.getElementById("btn-ent-packed").addEventListener("click", () => {
  const buf = new Uint8Array(4096);
  for (let i = 0; i < 2560; i++) buf[i] = (i * 5) % 48;
  crypto.getRandomValues(buf.subarray(2560)); // high-entropy packed payload
  renderEntropy(buf, "Firmware w/ Packed High-Entropy Region");
});

document.getElementById("fw-file").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  if (f.size > 25 * 1024 * 1024) {
    document.getElementById("ent-summary").textContent = "File too large (max 25 MB for in-browser entropy analysis).";
    return;
  }
  const arr = new Uint8Array(await f.arrayBuffer());
  renderEntropy(arr, f.name);
});

document.getElementById("btn-ent-clean").click();

// --- TAB 4: UDS / J1939 & CAN-FD BIT TIMING ---
function renderUds() {
  const r = decodeUdsPayload(document.getElementById("uds-input").value);
  document.getElementById("uds-out").textContent = r.error
    ? r.error
    : `${r.type} | ${r.serviceId} ${r.serviceName}${r.nrc ? ` | NRC ${r.nrc} (${r.nrcName})` : ""}${r.dataBytes?.length ? ` | Data: ${r.dataBytes.join(" ")}` : ""}`;
}
function renderJ1939() {
  const r = decodeJ1939Id(document.getElementById("j1939-input").value);
  document.getElementById("j1939-out").textContent = r.error
    ? r.error
    : `Prio:${r.priority} | PGN:${r.pgn} (${r.pgnHex}) | SA:${r.sourceAddress} | ${r.pgnName} — ${r.spnHint}`;
}
function renderBitTiming() {
  const res = computeCanFdTiming({
    clockMhz: Number(document.getElementById("bt-clk").value),
    nomPrescaler: Number(document.getElementById("bt-np").value),
    nomTseg1: Number(document.getElementById("bt-nt1").value),
    nomTseg2: Number(document.getElementById("bt-nt2").value),
    dataPrescaler: Number(document.getElementById("bt-dp").value),
    dataTseg1: Number(document.getElementById("bt-dt1").value),
    dataTseg2: Number(document.getElementById("bt-dt2").value),
  });
  document.getElementById("bt-out").textContent =
    `Nominal: ${res.nominal.bitrateKbps} kbps | BitTime: ${res.nominal.bitTimeNs} ns | SamplePt: ${res.nominal.samplePointPct}%\n` +
    `Data (BRS): ${res.data.bitrateKbps} kbps | BitTime: ${res.data.bitTimeNs} ns | SamplePt: ${res.data.samplePointPct}%`;
}
document.getElementById("btn-uds").addEventListener("click", renderUds);
document.getElementById("btn-j1939").addEventListener("click", renderJ1939);
document.getElementById("btn-bt-calc").addEventListener("click", renderBitTiming);
renderUds();
renderJ1939();
renderBitTiming();
