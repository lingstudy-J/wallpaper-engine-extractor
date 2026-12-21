// 对真实 scene.pkg 运行分析 + 解码主图候选，输出到 out-test/<id>/
// 用法：node tools/analyze-real.mjs [workshopDir] [--decode] [--only id1,id2]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../src/core.js');
const analyze = require('../src/analyze.js');
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const args = process.argv.slice(2);
const dir = args.find(a => !a.startsWith('--') && fs.existsSync(a)) || 'D:/Steam/steamapps/workshop/content/431960';
const doDecode = args.includes('--decode');
const onlyArg = args.find(a => a.startsWith('--only'));
const only = onlyArg ? (onlyArg.includes('=') ? onlyArg.split('=')[1] : args[args.indexOf('--only') + 1]).split(',') : null;
const outRoot = path.join(__dirname, '..', 'out-test');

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

function safeName(s) { return s.replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80); }

const subs = fs.readdirSync(dir).filter(n => fs.statSync(path.join(dir, n)).isDirectory()).sort();
for (const id of subs) {
  if (only && !only.includes(id)) continue;
  const pkgPath = path.join(dir, id, 'scene.pkg');
  if (!fs.existsSync(pkgPath)) continue;
  let pj = {};
  try { pj = JSON.parse(fs.readFileSync(path.join(dir, id, 'project.json'), 'utf8').replace(/^\uFEFF/, '')); } catch {}
  const prev = path.join(dir, id, 'preview.jpg');
  let prevInfo = '';
  if (fs.existsSync(prev)) {
    const b = fs.readFileSync(prev);
    const d = core.probeImage(b);
    prevInfo = ` preview.jpg=${d.width}x${d.height}`;
  }
  const t0 = Date.now();
  let res;
  try {
    res = await analyze.analyzeScenePkg(fsSource(pkgPath));
  } catch (e) {
    console.log(`\n### ${id} ${pj.title || ''} 分析失败: ${e.message}`);
    continue;
  }
  const tA = Date.now() - t0;
  console.log(`\n### ${id} 「${pj.title || '?'}」 pkg=${(fs.statSync(pkgPath).size / 1048576).toFixed(1)}MB 条目=${res.entries.length} 贴图=${res.candidates.length} 失败=${res.failed.length} sceneObj=${res.sceneInfo.sceneObjects} linked=${res.sceneInfo.linkedObjects}${prevInfo} (${tA}ms)`);
  const main = res.candidates.filter(analyze.isMainCandidate);
  for (const c of main.slice(0, 6)) {
    console.log(`   #${c.rank} ${String(c.width + 'x' + c.height).padEnd(10)} ${c.kind.padEnd(5)} ${c.formatName.padEnd(8)} imgFmt=${String(c.imageFormatName).padEnd(5)} lz4=${c.isLz4 ? 'Y' : 'n'} score=${c.score} mult=${c.mult.toFixed(2)} layer=${c.layerArea ? (c.layerW + 'x' + c.layerH + ' ' + c.layerName) : '-'} :: ${c.path} ${c.reasons.length ? '[' + c.reasons.join('; ') + ']' : ''}`);
  }
  if (res.failed.length) console.log('   failed:', res.failed.map(f => f.path + ' => ' + f.error).join(' | ').slice(0, 300));

  if (doDecode) {
    const outDir = path.join(outRoot, id);
    fs.mkdirSync(outDir, { recursive: true });
    const index = await analyze.loadPkgIndex(fsSource(pkgPath));
    const topN = main.slice(0, 3);
    let n = 0;
    for (const c of topN) {
      const entry = res.entries.find(e => e.path === c.path);
      const t1 = Date.now();
      try {
        const bytes = await analyze.readEntry(index, entry);
        const tex = core.parseTex(bytes);
        const dec = core.decodeTexPrimary(tex);
        let outBytes, ext;
        if (dec.kind === 'imagefile') {
          outBytes = dec.bytes; ext = dec.ext === 'jpg' ? 'jpg' : dec.ext;
          if (dec.ext !== 'jpg' && dec.ext !== 'png') { outBytes = dec.bytes; }
        } else if (dec.kind === 'rgba') {
          outBytes = await core.encodePNG(dec.rgba, dec.width, dec.height); ext = 'png';
        } else if (dec.kind === 'mp4') {
          fs.writeFileSync(path.join(outDir, `top${n + 1}_video.mp4`), dec.bytes);
          console.log(`   decode #${n + 1}: mp4 ${dec.width}x${dec.height} ${(dec.bytes.length / 1048576).toFixed(1)}MB (${Date.now() - t1}ms) -> top${n + 1}_video.mp4`);
          n++; continue;
        }
        const fn = `top${n + 1}_${c.width}x${c.height}.${ext}`;
        fs.writeFileSync(path.join(outDir, fn), outBytes);
        console.log(`   decode #${n + 1}: kind=${dec.kind} out=${dec.width}x${dec.height} src=${dec.sourceWidth}x${dec.sourceHeight} (${dec.sourceFormat}) bytes=${outBytes.length} (${Date.now() - t1}ms) -> ${fn}`);
      } catch (e) {
        console.log(`   decode #${n + 1} 失败: ${e.message}`);
      }
      n++;
    }
  }
}
