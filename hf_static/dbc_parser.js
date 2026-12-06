/* Minimal Vector .dbc parser & signal decoder (Intel little-endian @1 and Motorola big-endian @0) */

export function parseDbc(dbcText) {
  const messages = new Map();
  let currentMsg = null;

  const boRe = /^BO_\s+(\d+)\s+(\w+)\s*:\s*(\d+)\s+(\w+)/;
  const sgRe = /^SG_\s+(\w+)\s*:\s*(\d+)\|(\d+)@([01])([+-])\s*\(([^,]+),([^)]+)\)\s*\[[^\]]*\]\s*"([^"]*)"/;

  for (const rawLine of dbcText.split(/\r?\n/)) {
    const line = rawLine.trim();
    const bo = line.match(boRe);
    if (bo) {
      const id = Number(bo[1]);
      currentMsg = { id, hexId: `0x${id.toString(16).toUpperCase()}`, name: bo[2], dlc: Number(bo[3]), sender: bo[4], signals: [] };
      messages.set(id, currentMsg);
      continue;
    }
    const sg = line.match(sgRe);
    if (sg && currentMsg) {
      currentMsg.signals.push({
        name: sg[1],
        startBit: Number(sg[2]),
        length: Number(sg[3]),
        byteOrder: sg[4] === "1" ? "little" : "big",
        signed: sg[5] === "-",
        factor: Number(sg[6]),
        offset: Number(sg[7]),
        unit: sg[8],
      });
    }
  }
  return messages;
}

export function extractRawBits(bytes, startBit, length, byteOrder) {
  let raw = 0;
  if (byteOrder === "little") {
    for (let i = 0; i < length; i++) {
      const bitPos = startBit + i;
      const byteIdx = Math.floor(bitPos / 8);
      const bitInByte = bitPos % 8;
      if (byteIdx < bytes.length && ((bytes[byteIdx] >> bitInByte) & 1)) {
        raw |= 1 << i;
      }
    }
  } else {
    let byteIdx = Math.floor(startBit / 8);
    let bitInByte = startBit % 8;
    for (let i = 0; i < length; i++) {
      raw <<= 1;
      if (byteIdx < bytes.length && ((bytes[byteIdx] >> bitInByte) & 1)) {
        raw |= 1;
      }
      bitInByte--;
      if (bitInByte < 0) {
        bitInByte = 7;
        byteIdx++;
      }
    }
  }
  return raw >>> 0;
}

export function decodeCanFrameWithDbc(dbcMap, hexId, hexDataStr) {
  const numId = typeof hexId === "number" ? hexId : parseInt(hexId, 16);
  const msg = dbcMap.get(numId);
  if (!msg) return null;

  const bytes = hexDataStr
    .trim()
    .split(/\s+/)
    .filter((x) => /^[0-9a-fA-F]{2}$/.test(x))
    .map((x) => parseInt(x, 16));

  return {
    messageName: msg.name,
    signals: msg.signals.map((s) => {
      let raw = extractRawBits(bytes, s.startBit, s.length, s.byteOrder);
      if (s.signed && (raw & (1 << (s.length - 1)))) {
        raw -= 1 << s.length;
      }
      const value = +(raw * s.factor + s.offset).toFixed(3);
      return { name: s.name, value, unit: s.unit };
    }),
  };
}
