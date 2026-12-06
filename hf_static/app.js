import {
  generateCanFrame,
  loadCanOnnxDetailed,
  scoreCanWindowWithOnnx,
  analyzeFirmwareEntropy,
} from "./twin_engine.js";
import { parseDbc, decodeCanFrameWithDbc } from "./dbc_parser.js";
import { decodeUdsPayload, decodeJ1939Id, computeCanFdTiming } from "./protocols.js";

// ============================================================================
// 1. ACCESSIBLE TABLIST & URL HASH PERSISTENCE
// ============================================================================
const tabButtons = Array.from(document.querySelectorAll('[role="tab"]'));
const tabPanels = Array.from(document.querySelectorAll('[role="tabpanel"]'));

const HASH_ALIASES = {
  canfd: "oscilloscope",
  oscilloscope: "oscilloscope",
  qemu: "console",
  console: "console",
  entropy: "entropy",
  protocols: "decoders",
  decoders: "decoders",
};

function activateTab(tabName, { focus = false, updateHash = true } = {}) {
  const target = HASH_ALIASES[tabName] || "oscilloscope";
  tabButtons.forEach((btn) => {
    const isSelected = btn.dataset.tab === target;
    btn.setAttribute("aria-selected", String(isSelected));
    btn.tabIndex = isSelected ? 0 : -1;
    if (isSelected && focus) btn.focus();
  });

  tabPanels.forEach((panel) => {
    panel.hidden = panel.id !== `tab-${target}`;
  });

  if (updateHash && window.location.hash !== `#${target}`) {
    history.replaceState(null, "", `#${target}`);
  }
}

tabButtons.forEach((btn, idx) => {
  btn.addEventListener("click", () => activateTab(btn.dataset.tab));
  btn.addEventListener("keydown", (e) => {
    let nextIdx = null;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % tabButtons.length;
    else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + tabButtons.length) % tabButtons.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = tabButtons.length - 1;

    if (nextIdx !== null) {
      e.preventDefault();
      activateTab(tabButtons[nextIdx].dataset.tab, { focus: true });
    }
  });
});

window.addEventListener("hashchange", () => {
  const raw = window.location.hash.replace(/^#/, "");
  activateTab(raw, { updateHash: false });
});

activateTab(window.location.hash.replace(/^#/, ""), { updateHash: false });

// ============================================================================
// 2. SINGLE SHARED DBC SIGNAL DECODER DRAWER
// ============================================================================
let activeDbc = new Map();

const btnToggleDbc = document.getElementById("btn-toggle-dbc");
const dbcDrawer = document.getElementById("dbc-drawer");
const dbcBadge = document.getElementById("dbc-badge");
const dbcStatus = document.getElementById("dbc-status");
const dbcDrop = document.getElementById("dbc-drop");
const dbcDropText = document.getElementById("dbc-drop-text");
const dbcFile = document.getElementById("dbc-file");
const btnLoadDbc = document.getElementById("btn-load-dbc");
const btnClearDbc = document.getElementById("btn-clear-dbc");

btnToggleDbc.addEventListener("click", () => {
  const expanded = btnToggleDbc.getAttribute("aria-expanded") === "true";
  btnToggleDbc.setAttribute("aria-expanded", String(!expanded));
  dbcDrawer.hidden = expanded;
});

function applyDbcText(text, label) {
  try {
    const parsed = parseDbc(text);
    if (!parsed.size) {
      dbcDrop.dataset.state = "error";
      dbcDropText.textContent = `No valid BO_ messages found in "${label}".`;
      return;
    }
    activeDbc = parsed;
    dbcBadge.textContent = `${activeDbc.size} msgs`;
    dbcStatus.textContent = `Loaded ${activeDbc.size} messages from ${label}`;
    dbcDrop.dataset.state = "done";
    dbcDropText.textContent = `Active: ${label} (${activeDbc.size} messages)`;
    btnClearDbc.hidden = false;
    renderFrameTable();
  } catch (err) {
    dbcDrop.dataset.state = "error";
    dbcDropText.textContent = `Failed to parse DBC: ${err?.message || "Invalid format"}`;
  }
}

btnClearDbc.addEventListener("click", () => {
  activeDbc = new Map();
  dbcBadge.textContent = "0 msgs";
  dbcStatus.textContent = "No DBC loaded (showing raw hex frames)";
  dbcDrop.dataset.state = "idle";
  dbcDropText.innerHTML = "Drop a <code>.dbc</code> file here or click to browse";
  btnClearDbc.hidden = true;
  dbcFile.value = "";
  renderFrameTable();
});

btnLoadDbc.addEventListener("click", async () => {
  try {
    const res = await fetch("./samples/medical_canfd.dbc");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    applyDbcText(await res.text(), "medical_canfd.dbc");
  } catch (err) {
    dbcDrop.dataset.state = "error";
    dbcDropText.textContent = `Could not load sample DBC (${err?.message || "network error"}).`;
  }
});

function wireDropzone(zoneEl, inputEl, onFile) {
  zoneEl.addEventListener("click", () => inputEl.click());
  zoneEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      inputEl.click();
    }
  });
  zoneEl.addEventListener("dragover", (e) => {
    e.preventDefault();
    zoneEl.dataset.state = "hover";
  });
  zoneEl.addEventListener("dragleave", () => {
    if (zoneEl.dataset.state === "hover") zoneEl.dataset.state = "idle";
  });
  zoneEl.addEventListener("drop", (e) => {
    e.preventDefault();
    const f = e.dataTransfer?.files?.[0];
    if (f) onFile(f);
    else zoneEl.dataset.state = "idle";
  });
  inputEl.addEventListener("change", (e) => {
    const f = e.target.files?.[0];
    if (f) onFile(f);
  });
}

