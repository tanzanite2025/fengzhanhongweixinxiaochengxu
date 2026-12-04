/**
 * Dependency-free ISO/IEC 18004 QR Code encoder (Byte mode, ECC Level M, Versions 2–4)
 * for offline/LAN WeChat Mini Program QR scanning without third-party QR image APIs.
 */

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255]!;
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function buildRsGenerator(ecCount: number): number[] {
  let poly = [1];
  for (let i = 0; i < ecCount; i += 1) {
    const next = new Array<number>(poly.length + 1).fill(0);
    const root = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j += 1) {
      next[j]! ^= poly[j]!;
      next[j + 1]! ^= gfMul(poly[j]!, root);
    }
    poly = next;
  }
  return poly;
}

function computeRsEcc(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = buildRsGenerator(ecCount);
  const res = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i += 1) {
    const factor = data[i]! ^ res[0]!;
    res.copyWithin(0, 1);
    res[ecCount - 1] = 0;
    for (let j = 0; j < ecCount; j += 1) {
      res[j]! ^= gfMul(gen[j + 1]!, factor);
    }
  }
  return res;
}

interface VersionSpec {
  version: number;
  size: number;
  dataCodewords: number;
  ecCodewords: number;
  alignCenter: number;
}

const VERSIONS_M: VersionSpec[] = [
  { version: 2, size: 25, dataCodewords: 28, ecCodewords: 16, alignCenter: 18 },
  { version: 3, size: 29, dataCodewords: 44, ecCodewords: 26, alignCenter: 22 },
  { version: 4, size: 33, dataCodewords: 64, ecCodewords: 36, alignCenter: 26 }
];

function formatInfoBits(maskId: number): number {
  // ECC Level M = 00 -> data = (0 << 3) | maskId
  const data = maskId & 0x7;
  let rem = data << 10;
  const poly = 0x537;
  for (let bit = 14; bit >= 10; bit -= 1) {
    if (rem & (1 << bit)) {
      rem ^= poly << (bit - 10);
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function maskPredicate(maskId: number, r: number, c: number): boolean {
  switch (maskId) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function scoreMatrix(grid: Uint8Array, size: number): number {
  let penalty = 0;
  const at = (r: number, c: number) => grid[r * size + c]!;

  // N1: runs >= 5
  for (let r = 0; r < size; r += 1) {
    let runLen = 1;
    for (let c = 1; c < size; c += 1) {
      if (at(r, c) === at(r, c - 1)) {
        runLen += 1;
        if (runLen === 5) penalty += 3;
        else if (runLen > 5) penalty += 1;
      } else {
        runLen = 1;
      }
    }
  }
  for (let c = 0; c < size; c += 1) {
    let runLen = 1;
    for (let r = 1; r < size; r += 1) {
      if (at(r, c) === at(r - 1, c)) {
        runLen += 1;
        if (runLen === 5) penalty += 3;
        else if (runLen > 5) penalty += 1;
      } else {
        runLen = 1;
      }
    }
  }

  // N2: 2x2 blocks
  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const v = at(r, c);
      if (v === at(r, c + 1) && v === at(r + 1, c) && v === at(r + 1, c + 1)) {
        penalty += 3;
      }
    }
  }

  // N3: 1:1:3:1:1 patterns
  const p1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
  const p2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c <= size - 11; c += 1) {
      let m1 = true;
      let m2 = true;
      let m3 = true;
      let m4 = true;
      for (let k = 0; k < 11; k += 1) {
        if (at(r, c + k) !== p1[k]) m1 = false;
        if (at(r, c + k) !== p2[k]) m2 = false;
        if (at(c + k, r) !== p1[k]) m3 = false;
        if (at(c + k, r) !== p2[k]) m4 = false;
      }
      if (m1 || m2) penalty += 40;
      if (m3 || m4) penalty += 40;
    }
  }

  // N4: dark ratio balance
  let dark = 0;
  for (let i = 0; i < grid.length; i += 1) {
    if (grid[i]) dark += 1;
  }
  const pct = (dark * 100) / grid.length;
  const k = Math.floor(Math.abs(pct - 50) / 5);
  penalty += k * 10;

  return penalty;
}

