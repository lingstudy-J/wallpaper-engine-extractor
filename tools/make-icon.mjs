// 生成应用图标：electron/assets/icon.ico（多尺寸 PNG 条目）+ icon.png(256)
// 纯 Node 实现：SDF 光栅化 + zlib PNG 编码，无第三方依赖
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(__dirname, '..', 'electron', 'assets');
fs.mkdirSync(outDir, { recursive: true });

function crc32(buf) {
  let c, crc = 0xFFFFFFFF;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xFF;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}
function encodePNG(rgba, w, h) {
  const stride = w * 4 + 1;
  const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    raw[y * stride] = 0;
    rgba.copy(raw, y * stride + 1, y * w * 4, (y + 1) * w * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))
  ]);
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mix = (a, b, t) => a + (b - a) * t;
function sdRoundRect(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - (hw - r), qy = Math.abs(py - cy) - (hh - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
function sdCircle(px, py, cx, cy, r) { return Math.hypot(px - cx, py - cy) - r; }
// 三角形 SDF（逆时针/顺时针均可，返回有符号距离）
function sdTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const e0x = bx - ax, e0y = by - ay, e1x = cx - bx, e1y = cy - by, e2x = ax - cx, e2y = ay - cy;
  const v0x = px - ax, v0y = py - ay, v1x = px - bx, v1y = py - by, v2x = px - cx, v2y = py - cy;
  const t0 = clamp((v0x * e0x + v0y * e0y) / (e0x * e0x + e0y * e0y), 0, 1);
  const t1 = clamp((v1x * e1x + v1y * e1y) / (e1x * e1x + e1y * e1y), 0, 1);
  const t2 = clamp((v2x * e2x + v2y * e2y) / (e2x * e2x + e2y * e2y), 0, 1);
  const p0x = v0x - e0x * t0, p0y = v0y - e0y * t0;
  const p1x = v1x - e1x * t1, p1y = v1y - e1y * t1;
  const p2x = v2x - e2x * t2, p2y = v2y - e2y * t2;
  const d0 = p0x * p0x + p0y * p0y, d1 = p1x * p1x + p1y * p1y, d2 = p2x * p2x + p2y * p2y;
  const s = Math.sign(e0x * e2y - e0y * e2x) || 1;
  const c0 = s * (v0x * e0y - v0y * e0x), c1 = s * (v1x * e1y - v1y * e1x), c2 = s * (v2x * e2y - v2y * e2x);
  const dmin = Math.min(d0, d1, d2);
  const inside = Math.min(c0, c1, c2);
  return inside > 0 ? -Math.sqrt(dmin) : Math.sqrt(dmin);
}

// 在 [0,1] 归一化坐标下绘制（返回 RGBA 0..255），supersample 抗锯齿
// 白色简约风：白→浅灰渐变圆角方块 + 墨色相框图形 + 一点强调蓝（太阳）+ 发丝描边
function renderIcon(size) {
  const SS = 4, N = size * SS;
  const out = Buffer.alloc(size * size * 4);
  const colTop = [255, 255, 255], colBot = [230, 233, 238];   // #ffffff -> #e6e9ee
  const ink = [23, 25, 29];                                     // #17191d
  const accent = [47, 95, 224];                                 // #2f5fe0
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const px = (x * SS + sx + 0.5) / N, py = (y * SS + sy + 0.5) / N;
          // 背景圆角方块
          const dBg = sdRoundRect(px, py, 0.5, 0.5, 0.47, 0.47, 0.215);
          const bgCov = clamp(0.5 - dBg * N, 0, 1);
          if (bgCov <= 0) continue;
          // 白色渐变（上方纯白 → 下方浅灰）
          const t = clamp((py - 0.08) / 0.9, 0, 1);
          let cr = mix(colTop[0], colBot[0], t), cg = mix(colTop[1], colBot[1], t), cb = mix(colTop[2], colBot[2], t);
          // 墨色图形：相框 / 山 / 底条
          const sw = 0.06; // 线宽
          const dFrame = Math.abs(sdRoundRect(px, py, 0.5, 0.45, 0.315, 0.255, 0.095)) - sw / 2;
          const dInner = sdRoundRect(px, py, 0.5, 0.45, 0.315 - sw, 0.255 - sw, 0.07);
          const dTri1 = sdTriangle(px, py, 0.245, 0.64, 0.415, 0.435, 0.585, 0.64);
          const dTri2 = sdTriangle(px, py, 0.495, 0.64, 0.63, 0.5, 0.765, 0.64);
          const dMount = Math.max(Math.min(dTri1, dTri2), dInner + 0.004);
          const dBar = sdRoundRect(px, py, 0.5, 0.845, 0.155, 0.032, 0.032);
          const dInkShape = Math.min(dFrame, dMount, dBar);
          const covInk = clamp(0.5 - dInkShape * N, 0, 1);
          cr = mix(cr, ink[0], covInk); cg = mix(cg, ink[1], covInk); cb = mix(cb, ink[2], covInk);
          // 强调色太阳（框内左上）
          const dSun = Math.max(sdCircle(px, py, 0.345, 0.37, 0.05), dInner + 0.004);
          const covSun = clamp(0.5 - dSun * N, 0, 1);
          cr = mix(cr, accent[0], covSun); cg = mix(cg, accent[1], covSun); cb = mix(cb, accent[2], covSun);
          // 发丝描边（墨色 18%）
          const bw = 0.014;
          const dEdge = Math.abs(dBg + bw / 2) - bw / 2;
          const covEdge = clamp(0.5 - dEdge * N, 0, 1) * 0.2;
          cr = mix(cr, ink[0], covEdge); cg = mix(cg, ink[1], covEdge); cb = mix(cb, ink[2], covEdge);
          r += cr * bgCov; g += cg * bgCov; b += cb * bgCov; a += bgCov;
        }
      }
      const k = SS * SS;
      const af = a / k;
      const o = (y * size + x) * 4;
      if (af > 0) {
        out[o] = Math.round(clamp(r / a, 0, 255));
        out[o + 1] = Math.round(clamp(g / a, 0, 255));
        out[o + 2] = Math.round(clamp(b / a, 0, 255));
        out[o + 3] = Math.round(clamp(af * 255, 0, 255));
      }
    }
  }
  return out;
}

function buildICO(entries) {
  const count = entries.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(count, 4);
  const dir = Buffer.alloc(16 * count);
  let offset = 6 + 16 * count;
  entries.forEach((e, i) => {
    const o = i * 16;
    dir[o] = e.size >= 256 ? 0 : e.size;
    dir[o + 1] = e.size >= 256 ? 0 : e.size;
    dir[o + 2] = 0; dir[o + 3] = 0;
    dir.writeUInt16LE(1, o + 4); dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(e.png.length, o + 8); dir.writeUInt32LE(offset, o + 12);
    offset += e.png.length;
  });
  return Buffer.concat([header, dir, ...entries.map(e => e.png)]);
}

const sizes = [256, 128, 64, 48, 32, 16];
const entries = sizes.map(s => ({ size: s, png: encodePNG(renderIcon(s), s, s) }));
const ico = buildICO(entries);
fs.writeFileSync(path.join(outDir, 'icon.ico'), ico);
fs.writeFileSync(path.join(outDir, 'icon.png'), entries[0].png);
console.log('icon.ico', ico.length, 'bytes; icon.png', entries[0].png.length, 'bytes; sizes', sizes.join(','));
