/* UDS (ISO 14229) Decoder, J1939 29-bit ID Decoder & CAN-FD Bit-Timing Calculator */

export const UDS_SERVICES = {
  0x10: "DiagnosticSessionControl",
  0x22: "ReadDataByIdentifier",
  0x27: "SecurityAccess",
  0x2e: "WriteDataByIdentifier",
  0x31: "RoutineControl",
  0x34: "RequestDownload",
  0x35: "RequestUpload",
  0x36: "TransferData",
  0x37: "RequestTransferExit",
  0x3e: "TesterPresent",
};

export const UDS_NRC = {
  0x10: "generalReject",
  0x11: "serviceNotSupported",
  0x12: "subFunctionNotSupported",
  0x13: "incorrectMessageLengthOrInvalidFormat",
  0x22: "conditionsNotCorrect",
  0x31: "requestOutOfRange",
  0x33: "securityAccessDenied",
  0x35: "invalidKey",
  0x36: "exceededNumberOfAttempts",
  0x78: "responsePending",
};

export function decodeUdsPayload(hexStr) {
  const bytes = hexStr.trim().split(/\s+/).filter(Boolean).map((x) => parseInt(x, 16));
  if (!bytes.length || bytes.some(Number.isNaN)) return { error: "Invalid hex payload" };
  const sid = bytes[0];
  if (sid === 0x7f && bytes.length >= 3) {
    const reqSid = bytes[1];
    const nrc = bytes[2];
    return {
      type: "NEGATIVE_RESPONSE",
      serviceId: `0x${reqSid.toString(16).toUpperCase().padStart(2, "0")}`,
      serviceName: UDS_SERVICES[reqSid] || "UnknownService",
      nrc: `0x${nrc.toString(16).toUpperCase().padStart(2, "0")}`,
      nrcName: UDS_NRC[nrc] || "UnknownNRC",
    };
  }
  if (sid >= 0x50 && UDS_SERVICES[sid - 0x40]) {
    const base = sid - 0x40;
    return {
      type: "POSITIVE_RESPONSE",
      serviceId: `0x${base.toString(16).toUpperCase().padStart(2, "0")}`,
      serviceName: UDS_SERVICES[base],
      dataBytes: bytes.slice(1).map((b) => b.toString(16).toUpperCase().padStart(2, "0")),
    };
  }
  return {
    type: "REQUEST",
    serviceId: `0x${sid.toString(16).toUpperCase().padStart(2, "0")}`,
    serviceName: UDS_SERVICES[sid] || "UnknownService",
    dataBytes: bytes.slice(1).map((b) => b.toString(16).toUpperCase().padStart(2, "0")),
  };
}

const J1939_PGNS = {
  61444: { name: "EEC1 (Electronic Engine Controller 1)", spnHint: "SPN 190 (Engine Speed)" },
  65262: { name: "ET1 (Engine Temperature 1)", spnHint: "SPN 110 (Coolant Temp)" },
  65265: { name: "CCVS1 (Cruise Control/Vehicle Speed)", spnHint: "SPN 84 (Wheel Speed)" },
};

export function decodeJ1939Id(hexId) {
  const id = typeof hexId === "number" ? hexId : parseInt(hexId, 16);
  if (Number.isNaN(id) || id < 0 || id > 0x1fffffff) return { error: "Invalid 29-bit CAN ID" };
  const priority = (id >>> 26) & 0x7;
  const dp = (id >>> 24) & 0x1;
  const pf = (id >>> 16) & 0xff;
  const ps = (id >>> 8) & 0xff;
  const sa = id & 0xff;
  const pgn = pf >= 240 ? (dp << 16) | (pf << 8) | ps : (dp << 16) | (pf << 8);
  const info = J1939_PGNS[pgn] || { name: "Proprietary / Custom PGN", spnHint: "Check OEM DBC" };
  return {
    priority,
    pgn,
    pgnHex: `0x${pgn.toString(16).toUpperCase().padStart(4, "0")}`,
    sourceAddress: `0x${sa.toString(16).toUpperCase().padStart(2, "0")}`,
    pgnName: info.name,
    spnHint: info.spnHint,
  };
}

export function computeCanFdTiming({
  clockMhz = 80,
  nomPrescaler = 2,
  nomTseg1 = 63,
  nomTseg2 = 16,
  dataPrescaler = 1,
  dataTseg1 = 15,
  dataTseg2 = 4,
}) {
  const calc = (presc, t1, t2) => {
    const tqTotal = 1 + t1 + t2;
    const tqNs = (presc / clockMhz) * 1000;
    const bitTimeNs = tqTotal * tqNs;
    const bitrateKbps = +(1e6 / bitTimeNs).toFixed(2);
    const samplePointPct = +(((1 + t1) / tqTotal) * 100).toFixed(2);
    return { tqTotal, bitTimeNs: +bitTimeNs.toFixed(2), bitrateKbps, samplePointPct };
  };
  return {
    nominal: calc(nomPrescaler, nomTseg1, nomTseg2),
    data: calc(dataPrescaler, dataTseg1, dataTseg2),
  };
}
