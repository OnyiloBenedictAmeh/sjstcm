// Small dependency-free QR encoder for short public verification URLs (QR v4-L).
const SIZE = 33;
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
let value = 1;
for (let i = 0; i < 255; i++) { EXP[i] = value; LOG[value] = i; value <<= 1; if (value & 0x100) value ^= 0x11d; }
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const mul = (a, b) => !a || !b ? 0 : EXP[LOG[a] + LOG[b]];

function makeCodewords(text) {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > 78) throw new Error("Verification URL is too long for the QR encoder.");
  const bits = [];
  const put = (n, count) => { for (let i = count - 1; i >= 0; i--) bits.push((n >>> i) & 1); };
  put(0b0100, 4); put(bytes.length, 8); for (const byte of bytes) put(byte, 8);
  for (let i = 0; i < Math.min(4, 640 - bits.length); i++) bits.push(0);
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((n, bit) => (n << 1) | bit, 0));
  for (let pad = 0; data.length < 80; pad++) data.push(pad % 2 ? 0x11 : 0xec);
  let generator = [1];
  for (let i = 0; i < 20; i++) { const next = Array(generator.length + 1).fill(0); generator.forEach((n, j) => { next[j] ^= n; next[j + 1] ^= mul(n, EXP[i]); }); generator = next; }
  const remainder = [...data, ...Array(20).fill(0)];
  for (let i = 0; i < 80; i++) { const factor = remainder[i]; if (factor) for (let j = 0; j < generator.length; j++) remainder[i + j] ^= mul(generator[j], factor); }
  return [...data, ...remainder.slice(80)];
}

export function qrSvg(text, quiet = 4) {
  const modules = Array.from({ length: SIZE }, () => Array(SIZE).fill(false));
  const reserved = Array.from({ length: SIZE }, () => Array(SIZE).fill(false));
  const set = (x, y, dark, reserve = true) => { if (x >= 0 && y >= 0 && x < SIZE && y < SIZE) { modules[y][x] = Boolean(dark); if (reserve) reserved[y][x] = true; } };
  const finder = (ox, oy) => { for (let y = -1; y <= 7; y++) for (let x = -1; x <= 7; x++) { const d = x >= 0 && x <= 6 && y >= 0 && y <= 6 && (x === 0 || x === 6 || y === 0 || y === 6 || (x >= 2 && x <= 4 && y >= 2 && y <= 4)); set(ox + x, oy + y, d); } };
  finder(0, 0); finder(SIZE - 7, 0); finder(0, SIZE - 7);
  for (let i = 8; i < SIZE - 8; i++) { set(i, 6, i % 2 === 0); set(6, i, i % 2 === 0); }
  for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(26 + x, 26 + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
  // Reserve both format information areas and the fixed dark module.
  for (let i = 0; i < 15; i++) {
    const a = i < 6 ? [8, i] : i < 8 ? [8, i + 1] : [8, SIZE - 15 + i];
    const b = i < 8 ? [SIZE - i - 1, 8] : i < 9 ? [15 - i, 8] : [14 - i, 8];
    set(...a, false); set(...b, false);
  }
  set(8, SIZE - 8, true);
  const code = makeCodewords(text), bits = code.flatMap(byte => Array.from({ length: 8 }, (_, bit) => (byte >>> (7 - bit)) & 1));
  let bit = 0, upward = true;
  for (let right = SIZE - 1; right > 0; right -= 2) {
    if (right === 6) right--;
    for (let step = 0; step < SIZE; step++) {
      const y = upward ? SIZE - 1 - step : step;
      for (let offset = 0; offset < 2; offset++) {
        const x = right - offset;
        if (reserved[y][x]) continue;
        const raw = bits[bit++] || 0;
        set(x, y, (raw ^ ((x + y) % 2 === 0 ? 1 : 0)) === 1);
      }
    }
    upward = !upward;
  }
  // Error correction level L and mask pattern 0; BCH format code XOR mask.
  let format = (0b01 << 3);
  let rem = format << 10;
  for (let i = 14; i >= 10; i--) if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  format = ((format << 10) | rem) ^ 0x5412;
  for (let i = 0; i < 15; i++) {
    const dark = ((format >>> i) & 1) === 1;
    const a = i < 6 ? [8, i] : i < 8 ? [8, i + 1] : [8, SIZE - 15 + i];
    const b = i < 8 ? [SIZE - i - 1, 8] : i < 9 ? [15 - i, 8] : [14 - i, 8];
    modules[a[1]][a[0]] = dark; modules[b[1]][b[0]] = dark;
  }
  modules[SIZE - 8][8] = true;
  const extent = SIZE + quiet * 2, path = [];
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) if (modules[y][x]) path.push(`M${x + quiet},${y + quiet}h1v1h-1z`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${extent} ${extent}" role="img" aria-label="Report verification QR code"><rect width="100%" height="100%" fill="white"/><path d="${path.join("")}" fill="black" shape-rendering="crispEdges"/></svg>`;
}
