import test from "node:test";
import assert from "node:assert/strict";
import {
  ANOMALY_CLASSES,
  generateCanFrame,
  scoreCanWindow,
  analyzeFirmwareEntropy,
} from "../hf_static/twin_engine.js";

test("generateCanFrame produces expected structures for all modes", () => {
  const normal = generateCanFrame("NORMAL");
  assert.equal(normal.suspicious, false);
  assert.ok(normal.deltaMs >= 15);

  const spoof = generateCanFrame("CAN_SPOOF");
  assert.equal(spoof.id, "0x7FF");
  assert.equal(spoof.suspicious, true);

  const flood = generateCanFrame("BUS_FLOOD");
  assert.equal(flood.id, "0x000");
  assert.equal(flood.dlc, 64);
  assert.equal(flood.suspicious, true);

  const sys = generateCanFrame("SYSCALL_INJECT");
  assert.ok(sys.syscallRisk > 0.8);
  assert.equal(sys.suspicious, true);
});

test("scoreCanWindow classifies normal, spoof, flood, and syscall windows", () => {
  assert.equal(scoreCanWindow([]).label, "NORMAL");

  const normalWin = Array.from({ length: 16 }, () => generateCanFrame("NORMAL"));
  assert.equal(scoreCanWindow(normalWin).label, "NORMAL");

  const spoofWin = Array.from({ length: 5 }, () => generateCanFrame("CAN_SPOOF"));
  assert.equal(scoreCanWindow(spoofWin).label, "CAN_SPOOF");

  const floodWin = Array.from({ length: 5 }, () => generateCanFrame("BUS_FLOOD"));
  assert.equal(scoreCanWindow(floodWin).label, "BUS_FLOOD");

  const sysWin = Array.from({ length: 5 }, () => generateCanFrame("SYSCALL_INJECT"));
  assert.equal(scoreCanWindow(sysWin).label, "SYSCALL_INJECT");
  assert.ok(ANOMALY_CLASSES.includes("SYSCALL_INJECT"));
});

test("analyzeFirmwareEntropy handles empty, uniform, high-entropy, and small buffers", () => {
  const empty = analyzeFirmwareEntropy(new Uint8Array(0));
  assert.equal(empty.avgEntropy, 0);
  assert.equal(empty.chunkEntropies.length, 0);

  const uniform = analyzeFirmwareEntropy(new Uint8Array(1024).fill(0x41), 16);
  assert.equal(uniform.avgEntropy, 0);
  assert.equal(uniform.suspiciousChunks, 0);

  const small = analyzeFirmwareEntropy(new Uint8Array([1, 2, 3, 4, 5]), 32);
  assert.equal(small.chunkEntropies.length, 5);

  const high = new Uint8Array(4096);
  for (let i = 0; i < high.length; i++) high[i] = i % 256;
  const highRes = analyzeFirmwareEntropy(high, 8);
  assert.equal(highRes.avgEntropy, 8);
  assert.equal(highRes.suspiciousChunks, 8);
});

test("analyzeFirmwareEntropy does NOT flag high-entropy SquashFS section, but flags high-entropy UNKNOWN", () => {
  const img = new Uint8Array(2048);
  // Section 0 (0..1024): SquashFS magic "hsqs" + high-entropy compressed data -> must NOT be flagged
  for (let i = 0; i < 1024; i++) img[i] = i % 256;
  img[0] = 0x68; img[1] = 0x73; img[2] = 0x71; img[3] = 0x73; // "hsqs"
  // Section 1 (1024..2048): Random/unknown high-entropy bytes -> MUST be flagged
  for (let i = 1024; i < 2048; i++) img[i] = (i * 131 + 17) % 256;

  const res = analyzeFirmwareEntropy(img, 2);
  assert.equal(res.sections[0].magicType, "SQUASHFS");
  assert.equal(res.sections[0].suspicious, false);
  assert.equal(res.sections[1].magicType, "UNKNOWN");
  assert.equal(res.sections[1].suspicious, true);
  assert.equal(res.suspiciousChunks, 1);
});

test("analyzeFirmwareEntropy detects real GZIP high-entropy fixture as non-suspicious", async () => {
  const fs = await import("node:fs");
  const gzBytes = new Uint8Array(fs.readFileSync(new URL("./fixtures/sample_high_entropy.gz", import.meta.url)));
  const res = analyzeFirmwareEntropy(gzBytes, 1);
  assert.equal(res.sections[0].magicType, "GZIP");
  assert.ok(res.sections[0].entropy > 7.2, `Expected high entropy > 7.2, got ${res.sections[0].entropy}`);
  assert.equal(res.sections[0].suspicious, false);
  assert.equal(res.suspiciousChunks, 0);
});
