// 生成 PNG 缩略图（带透明棋盘格背景）：node tools/thumb.mjs <outDir> <maxW> <file1> [file2...]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { decodePNG } from './pnglib.mjs';
const require = createRequire(import.meta.url);
const core = require('../src/core.js');

const [outDir, maxWArg, ...files] = process.argv.slice(2);
const maxW = parseInt(maxWArg, 10) || 520;
fs.mkdirSync(outDir, { recursive: true });

for (const f of files) {
  const img = decodePNG(new Uint8Array(fs.readFileSync(f)));
  const scale = Math.min(1, maxW / img.width);
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const out = new Uint8Array(w * h * 4);
  const bx = img.width / w, by = img.height / h;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      const x0 = Math.floor(x * bx), x1 = Math.min(img.width, Math.ceil((x + 1) * bx));
      const y0 = Math.floor(y * by), y1 = Math.min(img.height, Math.ceil((y + 1) * by));
      const sx = Math.max(1, Math.floor((x1 - x0) / 4)), sy = Math.max(1, Math.floor((y1 - y0) / 4));
      for (let yy = y0; yy < y1; yy += sy) for (let xx = x0; xx < x1; xx += sx) {
        const o = (yy * img.width + xx) * 4;
        r += img.rgba[o]; g += img.rgba[o + 1]; b += img.rgba[o + 2]; a += img.rgba[o + 3]; n++;
      }
      r /= n; g /= n; b /= n; a /= n;
      const checker = (((x >> 3) + (y >> 3)) & 1) ? 200 : 232;
      const al = a / 255;
      const o = (y * w + x) * 4;
      out[o] = Math.round(r * al + checker * (1 - al));
      out[o + 1] = Math.round(g * al + checker * (1 - al));
      out[o + 2] = Math.round(b * al + (checker - 12) * (1 - al));
      out[o + 3] = 255;
    }
  }
  const png = await core.encodePNG(out, w, h);
  const base = path.basename(f).replace(/\.png$/i, '') + '_thumb.png';
  fs.writeFileSync(path.join(outDir, base), png);
  console.log('thumb', base, w + 'x' + h, 'from', img.width + 'x' + img.height);
}
