#!/usr/bin/env node
/* Gera icons/icon{16,32,48,128}.png sem dependências: quadrado verde-azulado
 * de cantos arredondados com uma planilha branca (cabeçalho e grade).
 * Uso: npm run icons */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const FUNDO = [15, 118, 110]; // teal-700
const BRANCO = [255, 255, 255];
const CABECALHO = [153, 246, 228]; // teal-200
const SS = 4; // supersampling para anti-aliasing

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bits por canal
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y += 1) {
    raw[y * (size * 4 + 1)] = 0; // filtro "none"
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const insideRoundRect = (x, y, x0, y0, x1, y1, r) => {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};

/* Cor do ponto (x, y) em 0..1, ou null (transparente). */
function cor(x, y, size) {
  if (!insideRoundRect(x, y, 0.02, 0.02, 0.98, 0.98, 0.2)) return null;
  const [x0, y0, x1, y1] = [0.2, 0.2, 0.8, 0.8];
  if (!insideRoundRect(x, y, x0, y0, x1, y1, 0.04)) return FUNDO;
  const linha = size <= 16 ? 0.07 : 0.045; // espessura da grade
  const cab = y0 + 0.16;
  if (y < cab) return CABECALHO;
  // grade: 3 faixas abaixo do cabeçalho e 2 colunas (a primeira mais estreita)
  const linhasY = [cab, cab + (y1 - cab) / 3, cab + (2 * (y1 - cab)) / 3];
  const colX = x0 + (x1 - x0) * 0.38;
  if (linhasY.some((ly) => Math.abs(y - ly) < linha / 2) || Math.abs(x - colX) < linha / 2) return FUNDO;
  return BRANCO;
}

function render(size) {
  const rgba = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let r = 0; let g = 0; let b = 0; let a = 0;
      for (let sy = 0; sy < SS; sy += 1) {
        for (let sx = 0; sx < SS; sx += 1) {
          const c = cor((px + (sx + 0.5) / SS) / size, (py + (sy + 0.5) / SS) / size, size);
          if (c) { r += c[0]; g += c[1]; b += c[2]; a += 1; }
        }
      }
      const i = (py * size + px) * 4;
      if (a) { rgba[i] = r / a; rgba[i + 1] = g / a; rgba[i + 2] = b / a; rgba[i + 3] = (255 * a) / (SS * SS); }
    }
  }
  return encodePng(size, rgba);
}

fs.mkdirSync(path.join(__dirname, '..', 'icons'), { recursive: true });
for (const size of [16, 32, 48, 128]) {
  fs.writeFileSync(path.join(__dirname, '..', 'icons', `icon${size}.png`), render(size));
}
console.log('✔ ícones gerados em icons/');