wireDropzone(dbcDrop, dbcFile, async (file) => {
  applyDbcText(await file.text(), file.name);
});

// ============================================================================
// 3. ANOMALY STATUS PANEL, ONNX LOADING & FAULT INJECTION
// ============================================================================
let canMode = "NORMAL";
let liveFramesSeen = 0;
let scopePaused = false;
let onnxReady = false;
const MAX_FRAME_ROWS = 32;

// Pre-seed 32 frames so ONNX 1D-CNN activates immediately on load
const canHistory = Array.from({ length: MAX_FRAME_ROWS }, () => generateCanFrame("NORMAL"));

const onnxStatusBox = document.getElementById("onnx-status-box");
const onnxSpinner = document.getElementById("onnx-spinner");
const onnxSkeleton = document.getElementById("onnx-skeleton");
const onnxErrorMsg = document.getElementById("onnx-error-msg");
const btnOnnxRetry = document.getElementById("btn-onnx-retry");
const canEngineEl = document.getElementById("can-engine");

async function initOnnx() {
  onnxStatusBox.setAttribute("aria-busy", "true");
  onnxSpinner.hidden = false;
  onnxSkeleton.hidden = false;
  onnxErrorMsg.hidden = true;
  btnOnnxRetry.hidden = true;
  canEngineEl.textContent = "Loading ONNX model…";

  const result = await loadCanOnnxDetailed();
  onnxStatusBox.setAttribute("aria-busy", "false");
  onnxSpinner.hidden = true;
  onnxSkeleton.hidden = true;

  if (result.ok) {
    onnxReady = true;
    canEngineEl.textContent = "ONNX 1D-CNN Ready";
  } else {
    onnxReady = false;
    canEngineEl.textContent = "Heuristic Fallback Active";
    onnxErrorMsg.textContent = `${result.error} Using rule-based heuristic scoring.`;
    onnxErrorMsg.hidden = false;
    btnOnnxRetry.hidden = false;
  }
}

btnOnnxRetry.addEventListener("click", initOnnx);
initOnnx();

