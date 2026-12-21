// Generate multi-resolution Windows (.ico) and macOS (.icns) icons for the original wave mark.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

function samplePixel(x, y, scale) {
  let hits = 0, ink = 0;
  for (let j = 0; j < 16; j++) {
    const sx = (x + ((j % 4) + 0.5) / 4) * scale - 32;
    const sy = (y + (Math.floor(j / 4) + 0.5) / 4) * scale - 32;
    if (Math.hypot(Math.max(0, Math.abs(sx) - 17), Math.max(0, Math.abs(sy) - 17)) > 14) continue;
    hits++;
    if ([4, 12, 19, 10, 4].some((h, b) => Math.hypot(sx + 0.16 * sy - 9.5 * (b - 2), Math.max(0, Math.abs(sy) - h)) < 3.2)) ink++;
  }
  const a = ink / Math.max(1, hits);
  return [
    Math.round(24 + 160 * a),
    Math.round(25 + 131 * a),
    Math.round(38 + 217 * a),
    Math.round((255 * hits) / 16),
  ];
}

// 1. Windows ICO (exact original bottom-up BGRA bitmaps)
const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const icoHeader = Buffer.alloc(6 + 16 * icoSizes.length);
icoHeader.writeUInt16LE(1, 2);
icoHeader.writeUInt16LE(icoSizes.length, 4);
let icoOffset = icoHeader.length;
const icoBlocks = icoSizes.map((n, k) => {
  const bmp = Buffer.alloc(40 + n * n * 4 + Math.ceil(n / 32) * 4 * n);
  bmp.writeUInt32LE(40);
  bmp.writeInt32LE(n, 4);
  bmp.writeInt32LE(n * 2, 8);
  bmp.writeUInt16LE(1, 12);
  bmp.writeUInt16LE(32, 14);
  bmp.writeUInt32LE(n * n * 4, 20);
  for (let i = 0; i < n * n; i++) {
    let hits = 0, ink = 0;
    for (let j = 0; j < 16; j++) {
      const x = ((i % n) + ((j % 4) + 0.5) / 4) * 64 / n - 32;
      const y = (n - (i / n | 0) - (Math.floor(j / 4) + 0.5) / 4) * 64 / n - 32;
      if (Math.hypot(Math.max(0, Math.abs(x) - 17), Math.max(0, Math.abs(y) - 17)) > 14) continue;
      hits++;
      if ([4, 12, 19, 10, 4].some((h, b) => Math.hypot(x + 0.16 * y - 9.5 * (b - 2), Math.max(0, Math.abs(y) - h)) < 3.2)) ink++;
    }
    const a = ink / Math.max(1, hits);
    [38 + 217 * a, 25 + 131 * a, 24 + 160 * a, 255 * hits / 16].forEach((v, j) => {
      bmp[40 + i * 4 + j] = Math.round(v);
    });
  }
  const p = 6 + k * 16;
  icoHeader[p] = icoHeader[p + 1] = n % 256;
  icoHeader.writeUInt16LE(1, p + 4);
  icoHeader.writeUInt16LE(32, p + 6);
  icoHeader.writeUInt32LE(bmp.length, p + 8);
  icoHeader.writeUInt32LE(icoOffset, p + 12);
  icoOffset += bmp.length;
  return bmp;
});

// 2. macOS ICNS (PNG-encoded chunks with standard macOS ~82% dock safe margin)
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 4, 'ascii');
  const body = Buffer.concat([head.subarray(4), data]);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([head, data, tail]);
}
function renderPng(size) {
  // Fit the 62x62 rounded mark into macOS's ~82% visual dock grid (~830/1024).
  const margin = size * 0.085;
  const inner = size - margin * 2;
  const scale = 64 / inner;
  const stride = 1 + size * 4;
  const raw = Buffer.alloc(stride * size);
  for (let row = 0; row < size; row++) {
    const base = row * stride;
    raw[base] = 0; // PNG filter type None
    for (let col = 0; col < size; col++) {
      const [r, g, b, a] = samplePixel(col - margin, row - margin, scale);
      const o = base + 1 + col * 4;
      raw[o] = r;
      raw[o + 1] = g;
      raw[o + 2] = b;
      raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // 8-bit
  ihdr[9] = 6; // RGBA
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const pngBySize = new Map([16, 32, 64, 128, 256, 512, 1024].map(n => [n, renderPng(n)]));
const icnsEntries = [
  ['icp4', 16],
  ['icp5', 32],
  ['icp6', 64],
  ['ic07', 128],
  ['ic08', 256],
  ['ic09', 512],
  ['ic10', 1024],
  ['ic11', 32],
  ['ic12', 64],
  ['ic13', 256],
  ['ic14', 512],
].map(([tag, size]) => {
  const png = pngBySize.get(size);
  const head = Buffer.alloc(8);
  head.write(tag, 0, 4, 'ascii');
  head.writeUInt32BE(8 + png.length, 4);
  return Buffer.concat([head, png]);
});
const icnsSize = 8 + icnsEntries.reduce((sum, buf) => sum + buf.length, 0);
const icnsHeader = Buffer.alloc(8);
icnsHeader.write('icns', 0, 4, 'ascii');
icnsHeader.writeUInt32BE(icnsSize, 4);

const dir = path.join(__dirname, '../assets');
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'Phonalyze.ico'), Buffer.concat([icoHeader, ...icoBlocks]));
fs.writeFileSync(path.join(dir, 'Phonalyze.icns'), Buffer.concat([icnsHeader, ...icnsEntries]));
console.log(`Phonalyze.ico (${icoOffset} bytes), Phonalyze.icns (${icnsSize} bytes)`);
