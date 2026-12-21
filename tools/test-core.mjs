// 核心算法自测：node tools/test-core.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { decodePNG } from './pnglib.mjs';
const require = createRequire(import.meta.url);
const core = require('../src/core.js');

let passed = 0;
function ok(name, cond, extra) { assert.ok(cond, name + (extra ? ' :: ' + extra : '')); passed++; console.log('  ✓ ' + name); }

console.log('[1] CRC32 / PNG');
ok('crc32("123456789") === 0xCBF43926', core.crc32(new TextEncoder().encode('123456789')) === 0xCBF43926);
{
  const w = 37, h = 23;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4;
    rgba[o] = (x * 7 + y * 3) & 255; rgba[o + 1] = (x * x + y * 5) & 255; rgba[o + 2] = (x ^ (y * 9)) & 255; rgba[o + 3] = (x + y) % 3 === 0 ? 128 : 255;
  }
  const png = await core.encodePNG(rgba, w, h);
  ok('PNG 签名正确', png[0] === 0x89 && png[1] === 0x50 && png[2] === 0x4E && png[3] === 0x47);
  const dec = decodePNG(png);
  ok('PNG 解码尺寸一致', dec.width === w && dec.height === h);
  let diff = 0;
  for (let i = 0; i < rgba.length; i++) if (rgba[i] !== dec.rgba[i]) diff++;
  ok('PNG 像素逐字节无损', diff === 0, 'diff=' + diff);
}

console.log('[2] LZ4');
{
  // 字面量 "abc" + 回溯 offset=3 匹配 6 字节 → "abcabcabc"
  const block = new Uint8Array([0x32, 0x61, 0x62, 0x63, 0x03, 0x00]);
  const out = core.lz4Decompress(block, 9);
  ok('LZ4 字面量+重叠匹配', Buffer.from(out).toString() === 'abcabcabc', Buffer.from(out).toString());
  // 20 个字节全字面量（扩展长度）
  const lits = new Uint8Array(22); lits[0] = 0xF0; lits[1] = 5; for (let i = 0; i < 20; i++) lits[2 + i] = 65 + i;
  const out2 = core.lz4Decompress(lits, 20);
  ok('LZ4 扩展字面量长度', Buffer.from(out2).toString() === 'ABCDEFGHIJKLMNOPQRST', Buffer.from(out2).toString());
}

