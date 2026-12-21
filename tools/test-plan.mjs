// 验证 WERender.buildScenePlan 对真实壁纸生成的渲染计划
// 用法：node tools/test-plan.mjs [id ...]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../src/core.js');
const an = require('../src/analyze.js');
const render = require('../src/render.js');
const base = 'D:/Steam/steamapps/workshop/content/431960';
function src(f) {
  return { size: fs.statSync(f).size, read(s, e) { const n = Math.min(e, fs.statSync(f).size) - s; const b = Buffer.alloc(n); const fd = fs.openSync(f, 'r'); fs.readSync(fd, b, 0, n, s); fs.closeSync(fd); return Promise.resolve(new Uint8Array(b.buffer, b.byteOffset, b.byteLength)); } };
}
const ids = process.argv.slice(2).length ? process.argv.slice(2) : fs.readdirSync(base).filter(d => fs.existsSync(path.join(base, d, 'scene.pkg'))).sort();
for (const id of ids) {
  const idx = await an.loadPkgIndex(src(path.join(base, id, 'scene.pkg')));
  const by = {}; idx.entries.forEach(e => by[e.path.toLowerCase()] = e);
  const je = idx.entries.filter(e => /\.json$/i.test(e.path) && e.length <= 2 * 1024 * 1024 && !/^shaders\//i.test(e.path) && !/^particles\//i.test(e.path));
  const jsonMap = {};
  await an.mapLimit(je, 8, async e => {
    try { let t = core.utf8(await an.readEntry(idx, e)); if (t.charCodeAt(0) === 0xFEFF) t = t.slice(1); jsonMap[e.path] = JSON.parse(t); } catch (err) {}
  });
  const plan = render.buildScenePlan(jsonMap, by);
  if (!plan) { console.log(id, 'no scene.json'); continue; }
  const s = plan.stats;
  console.log(`\n${id}: view=${plan.width}x${plan.height} zoom=${plan.zoom} cam=(${plan.camX},${plan.camY}) clear=${plan.clear.enabled ? plan.clear.color.map(x => x.toFixed(2)).join(',') : 'off'} | available=${plan.available} layers=${plan.layers.length} | hidden=${s.hidden} text=${s.text} particle=${s.particle} util=${s.util} sprites=${s.sprites} effect=${s.effect} skipped=${s.skipped} missingTex=${s.missingTex} fxLayers=${s.fxLayers}`);
  if (plan.available && (process.argv.includes('--v') || ids.length <= 3)) {
    plan.layers.forEach((L, i) => {
      console.log(`   [${i}] ${L.name} tex=${L.texPath} pos=(${L.x.toFixed(1)}, ${L.y.toFixed(1)}) rot=${L.rot.toFixed(2)} scale=(${L.sx.toFixed(3)}, ${L.sy.toFixed(3)}) size=${L.w}x${L.h} align=${L.align} alpha=${L.alpha} color=${L.color.join(',')} blend=${L.blending} fx=${L.fx.join('+')}`);
    });
  }
}