const STATUS_ICONS = {
  normal: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>`,
  warning: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`,
  anomaly: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polygon points="7.86 2 16.14 2 22 7.86 22 16.14 16.14 22 7.86 22 2 16.14 2 7.86 7.86 2"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`,
};

function updateAnomalyPanel(diag) {
  const statusCard = document.getElementById("can-status-card");
  const badge = document.getElementById("can-state-badge");
  const iconEl = document.getElementById("can-state-icon");
  const stateEl = document.getElementById("can-state");
  const confEl = document.getElementById("can-conf-text");
  const riskTextEl = document.getElementById("can-risk-text");
  const riskBarEl = document.getElementById("can-risk-bar");
  const riskFillEl = document.getElementById("can-risk-fill");

  let severity = "normal";
  let displayText = "NORMAL";
  if (diag.label !== "NORMAL") {
    severity = "anomaly";
    displayText = `ANOMALY: ${diag.label}`;
  } else if (diag.score >= 30) {
    severity = "warning";
    displayText = "WARNING";
  }

  statusCard.dataset.severity = severity;
  badge.className = `status-badge status-badge--${severity}`;
  iconEl.innerHTML = STATUS_ICONS[severity];
  stateEl.textContent = displayText;

  const pct = Math.round(diag.confidence * 100);
  confEl.textContent = `Confidence: ${pct}%`;
  riskTextEl.textContent = `${diag.score} / 100`;
  riskBarEl.setAttribute("aria-valuenow", String(diag.score));
  riskFillEl.style.width = `${Math.min(100, Math.max(0, diag.score))}%`;
  riskFillEl.dataset.severity = severity;

  if (onnxReady) {
    const warmup = liveFramesSeen < 32 ? " (warming up)" : "";
    canEngineEl.textContent = `${diag.engine}${warmup}`;
  }
}

// Fault Injection Radio Group
const radioCards = Array.from(document.querySelectorAll('#fault-radiogroup [role="radio"]'));
const btnStopInjection = document.getElementById("btn-stop-injection");

function setFaultMode(mode, { focus = false } = {}) {
  canMode = mode;
  radioCards.forEach((card) => {
    const active = card.dataset.mode === mode;
    card.setAttribute("aria-checked", String(active));
    if (active && focus) card.focus();
  });
  btnStopInjection.disabled = mode === "NORMAL";
}

radioCards.forEach((card, idx) => {
  card.addEventListener("click", () => setFaultMode(card.dataset.mode));
  card.addEventListener("keydown", (e) => {
    let nextIdx = null;
    if (e.key === "ArrowDown" || e.key === "ArrowRight") nextIdx = (idx + 1) % radioCards.length;
    else if (e.key === "ArrowUp" || e.key === "ArrowLeft") nextIdx = (idx - 1 + radioCards.length) % radioCards.length;

    if (nextIdx !== null) {
      e.preventDefault();
      setFaultMode(radioCards[nextIdx].dataset.mode, { focus: true });
    }
  });
});

btnStopInjection.addEventListener("click", () => setFaultMode("NORMAL"));

// ============================================================================
// 4. OSCILLOSCOPE & STICKY-HEADER FRAME TABLE
// ============================================================================
const scopeCanvas = document.getElementById("scope-canvas");
const sCtx = scopeCanvas.getContext("2d");
const btnScopeToggle = document.getElementById("btn-scope-toggle");
const scopeStatusHint = document.getElementById("scope-status-hint");
const framesBody = document.getElementById("can-frames-body");
const frameCountHint = document.getElementById("frame-count-hint");

btnScopeToggle.addEventListener("click", () => {
  scopePaused = !scopePaused;
  btnScopeToggle.setAttribute("aria-pressed", String(scopePaused));
  btnScopeToggle.textContent = scopePaused ? "Resume" : "Pause";
  scopeStatusHint.textContent = scopePaused ? "Paused" : "Live (550 ms/frame)";
});

function drawScope(frame) {
  const w = scopeCanvas.width;
  const h = scopeCanvas.height;
  const padL = 46;
  const padR = 14;
  const padT = 16;
  const padB = 26;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  sCtx.fillStyle = "#080b0f";
  sCtx.fillRect(0, 0, w, h);

  // Grid & Axis Labels
  sCtx.strokeStyle = "#1e293b";
  sCtx.lineWidth = 1;
  sCtx.font = "11px ui-monospace, monospace";
  sCtx.fillStyle = "#94a3b8";

  const yLevels = [
    { label: "5.0V", y: padT },
    { label: "2.5V", y: padT + plotH / 2 },
    { label: "0.0V", y: padT + plotH },
  ];
  yLevels.forEach((lvl) => {
    sCtx.beginPath();
    sCtx.moveTo(padL, lvl.y);
    sCtx.lineTo(w - padR, lvl.y);
    sCtx.stroke();
    sCtx.fillText(lvl.label, 6, lvl.y + 4);
  });

  sCtx.fillText("Time (ms) →", w - 92, h - 6);

  // CAN-H (dominant 3.5V, recessive 2.5V)
  const yDomH = padT + plotH * 0.25;
  const yRec = padT + plotH * 0.5;
  const yDomL = padT + plotH * 0.75;

  const bits = [];
  for (let x = 0; x <= plotW; x += 14) {
    bits.push(Math.random() > (frame.dlc > 16 ? 0.3 : 0.5) ? 1 : 0);
  }

  sCtx.strokeStyle = frame.suspicious ? "#f87171" : "#4ade80";
  sCtx.lineWidth = 2;
  sCtx.beginPath();
  bits.forEach((bit, idx) => {
    const x = padL + idx * 14;
    const y = bit ? yDomH : yRec;
    if (idx === 0) sCtx.moveTo(x, y);
    else {
      sCtx.lineTo(x, bits[idx - 1] ? yDomH : yRec);
      sCtx.lineTo(x, y);
    }
  });
  sCtx.stroke();

  // CAN-L (dominant 1.5V, recessive 2.5V)
  sCtx.strokeStyle = "#38bdf8";
  sCtx.lineWidth = 2;
  sCtx.beginPath();
  bits.forEach((bit, idx) => {
    const x = padL + idx * 14;
    const y = bit ? yDomL : yRec;
    if (idx === 0) sCtx.moveTo(x, y);
    else {
      sCtx.lineTo(x, bits[idx - 1] ? yDomL : yRec);
      sCtx.lineTo(x, y);
    }
  });
  sCtx.stroke();
}

function renderFrameTable() {
  framesBody.innerHTML = "";
  frameCountHint.textContent = `${canHistory.length} / ${MAX_FRAME_ROWS} rows`;

  if (!canHistory.length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 4;
    td.className = "table-empty";
    td.textContent = "Waiting for frames...";
    tr.appendChild(td);
    framesBody.appendChild(tr);
    return;
  }

  canHistory.slice(0, MAX_FRAME_ROWS).forEach((item) => {
    const tr = document.createElement("tr");
    if (item.suspicious) tr.className = "row-suspicious";

    const tdId = document.createElement("td");
    tdId.className = "mono";
    tdId.textContent = item.id;

    const tdName = document.createElement("td");
    tdName.textContent = item.name;

    const tdMeta = document.createElement("td");
    tdMeta.className = "mono";
    tdMeta.textContent = `${item.dlc}B / ${item.deltaMs}ms`;

    const tdPayload = document.createElement("td");
    tdPayload.className = "mono";
    const decoded = activeDbc.size ? decodeCanFrameWithDbc(activeDbc, item.id, item.data) : null;
    tdPayload.textContent = decoded
      ? decoded.signals.map((s) => `${s.name}: ${s.value}${s.unit}`).join(" | ")
      : item.data;

    tr.append(tdId, tdName, tdMeta, tdPayload);
    framesBody.appendChild(tr);
  });
}

async function tickCanBus() {
  if (scopePaused) return;
  const f = generateCanFrame(canMode);
  liveFramesSeen++;
  canHistory.unshift(f);
  if (canHistory.length > MAX_FRAME_ROWS) canHistory.pop();

  drawScope(f);
  renderFrameTable();

  const diag = await scoreCanWindowWithOnnx(canHistory);
  updateAnomalyPanel(diag);
}

drawScope(canHistory[0]);
renderFrameTable();
setInterval(tickCanBus, 550);

// ============================================================================
// 5. ARM64 QEMU CONSOLE (BOOT BANNER, HISTORY, AUTO-SCROLL, CLEAR)
// ============================================================================
const BOOT_BANNER =
  "[    0.000000] Booting Linux on physical CPU 0x0000000000 [0x412fd050] (RK3568 ARM64)\n" +
  "[    1.142100] can: controller area network core (vcan0 / CAN-FD ready)\n" +
  "[    1.482004] input: rotary-encoder-evdev as /devices/platform/rotary/input/input0\n" +
  "root@rk3568-yocto:~# ";

const qemuOut = document.getElementById("qemu-out");
const qemuCmdInput = document.getElementById("qemu-cmd");
const qemuForm = document.getElementById("qemu-form");
const btnQemuClear = document.getElementById("btn-qemu-clear");

const cmdHistory = [];
let historyIdx = -1;

qemuOut.textContent = BOOT_BANNER;

function runQemuCmd(rawCmd) {
  const c = rawCmd.trim();
  if (!c) return;

  cmdHistory.unshift(c);
  if (cmdHistory.length > 50) cmdHistory.pop();
  historyIdx = -1;

  if (c === "clear") {
    qemuOut.textContent = "root@rk3568-yocto:~# ";
    qemuOut.scrollTop = qemuOut.scrollHeight;
    return;
  }

  const responses = {
    help: "Available: uname -a, candump vcan0, ps, dmesg, clear",
    "uname -a": "Linux rk3568-yocto 6.6.32-poky-arm64 #1 SMP PREEMPT aarch64 GNU/Linux",
    "candump vcan0":
      "  vcan0  101   [16]  12 04 A8 00 44 19 00 00 1A 2B 3C 4D 5E 6F 70 81\n" +
      "  vcan0  204   [08]  01 00 FF 02 10 00 00 8A",
    ps:
      "  PID USER     COMMAND\n" +
      "    1 root     /sbin/init\n" +
      "  142 med      /usr/bin/anesthesia-qt6-hmi\n" +
      "  188 med      /usr/bin/rotary-evdev-driver",
    dmesg:
      "[    1.14] vcan0: CAN-FD MTU=72\n" +
      "[    1.48] rotary-evdev: mapped RIGHT->KEY_TAB LEFT->SHIFT+TAB CLICK->KEY_ENTER",
  };

  const out = responses[c] || `sh: ${c}: command simulated in sandbox (try 'help')`;
  qemuOut.textContent += `${c}\n${out}\nroot@rk3568-yocto:~# `;
  qemuOut.scrollTop = qemuOut.scrollHeight;
}