console.log('[3] DXT5 编码→解码 往返');
{
  // 测试用 DXT5 编码器（最小实现）：对每个 4x4 块取颜色极值端点 + alpha 极值
  function encDXT5(rgba, w, h) {
    const bw = Math.ceil(w / 4), bh = Math.ceil(h / 4);
    const out = new Uint8Array(bw * bh * 16);
    const px = (x, y) => { const o = (Math.min(y, h - 1) * w + Math.min(x, w - 1)) * 4; return [rgba[o], rgba[o + 1], rgba[o + 2], rgba[o + 3]]; };
    const to565 = (r, g, b) => ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);
    const from565 = (v) => { const r = (v >> 11) & 31, g = (v >> 5) & 63, b = v & 31; return [(r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2)]; };
    let p = 0;
    for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
      const block = out.subarray(p, p + 16); p += 16;
      // alpha
      let aMin = 255, aMax = 0;
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { const a = px(bx * 4 + x, by * 4 + y)[3]; aMin = Math.min(aMin, a); aMax = Math.max(aMax, a); }
      block[0] = aMax; block[1] = aMin;
      const ac = [aMax, aMin];
      if (aMax > aMin) { for (let i = 1; i <= 6; i++) ac.push(Math.round(((7 - i) * aMax + i * aMin) / 7)); }
      else { for (let i = 1; i <= 4; i++) ac.push(aMax); ac.push(0, 255); }
      let bitsLo = 0, bitsHi = 0;
      for (let i = 0; i < 16; i++) {
        const a = px(bx * 4 + (i % 4), by * 4 + Math.floor(i / 4))[3];
        let best = 0, bd = 1e9;
        for (let k = 0; k < 8; k++) { const d = Math.abs(ac[k] - a); if (d < bd) { bd = d; best = k; } }
        if (i < 8) bitsLo |= best << (3 * i); else bitsHi |= best << (3 * (i - 8));
      }
      block[2] = bitsLo & 255; block[3] = (bitsLo >> 8) & 255; block[4] = (bitsLo >> 16) & 255;
      block[5] = bitsHi & 255; block[6] = (bitsHi >> 8) & 255; block[7] = (bitsHi >> 16) & 255;
      // color
      let rMin = 255, gMin = 255, bMin = 255, rMax = 0, gMax = 0, bMax = 0;
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { const [r, g, b] = px(bx * 4 + x, by * 4 + y); rMin = Math.min(rMin, r); gMin = Math.min(gMin, g); bMin = Math.min(bMin, b); rMax = Math.max(rMax, r); gMax = Math.max(gMax, g); bMax = Math.max(bMax, b); }
      let c0 = to565(rMax, gMax, bMax), c1 = to565(rMin, gMin, bMin);
      if (c0 < c1) { const t = c0; c0 = c1; c1 = t; }
      block[8] = c0 & 255; block[9] = c0 >> 8; block[10] = c1 & 255; block[11] = c1 >> 8;
      const p0 = from565(c0), p1 = from565(c1);
      const pal = [p0, p1, [0, 0, 0].map((_, i) => Math.floor((2 * p0[i] + p1[i]) / 3)), [0, 0, 0].map((_, i) => Math.floor((p0[i] + 2 * p1[i]) / 3))];
      for (let y = 0; y < 4; y++) {
        let packed = 0;
        for (let x = 0; x < 4; x++) {
          const [r, g, b] = px(bx * 4 + x, by * 4 + y);
          let best = 0, bd = 1e9;
          for (let k = 0; k < 4; k++) { const d = Math.abs(pal[k][0] - r) + Math.abs(pal[k][1] - g) + Math.abs(pal[k][2] - b); if (d < bd) { bd = d; best = k; } }
          packed |= best << (2 * x);
        }
        block[12 + y] = packed;
      }
    }
    return out;
  }
  const w = 30, h = 18;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4;
    rgba[o] = 40 + x * 6; rgba[o + 1] = 90 + y * 8; rgba[o + 2] = 180 - x * 3; rgba[o + 3] = 255 - y * 10;
  }
  const dxt = encDXT5(rgba, w, h);
  const dec = core.decodeDXT(w, h, dxt, 'dxt5');
  let maxErrA = 0, sumErr = 0, n = 0;
  for (let i = 0; i < w * h; i++) {
    maxErrA = Math.max(maxErrA, Math.abs(dec[i * 4 + 3] - rgba[i * 4 + 3]));
    for (let c = 0; c < 3; c++) { sumErr += Math.abs(dec[i * 4 + c] - rgba[i * 4 + c]); n++; }
  }
  ok('DXT5 alpha 误差 ≤ 2', maxErrA <= 2, 'maxErrA=' + maxErrA);
  ok('DXT5 颜色平均误差 < 12', sumErr / n < 12, 'avg=' + (sumErr / n).toFixed(2));
}

console.log('[4] ZIP 打包');
{
  const files = [{ name: '壁纸/测试_1920x1080.txt', bytes: new TextEncoder().encode('hello 世界 ' + Date.now()) }, { name: 'b.bin', bytes: new Uint8Array([1, 2, 3, 4, 5]) }];
  const zip = core.buildZip(files);
  const tmp = path.join(os.tmpdir(), 'we_zip_test.zip');
  fs.writeFileSync(tmp, zip);
  const py = `import zipfile,sys\nz=zipfile.ZipFile(sys.argv[1]);\nassert z.testzip() is None\nnames=z.namelist()\nassert len(names)==2, names\nprint('PYOK', names[0], len(z.read(names[0])), len(z.read(names[1])))`;
  const out = execFileSync('python', ['-c', py, tmp]).toString();
  ok('Python zipfile 校验通过', out.startsWith('PYOK'), out.trim());
}

