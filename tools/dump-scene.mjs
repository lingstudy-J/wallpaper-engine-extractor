// 查看真实 scene.pkg 里的 scene.json / models / materials JSON
// 用法：node tools/dump-scene.mjs <id> [scene|models|materials|effects|all] [--limit=N]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../src/core.js');
const analyze = require('../src/analyze.js');

const id = process.argv[2];
const mode = process.argv[3] || 'scene';
const limitArg = process.argv.find(a => a.startsWith('--limit='));
const limit = limitArg ? Number(limitArg.split('=')[1]) : 3;
const base = 'D:/Steam/steamapps/workshop/content/431960';
const pkgPath = path.join(base, id, 'scene.pkg');

function fsSource(file) {
  return {
    size: fs.statSync(file).size,
    read(start, end) {
      const len = Math.min(end, fs.statSync(file).size) - start;
      const buf = Buffer.alloc(len);
      const fd = fs.openSync(file, 'r');
      fs.readSync(fd, buf, 0, len, start);
      fs.closeSync(fd);
      return Promise.resolve(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
    }
  };
}
const index = await analyze.loadPkgIndex(fsSource(pkgPath));
const entries = index.entries;
const jsonEntries = entries.filter(e => /\.json$/i.test(e.path));
async function readJson(e) {
  const bytes = await analyze.readEntry(index, e);
  let t = core.utf8(bytes);
  if (t.charCodeAt(0) === 0xFEFF) t = t.slice(1);
  try { return JSON.parse(t); } catch (err) { return { __parseError: err.message }; }
}
console.log('entries:', entries.length, 'json:', jsonEntries.length);
console.log('json files:', jsonEntries.map(e => e.path + '(' + e.length + ')').join(', ').slice(0, 1500));

if (mode === 'scene' || mode === 'all') {
  const se = entries.find(e => e.path.toLowerCase() === 'scene.json');
  if (se) {
    const sc = await readJson(se);
    console.log('\n=== scene.json keys:', Object.keys(sc).join(', '));
    console.log('general:', JSON.stringify(sc.general));
    console.log('camera:', JSON.stringify(sc.camera));
    for (const k of Object.keys(sc)) {
      if (!['objects', 'general', 'camera'].includes(k)) console.log(k + ':', JSON.stringify(sc[k]).slice(0, 400));
    }
    const objs = sc.objects || [];
    console.log('objects:', objs.length);
    const allKeys = new Set();
    objs.forEach(o => Object.keys(o).forEach(k => allKeys.add(k)));
    console.log('object keys:', [...allKeys].join(', '));
    objs.slice(0, limit).forEach((o, i) => console.log(`\n--- obj[${i}] ---\n` + JSON.stringify(o, null, 1)));
  }
}
if (mode === 'models' || mode === 'all') {
  for (const e of jsonEntries.filter(e => /^models\//i.test(e.path)).slice(0, limit)) {
    console.log('\n=== ' + e.path + '\n' + JSON.stringify(await readJson(e), null, 1).slice(0, 1800));
  }
}
if (mode === 'materials' || mode === 'all') {
  for (const e of jsonEntries.filter(e => /^materials\//i.test(e.path)).slice(0, limit)) {
    console.log('\n=== ' + e.path + '\n' + JSON.stringify(await readJson(e), null, 1).slice(0, 2500));
  }
}
if (mode === 'effects' || mode === 'all') {
  for (const e of jsonEntries.filter(e => /^effects\//i.test(e.path)).slice(0, limit)) {
    console.log('\n=== ' + e.path + '\n' + JSON.stringify(await readJson(e), null, 1).slice(0, 1800));
  }
}