qemuForm.addEventListener("submit", (e) => {
  e.preventDefault();
  runQemuCmd(qemuCmdInput.value);
  qemuCmdInput.value = "";
});

qemuCmdInput.addEventListener("keydown", (e) => {
  if (e.key === "ArrowUp") {
    if (!cmdHistory.length) return;
    e.preventDefault();
    historyIdx = Math.min(cmdHistory.length - 1, historyIdx + 1);
    qemuCmdInput.value = cmdHistory[historyIdx];
  } else if (e.key === "ArrowDown") {
    if (historyIdx < 0) return;
    e.preventDefault();
    historyIdx--;
    qemuCmdInput.value = historyIdx >= 0 ? cmdHistory[historyIdx] : "";
  }
});

btnQemuClear.addEventListener("click", () => {
  qemuOut.textContent = "root@rk3568-yocto:~# ";
  qemuCmdInput.focus();
});

document.querySelectorAll(".chip-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const cmd = btn.dataset.cmd;
    qemuCmdInput.value = cmd;
    runQemuCmd(cmd);
    qemuCmdInput.value = "";
  });
});

// ============================================================================
// 6. FIRMWARE ENTROPY ANALYZER
// ============================================================================
const entCanvas = document.getElementById("ent-canvas");
const eCtx = entCanvas.getContext("2d");
const entDrop = document.getElementById("ent-drop");
const entDropTitle = document.getElementById("ent-drop-title");
const entDropSubtitle = document.getElementById("ent-drop-subtitle");
const fwFile = document.getElementById("fw-file");
const entProgressWrap = document.getElementById("ent-progress-wrap");
const entProgress = document.getElementById("ent-progress");
const entProgressPct = document.getElementById("ent-progress-pct");
const entSummary = document.getElementById("ent-summary");
const entFlaggedBody = document.getElementById("ent-flagged-body");