console.log('[5] 合成 pkg + TEX 往返');
{
  function buildTexRGBA(rgba, w, h) {
    const parts = [];
    const enc = new TextEncoder();
    const i32 = (v) => { const b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, v, true); return b; };
    parts.push(enc.encode('TEXV0005\0'), enc.encode('TEXI0001\0'));
    parts.push(i32(0), i32(0), i32(w), i32(h), i32(w), i32(h), i32(0));
    parts.push(enc.encode('TEXB0003\0'), i32(1), i32(-1));
    parts.push(i32(1), i32(w), i32(h), i32(0), i32(0), i32(rgba.length), rgba);
    return core.concatBytes(parts);
  }
  const w = 16, h = 8, rgba = new Uint8Array(w * h * 4).fill(200);
  const texBytes = buildTexRGBA(rgba, w, h);
  const tex = core.parseTex(texBytes);
  ok('TEX 头部字段正确', tex.format === 0 && tex.imageWidth === w && tex.imageHeight === h && tex.containerVersion === 3 && tex.imageFormat === -1);
  const dec = core.decodeTexPrimary(tex);
  ok('TEX 解码 RGBA 尺寸与像素一致', dec.kind === 'rgba' && dec.width === w && dec.height === h && dec.rgba[0] === 200);
  // partial 模式只读前 64 字节也能拿到元数据
  const meta = core.parseTex(texBytes.subarray(0, 128), { partial: true });
  ok('TEX partial 模式解析元数据', meta.imageWidth === w && meta.firstMip.width === w && meta.firstMip.byteLength === rgba.length);

  // 打包成 PKGV0007
  const enc = new TextEncoder();
  const i32 = (v) => { const b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, v, true); return b; };
  const str = (s) => { const b = enc.encode(s); return core.concatBytes([i32(b.length), b]); };
  const entries = [{ path: 'materials/a.tex', data: texBytes }, { path: 'scene.json', data: enc.encode('{"objects":[]}') }];
  let offset = 0; const table = []; const datas = [];
  for (const e of entries) { table.push(str(e.path), i32(offset), i32(e.data.length)); datas.push(e.data); offset += e.data.length; }
  const pkgBytes = core.concatBytes([str('PKGV0007'), i32(entries.length), ...table, ...datas]);
  const pkg = core.parsePkg(pkgBytes);
  ok('PKG 条目数与路径正确', pkg.entries.length === 2 && pkg.entries[0].path === 'materials/a.tex' && pkg.entries[1].path === 'scene.json');
  ok('PKG 条目数据一致', Buffer.compare(Buffer.from(pkg.entries[0].data), Buffer.from(texBytes)) === 0);
  const pkgHead = core.parsePkgHeader(pkgBytes.subarray(0, pkg.dataStart));
  ok('PKG 头部解析偏移一致', pkgHead.entries[0].absOffset === pkg.entries[0].absOffset && pkgHead.entries[1].data === undefined);
}

{
  const render = require('../src/render.js');
  const clock = { script: 'function update(){return new Date().getHours()}' };
  const objects = [
    { id: 1, text: clock }, { id: 2, text: { script: 'const d = new Date(); d.getDay()' } },
    { id: 3, text: '20:36' }, { id: 4, text: { script: 'new Date().getTime()' } },
    { id: 5, text: { script: 'new Date(2000, 0, 1).getFullYear()' } }
  ];
  const plan = render.buildScenePlan({'scene.json': { objects }}, {});
  assert.deepEqual(plan.layers.map(l => l.objId), [3, 4, 5]);
  ok('仅排除实时时钟和星期，保留固定日期、普通文字和计时器', plan.stats.clockOverlays === 2);
}

{
  const render = require('../src/render.js');
  const image = 'models/solid_instance_model_test.json';
  const layer = { image, size: '3840 2160', color: { value: '1 0.66275 0.69020' }, instance: { textures: ['util/white'] } };
  const objects = [
    { ...layer, id: 1 }, { ...layer, id: 2, visible: false },
    { ...layer, id: 3, instance: { textures: ['custom'] } },
    { ...layer, id: 4, instance: { ...layer.instance, usertextures: ['cover'] } },
    { ...layer, id: 5, effects: [{ file: 'effects/blur/effect.json' }] }
  ];
  const plan = render.buildScenePlan({'scene.json': { objects }, [image]: { instanced: true, solidlayer: true }}, {});
  assert.deepEqual(plan.layers.map(l => l.objId), [1]);
  ok('实例化纯色背景按原色渲染，排除隐藏、特效和用户贴图', plan.layers[0].color.map(c => Math.round(255*c)).join() === '255,169,176');
}

console.log('\n全部通过：' + passed + ' 项');
