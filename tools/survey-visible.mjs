// 统计每个 scene.pkg 在「默认相机静态视图」下的可见图层（含父级变换继承）与解码代价
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../src/core.js');
const an = require('../src/analyze.js');
const base = 'D:/Steam/steamapps/workshop/content/431960';

function src(f) {
  return { size: fs.statSync(f).size, read(s, e) { const n = Math.min(e, fs.statSync(f).size) - s; const b = Buffer.alloc(n); const fd = fs.openSync(f, 'r'); fs.readSync(fd, b, 0, n, s); fs.closeSync(fd); return Promise.resolve(new Uint8Array(b.buffer, b.byteOffset, b.byteLength)); } };
}
function val(v, def) {
  if (v === undefined || v === null) return def;
  if (typeof v === 'object') { if ('value' in v) return val(v.value, def); return def; }
  return v;
}
function vec(s, def) {
  if (Array.isArray(s)) return s;
  if (typeof s === 'string') { const a = s.trim().split(/\s+/).map(Number); if (a.length && a.every(x => isFinite(x))) return a; }
  return def;
}
const only = process.argv[2];
const dirs = fs.readdirSync(base).filter(d => fs.existsSync(path.join(base, d, 'scene.pkg'))).sort();
for (const id of dirs) {
  if (only && id !== only) continue;
  let idx;
  try { idx = await an.loadPkgIndex(src(path.join(base, id, 'scene.pkg'))); } catch (e) { continue; }
  const by = {}; idx.entries.forEach(e => by[e.path.toLowerCase()] = e);
  async function rj(p) {
    const e = by[String(p).toLowerCase()]; if (!e || e.length > 2e6) return null;
    try { let t = core.utf8(await an.readEntry(idx, e)); if (t.charCodeAt(0) === 0xFEFF) t = t.slice(1); return JSON.parse(t); } catch (err) { return null; }
  }
  const sc = await rj('scene.json'); if (!sc) continue;
  const objs = sc.objects || [];
  const byId = {}; objs.forEach(o => byId[o.id] = o);
  const ortho = sc.general && sc.general.orthogonalprojection || {};
  const VW = Number(ortho.width) || 1920, VH = Number(ortho.height) || 1080;
  const visCache = {};
  function isVis(o) {
    if (visCache[o.id] !== undefined) return visCache[o.id];
    let v = val(o.visible, true);
    if (v === undefined) v = true;
    if (v !== false && o.parent && byId[o.parent]) v = isVis(byId[o.parent]);
    visCache[o.id] = v;
    return v;
  }
  let nVisImg = 0, nHidImg = 0, nSolid = 0, nText = 0, nParticle = 0, nCompose = 0, nPost = 0, nSkip = 0, nMissingTex = 0;
  let texArea = 0; const texSet = new Set(); const notes = [];
  const shaders = {};
  for (const o of objs) {
    const vis = isVis(o);
    if (o.particle) { nParticle++; continue; }
    if (o.text !== undefined) { if (vis) nText++; continue; }
    if (!o.image) continue;
    const img = String(o.image).toLowerCase();
    if (img === 'models/util/composelayer.json') { nCompose++; continue; }
    if (img === 'models/util/fullscreenlayer.json') { nPost++; continue; }
    if (img === 'models/util/solidlayer.json') { if (vis) nSolid++; continue; }
    if (!vis) { nHidImg++; continue; }
    const model = await rj(o.image);
    if (!model || !model.material) { nSkip++; continue; }
    const mat = await rj(model.material);
    if (!mat || !mat.passes || !mat.passes.length) { nSkip++; continue; }
    const pass = mat.passes[0];
    shaders[pass.shader] = (shaders[pass.shader] || 0) + 1;
    const tn = (pass.textures || [])[0];
    if (!tn) { nSkip++; continue; }
    const name = String(tn).replace(/\\/g, '/').replace(/\.tex$/i, '');
    const te = by[('materials/' + name + '.tex').toLowerCase()] || by[(name + '.tex').toLowerCase()];
    if (!te) { nMissingTex++; notes.push('missing tex ' + tn + ' for ' + o.name); continue; }
    nVisImg++;
    if (!texSet.has(te.path)) {
      texSet.add(te.path);
      // 从 header 估算面积
      const head = await an.readEntry(idx, { absOffset: te.absOffset, length: Math.min(te.length, 256) });
      try { const t = core.parseTex(head, { partial: true }); texArea += t.imageWidth * t.imageHeight; } catch (e) { texArea += 1920 * 1080; }
    }
  }
  console.log(`${id}: view=${VW}x${VH} visImg=${nVisImg} hidImg=${nHidImg} solid=${nSolid} text=${nText} particle=${nParticle} compose=${nCompose} post=${nPost} skip=${nSkip} missTex=${nMissingTex} distinctTex=${texSet.size} decodeMP=${(texArea / 1e6).toFixed(1)} shaders=${JSON.stringify(shaders)}${notes.length ? ' | ' + notes.slice(0, 3).join('; ') : ''}`);
}
