// 验证 demo.js：合成演示壁纸 → 用 analyze 解析 → 解码候选 → 输出 PNG 供目视检查
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../src/core.js');
const an = require('../src/analyze.js');
const demo = require('../src/demo.js');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(__dirname, '..', 'out-test', 'demo');
fs.mkdirSync(outDir, { recursive: true });

const t0 = Date.now();
const files = await demo.buildDemoFiles();
console.log('demo files:', files.map(f => f.relPath + ' (' + f.file.size + ')').join('\n  '));
console.log('build ms:', Date.now() - t0);

const pkgVF = files.find(f => f.relPath.endsWith('scene.pkg'));
const pkgBuf = new Uint8Array(await pkgVF.file.arrayBuffer());
fs.writeFileSync(path.join(outDir, 'scene.pkg'), pkgBuf);

const res = await an.analyzeScenePkg(an.createBufferSource(pkgBuf));
console.log('sceneInfo:', JSON.stringify(res.sceneInfo), 'candidates:', res.candidates.length, 'failed:', res.failed.length);
for (const c of res.candidates) {
  console.log(`  #${c.rank} tier=${c.tier} ${c.width}x${c.height} ${c.kind} ${c.formatName}/${c.imageFormatName} score=${c.score} layer=${c.layerW}x${c.layerH} "${c.layerName}" :: ${c.path} [${c.reasons.join('; ')}]`);
}
const index = await an.loadPkgIndex(an.createBufferSource(pkgBuf));
for (const c of res.candidates.slice(0, 2)) {
  const entry = res.entries.find(e => e.path === c.path);
  const bytes = await an.readEntry(index, entry);
  const tex = core.parseTex(bytes);
  const dec = core.decodeTexPrimary(tex);
  if (dec.kind === 'imagefile') {
    fs.writeFileSync(path.join(outDir, 'main.' + dec.ext), dec.bytes);
    console.log('decode', c.path, '=> imagefile', dec.width + 'x' + dec.height, dec.ext, dec.bytes.length);
  } else {
    const png = await core.encodePNG(dec.rgba, dec.width, dec.height);
    fs.writeFileSync(path.join(outDir, 'cand' + c.rank + '.png'), png);
    console.log('decode', c.path, '=> rgba', dec.width + 'x' + dec.height, 'png', png.length);
  }
}
// web demo art
const art = files.find(f => f.relPath.endsWith('art.png'));
fs.writeFileSync(path.join(outDir, 'sunset.png'), new Uint8Array(await art.file.arrayBuffer()));
console.log('sunset art saved');
