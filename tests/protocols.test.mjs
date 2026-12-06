import test from "node:test";
import assert from "node:assert/strict";
import { decodeUdsPayload, decodeJ1939Id, computeCanFdTiming } from "../hf_static/protocols.js";

test("decodeUdsPayload decodes requests, positive responses, and NRCs", () => {
  const req = decodeUdsPayload("22 F1 90");
  assert.equal(req.type, "REQUEST");
  assert.equal(req.serviceName, "ReadDataByIdentifier");

  const pos = decodeUdsPayload("62 F1 90 41 42");
  assert.equal(pos.type, "POSITIVE_RESPONSE");
  assert.equal(pos.serviceId, "0x22");

  const neg = decodeUdsPayload("7F 27 33");
  assert.equal(neg.type, "NEGATIVE_RESPONSE");
  assert.equal(neg.serviceName, "SecurityAccess");
  assert.equal(neg.nrcName, "securityAccessDenied");
});

test("decodeJ1939Id extracts priority, PGN, SA, and SPN hint", () => {
  const res = decodeJ1939Id("0x0CF00400"); // PGN 61444 (0xF004), SA 0x00, Priority 3
  assert.equal(res.priority, 3);
  assert.equal(res.pgn, 61444);
  assert.equal(res.sourceAddress, "0x00");
  assert.ok(res.spnHint.includes("SPN 190"));
});

test("computeCanFdTiming computes nominal and data phase bitrates & sample points", () => {
  const t = computeCanFdTiming({ clockMhz: 80, nomPrescaler: 2, nomTseg1: 63, nomTseg2: 16, dataPrescaler: 1, dataTseg1: 15, dataTseg2: 4 });
  assert.equal(t.nominal.bitrateKbps, 500);
  assert.equal(t.nominal.samplePointPct, 80);
  assert.equal(t.data.bitrateKbps, 4000);
  assert.equal(t.data.samplePointPct, 80);
});
