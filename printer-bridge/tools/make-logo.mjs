// Gera a logo do cupom (preto e branco, com pontilhado) a partir de uma imagem colorida.
// Rodar na RAIZ do projeto (usa o sharp do site):
//   node printer-bridge/tools/make-logo.mjs public/brand/logo-sanduba-do-del.png printer-bridge/assets/logo-sanduba.bin 300
// Saída: arquivo .bin = 4 bytes (largura em bytes por linha, altura; uint16 LE) + pontos (1 = preto)
// e uma prévia .png ao lado, para conferir como sai no papel.
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const [input, output, widthArg = '300'] = process.argv.slice(2);
if (!input || !output) { console.error('Uso: make-logo.mjs <imagem> <saida.bin> [largura em pontos]'); process.exit(1); }
const width = Math.ceil(Number(widthArg) / 8) * 8;

const { data, info } = await sharp(input)
  .flatten({ background: '#ffffff' })
  .resize({ width, fit: 'inside' })
  .grayscale()
  .normalise()
  .linear(1.25, -20) // um pouco mais de contraste: térmica não tem cinza
  .raw()
  .toBuffer({ resolveWithObject: true });

const w = info.width; const h = info.height;
const px = Float32Array.from(data);
const black = new Uint8Array(w * h);
// Floyd–Steinberg: cinza vira pontilhado
for (let y = 0; y < h; y++) {
  for (let x = 0; x < w; x++) {
    const i = y * w + x;
    const old = px[i];
    const val = old < 128 ? 0 : 255;
    black[i] = val === 0 ? 1 : 0;
    const err = old - val;
    if (x + 1 < w) px[i + 1] += (err * 7) / 16;
    if (y + 1 < h) {
      if (x > 0) px[i + w - 1] += (err * 3) / 16;
      px[i + w] += (err * 5) / 16;
      if (x + 1 < w) px[i + w + 1] += err / 16;
    }
  }
}

const bytesPerRow = Math.ceil(w / 8);
const out = Buffer.alloc(4 + bytesPerRow * h);
out.writeUInt16LE(bytesPerRow, 0);
out.writeUInt16LE(h, 2);
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
  if (black[y * w + x]) out[4 + y * bytesPerRow + (x >> 3)] |= 0x80 >> (x & 7);
}
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, out);

const preview = Buffer.from(black.map((b) => (b ? 0 : 255)));
await sharp(preview, { raw: { width: w, height: h, channels: 1 } }).png().toFile(output.replace(/\.bin$/, '-previa.png'));
console.log(`Logo: ${w}x${h} pontos -> ${output}`);