function drawEntropyChart(res) {
  const w = entCanvas.width;
  const h = entCanvas.height;
  const padL = 56;
  const padR = 20;
  const padT = 22;
  const padB = 28;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  eCtx.fillStyle = "#080b0f";
  eCtx.fillRect(0, 0, w, h);

  // Y-axis gridlines
  eCtx.font = "11px ui-monospace, monospace";
  eCtx.fillStyle = "#94a3b8";
  eCtx.strokeStyle = "#1e293b";
  eCtx.lineWidth = 1;

  for (let v = 0; v <= 8; v += 2) {
    const y = padT + plotH - (v / 8) * plotH;
    eCtx.beginPath();
    eCtx.moveTo(padL, y);
    eCtx.lineTo(w - padR, y);
    eCtx.stroke();
    eCtx.fillText(`${v} b/B`, 8, y + 4);
  }

  // Bars
  const count = Math.max(1, res.sections.length);
  const slotW = plotW / count;
  const barW = Math.max(4, slotW - 4);

  res.sections.forEach((sec, idx) => {
    const bh = (sec.entropy / 8.0) * plotH;
    eCtx.fillStyle = sec.suspicious
      ? "#f87171"
      : sec.magicType !== "UNKNOWN"
      ? "#38bdf8"
      : sec.entropy >= 5.5
      ? "#fbbf24"
      : "#4ade80";
    eCtx.fillRect(padL + idx * slotW + 2, padT + plotH - bh, barW, bh);
  });

  // 7.2 bits/byte Threshold Line
  const threshY = padT + plotH - (7.2 / 8.0) * plotH;
  eCtx.save();
  eCtx.strokeStyle = "#f87171";
  eCtx.lineWidth = 1.5;
  eCtx.setLineDash([6, 4]);
  eCtx.beginPath();
  eCtx.moveTo(padL, threshY);
  eCtx.lineTo(w - padR, threshY);
  eCtx.stroke();
  eCtx.restore();

  eCtx.fillStyle = "#f87171";
  eCtx.fillText("7.2 bits/byte threshold", padL + 8, threshY - 6);

  eCtx.fillStyle = "#94a3b8";
  eCtx.fillText(`Sections (1..${count})`, padL, h - 8);
}

