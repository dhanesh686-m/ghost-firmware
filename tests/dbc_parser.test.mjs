import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { parseDbc, decodeCanFrameWithDbc } from "../hf_static/dbc_parser.js";

test("parseDbc parses messages and signals from sample medical_canfd.dbc", () => {
  const text = fs.readFileSync(new URL("../hf_static/samples/medical_canfd.dbc", import.meta.url), "utf8");
  const map = parseDbc(text);
  assert.equal(map.size, 4);
  const vent = map.get(0x101);
  assert.equal(vent.name, "VENT_PRESSURE");
  assert.equal(vent.signals.length, 2);
  assert.equal(vent.signals[0].unit, "cmH2O");
});

test("decodeCanFrameWithDbc decodes little-endian scaled signals", () => {
  const text = fs.readFileSync(new URL("../hf_static/samples/medical_canfd.dbc", import.meta.url), "utf8");
  const map = parseDbc(text);
  // AirwayPressure: raw = 300 (0x2C 0x01) -> 300 * 0.1 - 10 = 20.0 cmH2O
  // PeepPressure:   raw = 50  (0x32 0x00) -> 50 * 0.1 + 0 = 5.0 cmH2O
  const decoded = decodeCanFrameWithDbc(map, "0x101", "2C 01 32 00 00 00 00 00");
  assert.equal(decoded.messageName, "VENT_PRESSURE");
  assert.equal(decoded.signals[0].value, 20);
  assert.equal(decoded.signals[1].value, 5);
});
