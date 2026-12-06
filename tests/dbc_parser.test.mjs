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

test("decodeCanFrameWithDbc matches Python cantools across 5 messages including Motorola @0", () => {
  const text = fs.readFileSync(new URL("./fixtures/vehicle_5msg.dbc", import.meta.url), "utf8");
  const map = parseDbc(text);
  assert.equal(map.size, 5);

  // Reference values generated via cantools 45.3.1 on tests/fixtures/vehicle_5msg.dbc
  const cases = [
    { id: "0x100", data: "40 1F 78 00 00 00 00 00", expected: { EngineRPM: 2000.0, CoolantTemp: 80 } },
    { id: "0x200", data: "19 64 1A 2C 00 00 00 00", expected: { WheelFL: 65.0, WheelFR: 67.0 } },
    { id: "0x300", data: "FF 9C 00 00 00 00 00 00", expected: { SteerAngle: -10.0 } },
    { id: "0x400", data: "31 00 00 00 00 00 00 00", expected: { BrakePressed: 1, GearPosition: 3 } },
    { id: "0x500", data: "64 00 00 F6 FF 00 00 00", expected: { PackVoltage: 400.0, PackCurrent: -1.0 } },
  ];

  for (const tc of cases) {
    const decoded = decodeCanFrameWithDbc(map, tc.id, tc.data);
    assert.ok(decoded, `Expected decoded result for ${tc.id}`);
    for (const sig of decoded.signals) {
      assert.equal(sig.value, tc.expected[sig.name], `Mismatch on ${tc.id}.${sig.name}`);
    }
  }
});