function renderFlaggedSections(sections) {
  entFlaggedBody.innerHTML = "";
  const flagged = sections.filter((s) => s.suspicious);

  if (!flagged.length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 5;
    td.className = "table-empty";
    td.textContent = "No suspicious high-entropy unknown sections detected.";
    tr.appendChild(td);
    entFlaggedBody.appendChild(tr);
    return;
  }

  flagged.forEach((sec) => {
    const tr = document.createElement("tr");
    tr.className = "row-suspicious";

    const tdIdx = document.createElement("td");
    tdIdx.className = "mono";
    tdIdx.textContent = `#${sec.index + 1}`;

    const tdRange = document.createElement("td");
    tdRange.className = "mono";
    tdRange.textContent = `0x${sec.start.toString(16).toUpperCase()} – 0x${sec.end.toString(16).toUpperCase()}`;

    const tdEnt = document.createElement("td");
    tdEnt.className = "mono";
    tdEnt.textContent = `${sec.entropy} bits/byte`;

    const tdMagic = document.createElement("td");
    tdMagic.className = "mono";
    tdMagic.textContent = sec.magicType;

    const tdStatus = document.createElement("td");
    tdStatus.textContent = "FLAGGED";

    tr.append(tdIdx, tdRange, tdEnt, tdMagic, tdStatus);
    entFlaggedBody.appendChild(tr);
  });
}

function renderEntropyResult(bytes, label) {
  const res = analyzeFirmwareEntropy(bytes, 32);
  entSummary.textContent =
    `${label} — Size: ${bytes.length.toLocaleString()} B | Avg Entropy: ${res.avgEntropy} bits/byte | Flagged Sections (>= 7.2 UNKNOWN): ${res.suspiciousChunks} / ${res.sections.length}`;
  drawEntropyChart(res);
  renderFlaggedSections(res.sections);
}

