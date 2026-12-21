// 调查 scene.pkg 的 scene.json 可渲染对象结构
// 用法：node tools/survey-scene.mjs <id> [--all]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../src/core.js');
const an = require('../src/analyze.js');

const id = process.argv[2];
const showAll = process.argv.includes('--all');
const base = 'D:/Steam/steamapps/workshop/content/431960';
const pkgPath = path.join(base, id, 'scene.pkg');
function src(f) {
  return { size: fs.statSync(f).size, read(s, e) { const n = Math.min(e, fs.statSync(f).size) - s; const b = Buffer.alloc(n); const fd = fs.openSync(f, 'r'); fs.readSync(fd, b, 0, n, s); fs.closeSync(fd); return Promise.resolve(new Uint8Array(b.buffer, b.byteOffset, b.byteLength)); } };
}
const idx = await an.loadPkgIndex(src(pkgPath));
const by = {}; idx.entries.forEach(e => by[e.path.toLowerCase()] = e);
async function rj(p) {
  const e = by[p.toLowerCase()]; if (!e) return null;
  let t = core.utf8(await an.readEntry(idx, e)); if (t.charCodeAt(0) === 0xFEFF) t = t.slice(1);
  try { return JSON.parse(t); } catch (err) { return null; }
}
function val(v, def) {
  if (v === undefined || v === null) return def;
  if (typeof v === 'object') {
    if ('value' in v) return val(v.value, def);
    return def;
  }
  return v;
}
const sc = await rj('scene.json');
if (!sc) { console.log('no scene.json'); process.exit(0); }
console.log('ortho:', JSON.stringify(sc.general && sc.general.orthogonalprojection), 'zoom:', val(sc.general && sc.general.zoom, 1), 'clear:', sc.general && sc.general.clearcolor, 'clearEnabled:', sc.general && sc.general.clearenabled, 'cam:', JSON.stringify(sc.camera));
const objs = sc.objects || [];
const byId = {}; objs.forEach(o => byId[o.id] = o);
console.log('objects:', objs.length);
const kinds = {};
let imgCount = 0, visCount = 0;
for (const o of objs) {
  const k = o.image ? (String(o.image).startsWith('models/util/') ? 'util:' + path.basename(o.image) : 'image') : (o.particle ? 'particle' : (o.text !== undefined ? 'text' : 'group'));
  kinds[k] = (kinds[k] || 0) + 1;
  if (o.image) { imgCount++; const v = val(o.visible, true); if (v !== false) visCount++; }
}
console.log('kinds:', kinds, 'imageObjects:', imgCount, 'visibleImageObjects:', visCount);
if (showAll) {
  for (const o of objs) {
    if (!o.image) continue;
    const model = await rj(o.image);
    let mat = null, shader = '', blending = '', texs = [];
    if (model && model.material) {
      mat = await rj(model.material);
      if (mat && mat.passes && mat.passes[0]) { shader = mat.passes[0].shader; blending = mat.passes[0].blending; texs = mat.passes[0].textures || []; }
    }
    const fx = (o.effects || []).map(e => path.basename(path.dirname(e.file || '')) + ':' + val(e.visible, true)).join(',');
    console.log(`#${o.id} ${JSON.stringify(o.name || '')} p=${o.parent || '-'} vis=${JSON.stringify(val(o.visible, true))} org=${JSON.stringify(val(o.origin, ''))} size=${JSON.stringify(val(o.size, ''))} scale=${JSON.stringify(val(o.scale, ''))} ang=${JSON.stringify(val(o.angles, ''))} alpha=${JSON.stringify(val(o.alpha, ''))} color=${JSON.stringify(val(o.color, ''))} align=${o.alignment || ''} anchor=${o.anchor || ''} copybg=${!!o.copybackground} | ${o.image} => ${model ? (model.material || 'nomaterial') : 'NOMODEL'} | ${shader}/${blending}/tex=${texs.length}${texs.length && texs.length > 1 ? '[' + texs.join(';') + ']' : ''} | fx=${fx}`);
  }
}