export function generateQrMatrix(text: string): boolean[][] {
  const utf8 = new TextEncoder().encode(text);
  const spec = VERSIONS_M.find((v) => utf8.length <= v.dataCodewords - 2);
  if (!spec) {
    throw new Error('QR code payload exceeds supported length (max 62 bytes)');
  }

  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i -= 1) {
      bits.push((val >> i) & 1);
    }
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(utf8.length, 8);
  for (const b of utf8) pushBits(b, 8);

  const maxBits = spec.dataCodewords * 8;
  const termLen = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < termLen; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataBytes = new Uint8Array(spec.dataCodewords);
  for (let i = 0; i < bits.length / 8; i += 1) {
    let byte = 0;
    for (let b = 0; b < 8; b += 1) {
      byte = (byte << 1) | bits[i * 8 + b]!;
    }
    dataBytes[i] = byte;
  }
  let padIdx = 0;
  for (let i = bits.length / 8; i < spec.dataCodewords; i += 1) {
    dataBytes[i] = padIdx % 2 === 0 ? 0xec : 0x11;
    padIdx += 1;
  }

  const eccBytes = computeRsEcc(dataBytes, spec.ecCodewords);
  const allCodewords = new Uint8Array(dataBytes.length + eccBytes.length);
  allCodewords.set(dataBytes, 0);
  allCodewords.set(eccBytes, dataBytes.length);

  const size = spec.size;
  const isFunc = new Uint8Array(size * size);
  const base = new Uint8Array(size * size);

  const setFunc = (r: number, c: number, dark: boolean) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    isFunc[r * size + c] = 1;
    base[r * size + c] = dark ? 1 : 0;
  };

  const drawFinder = (r0: number, c0: number) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const inSep = dr === -1 || dr === 7 || dc === -1 || dc === 7;
        const dark =
          !inSep &&
          (dr === 0 ||
            dr === 6 ||
            dc === 0 ||
            dc === 6 ||
            (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFunc(r0 + dr, c0 + dc, dark);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Alignment pattern
  for (let dr = -2; dr <= 2; dr += 1) {
    for (let dc = -2; dc <= 2; dc += 1) {
      const dark = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
      setFunc(spec.alignCenter + dr, spec.alignCenter + dc, dark);
    }
  }

  // Timing patterns
  for (let i = 8; i <= size - 9; i += 1) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Dark module & reserve format info cells
  setFunc(size - 8, 8, true);
  for (let i = 0; i < 9; i += 1) {
    if (i !== 6) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i += 1) {
    setFunc(8, size - 8 + i, false);
    if (i < 7) setFunc(size - 7 + i, 8, false);
  }

  // Place bitstream
  let bitIdx = 0;
  const totalBits = allCodewords.length * 8;
  let upward = true;
  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol = 5;
    for (let step = 0; step < size; step += 1) {
      const r = upward ? size - 1 - step : step;
      for (const c of [rightCol, rightCol - 1]) {
        if (isFunc[r * size + c]) continue;
        let dark = false;
        if (bitIdx < totalBits) {
          const byte = allCodewords[bitIdx >> 3]!;
          dark = ((byte >> (7 - (bitIdx & 7))) & 1) === 1;
          bitIdx += 1;
        }
        base[r * size + c] = dark ? 1 : 0;
      }
    }
    upward = !upward;
  }

  // Pick optimal mask
  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestGrid = base;

  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = new Uint8Array(base);
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        if (!isFunc[r * size + c] && maskPredicate(mask, r, c)) {
          candidate[r * size + c] ^= 1;
        }
      }
    }
    const fmt = formatInfoBits(mask);
    for (let i = 0; i < 15; i += 1) {
      const bit = ((fmt >> i) & 1) === 1 ? 1 : 0;
      // Copy 1: top-left
      if (i < 6) candidate[i * size + 8] = bit;
      else if (i < 8) candidate[(i + 1) * size + 8] = bit;
      else candidate[8 * size + (14 - i)] = bit;
      // Copy 2: bottom-left & top-right
      if (i < 8) candidate[8 * size + (size - 1 - i)] = bit;
      else candidate[(size - 15 + i) * size + 8] = bit;
    }
    candidate[(size - 8) * size + 8] = 1;

    const score = scoreMatrix(candidate, size);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestGrid = candidate;
    }
  }
  void bestMask;

  const matrix: boolean[][] = [];
  for (let r = 0; r < size; r += 1) {
    const row: boolean[] = [];
    for (let c = 0; c < size; c += 1) {
      row.push(bestGrid[r * size + c] === 1);
    }
    matrix.push(row);
  }
  return matrix;
}