document.getElementById("btn-ent-clean").addEventListener("click", () => {
  const buf = new Uint8Array(4096);
  for (let i = 0; i < buf.length; i++) buf[i] = (i * 7 + (i % 13)) % 64;
  entDrop.dataset.state = "done";
  entDropTitle.textContent = "Loaded sample: Clean Yocto RootFS (4 KB)";
  renderEntropyResult(buf, "Clean Yocto RootFS Sample");
});

document.getElementById("btn-ent-packed").addEventListener("click", () => {
  const buf = new Uint8Array(4096);
  for (let i = 0; i < 2560; i++) buf[i] = (i * 5) % 48;
  crypto.getRandomValues(buf.subarray(2560));
  entDrop.dataset.state = "done";
  entDropTitle.textContent = "Loaded sample: Firmware w/ Packed Backdoor (4 KB)";
  renderEntropyResult(buf, "Firmware w/ Packed High-Entropy Region");
});

wireDropzone(entDrop, fwFile, (file) => {
  if (file.size > 25 * 1024 * 1024) {
    entDrop.dataset.state = "error";
    entDropTitle.textContent = `File "${file.name}" exceeds 25 MB limit.`;
    entDropSubtitle.textContent = "Choose a smaller firmware image.";
    return;
  }

  entDrop.dataset.state = "processing";
  entDropTitle.textContent = `Processing ${file.name}…`;
  entProgressWrap.hidden = false;
  entProgress.value = 10;
  entProgressPct.textContent = "10%";

  const reader = new FileReader();
  reader.onprogress = (evt) => {
    if (evt.lengthComputable) {
      const pct = Math.min(90, Math.round((evt.loaded / evt.total) * 90));
      entProgress.value = pct;
      entProgressPct.textContent = `${pct}%`;
    }
  };
  reader.onerror = () => {
    entProgressWrap.hidden = true;
    entDrop.dataset.state = "error";
    entDropTitle.textContent = `Failed to read "${file.name}".`;
  };
  reader.onload = () => {
    entProgress.value = 100;
    entProgressPct.textContent = "100%";
    const arr = new Uint8Array(reader.result);
    renderEntropyResult(arr, file.name);
    entDrop.dataset.state = "done";
    entDropTitle.textContent = `Analyzed: ${file.name}`;
    setTimeout(() => {
      entProgressWrap.hidden = true;
    }, 300);
  };
  reader.readAsArrayBuffer(file);
});

// Initialize with clean sample
document.getElementById("btn-ent-clean").click();

// ============================================================================
// 7. UDS / J1939 DECODERS & CAN-FD BIT-TIMING CALCULATOR
// ============================================================================
const udsInput = document.getElementById("uds-input");
const udsErr = document.getElementById("uds-err");
const udsOut = document.getElementById("uds-out");

function renderUds() {
  const r = decodeUdsPayload(udsInput.value);
  if (r.error) {
    udsInput.setAttribute("aria-invalid", "true");
    udsErr.textContent = r.error;
    udsOut.textContent = "Fix the hex payload above to view decoded UDS fields.";
    return;
  }
  udsInput.setAttribute("aria-invalid", "false");
  udsErr.textContent = "";

  const dl = document.createElement("dl");
  dl.className = "kv-list";
  const rows = [
    ["Message Type", r.type],
    ["Service ID", `${r.serviceId} (${r.serviceName})`],
  ];
  if (r.nrc) rows.push(["Negative Response Code", `${r.nrc} (${r.nrcName})`]);
  if (r.dataBytes?.length) rows.push(["Data Bytes", r.dataBytes.join(" ")]);

  rows.forEach(([k, v]) => {
    const dt = document.createElement("dt");
    dt.textContent = k;
    const dd = document.createElement("dd");
    dd.textContent = v;
    dl.append(dt, dd);
  });
  udsOut.innerHTML = "";
  udsOut.appendChild(dl);
}

document.getElementById("uds-form").addEventListener("submit", (e) => {
  e.preventDefault();
  renderUds();
});

const j1939Input = document.getElementById("j1939-input");
const j1939Err = document.getElementById("j1939-err");
const j1939Out = document.getElementById("j1939-out");

function renderJ1939() {
  const r = decodeJ1939Id(j1939Input.value);
  if (r.error) {
    j1939Input.setAttribute("aria-invalid", "true");
    j1939Err.textContent = r.error;
    j1939Out.textContent = "Enter a valid 29-bit hex ID (0x00000000 – 0x1FFFFFFF).";
    return;
  }
  j1939Input.setAttribute("aria-invalid", "false");
  j1939Err.textContent = "";

  const dl = document.createElement("dl");
  dl.className = "kv-list";
  [
    ["Priority", String(r.priority)],
    ["PGN", `${r.pgn} (${r.pgnHex})`],
    ["Source Address", r.sourceAddress],
    ["PGN Name", r.pgnName],
    ["SPN Hint", r.spnHint],
  ].forEach(([k, v]) => {
    const dt = document.createElement("dt");
    dt.textContent = k;
    const dd = document.createElement("dd");
    dd.textContent = v;
    dl.append(dt, dd);
  });
  j1939Out.innerHTML = "";
  j1939Out.appendChild(dl);
}

document.getElementById("j1939-form").addEventListener("submit", (e) => {
  e.preventDefault();
  renderJ1939();
});

const BT_DEFAULTS = {
  "bt-clk": 80,
  "bt-np": 2,
  "bt-nt1": 63,
  "bt-nt2": 16,
  "bt-dp": 1,
  "bt-dt1": 15,
  "bt-dt2": 4,
};

const btErr = document.getElementById("bt-err");
const btOut = document.getElementById("bt-out");

function renderBitTiming() {
  const vals = {};
  let invalid = false;
  for (const id of Object.keys(BT_DEFAULTS)) {
    const el = document.getElementById(id);
    const num = Number(el.value);
    if (!Number.isFinite(num) || num <= 0) {
      el.setAttribute("aria-invalid", "true");
      invalid = true;
    } else {
      el.setAttribute("aria-invalid", "false");
      vals[id] = num;
    }
  }

  if (invalid) {
    btErr.textContent = "All timing parameters must be positive numbers greater than 0.";
    return;
  }
  btErr.textContent = "";

  const res = computeCanFdTiming({
    clockMhz: vals["bt-clk"],
    nomPrescaler: vals["bt-np"],
    nomTseg1: vals["bt-nt1"],
    nomTseg2: vals["bt-nt2"],
    dataPrescaler: vals["bt-dp"],
    dataTseg1: vals["bt-dt1"],
    dataTseg2: vals["bt-dt2"],
  });

  btOut.innerHTML = "";
  [
    { title: "Nominal Phase (Arbitration)", data: res.nominal },
    { title: "Data Phase (BRS)", data: res.data },
  ].forEach(({ title, data }) => {
    const box = document.createElement("div");
    box.className = "result-phase";
    const h4 = document.createElement("h4");
    h4.textContent = title;
    const dl = document.createElement("dl");
    dl.className = "kv-list";
    [
      ["Bit Rate", `${data.bitrateKbps} kbps`],
      ["Sample Point", `${data.samplePointPct}%`],
      ["Bit Time", `${data.bitTimeNs} ns`],
      ["Total TQ", `${data.tqTotal} TQ`],
    ].forEach(([k, v]) => {
      const dt = document.createElement("dt");
      dt.textContent = k;
      const dd = document.createElement("dd");
      dd.textContent = v;
      dl.append(dt, dd);
    });
    box.append(h4, dl);
    btOut.appendChild(box);
  });
}

document.getElementById("bt-form").addEventListener("submit", (e) => {
  e.preventDefault();
  renderBitTiming();
});

document.getElementById("btn-bt-reset").addEventListener("click", () => {
  for (const [id, val] of Object.entries(BT_DEFAULTS)) {
    document.getElementById(id).value = String(val);
  }
  renderBitTiming();
});

renderUds();
renderJ1939();
renderBitTiming();
