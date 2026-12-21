// E2E 测试 5：多层场景壁纸的「场景合成图」—— 载入真实壁纸 → 合成候选 → 导出 PNG 校验尺寸
// 用法：node test-composite.mjs 3493992395,3607566601 [更多 id...]
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { launchChrome, sleep } from './cdp.mjs';

const require = createRequire(import.meta.url);
const core = require('../../src/core.js');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..', '..');
const appHtml = path.join(root, 'dist', 'WE静态图提取器.html');
const base = 'D:/Steam/steamapps/workshop/content/431960';
const ids = (process.argv[2] || '3493992395,3607566601,3610728777').split(',');
const outDir = path.join(root, 'out-test', 'shots');
const compDir = path.join(root, 'out-test', 'composite');
const dlDir = path.join(root, 'out-test', 'dl-composite');
const keepDir = path.join(dlDir, 'keep');
fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(compDir, { recursive: true });
fs.rmSync(dlDir, { recursive: true, force: true });
fs.mkdirSync(keepDir, { recursive: true });

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/app.html') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(fs.readFileSync(appHtml)); return; }
  if (url.pathname === '/manifest') {
    const out = ids.map(id => {
      const files = [];
      (function walk(dir, rel) { for (const n of fs.readdirSync(dir)) { const fp = path.join(dir, n), r = rel ? rel + '/' + n : n; if (fs.statSync(fp).isDirectory()) walk(fp, r); else files.push({ rel: r }); } })(path.join(base, id), '');
      return { id, files };
    });
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify({ folders: out })); return;
  }
  if (url.pathname.startsWith('/f/')) {
    const rest = decodeURIComponent(url.pathname.slice(3)); const i = rest.indexOf('/');
    const fp = path.join(base, rest.slice(0, i), rest.slice(i + 1));
    if (!fs.existsSync(fp)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Length': fs.statSync(fp).size, 'Access-Control-Allow-Origin': '*' }); fs.createReadStream(fp).pipe(res); return;
  }
  res.writeHead(404); res.end();
});
await new Promise(r => server.listen(9447, '127.0.0.1', r));
const chrome = await launchChrome({ port: 9338 });
const page = await chrome.newPage();
await page.setViewport(1440, 900);
await page.setDownloadDir(dlDir);
let failed = false;
try {
  await page.goto('http://127.0.0.1:9447/app.html');
  await sleep(400);
  const t0 = Date.now();
  await page.evaluate(`(async () => {
    const man = await (await fetch('/manifest')).json();
    const items = [];
    for (const folder of man.folders) for (const f of folder.files) {
      const res = await fetch('/f/' + folder.id + '/' + f.rel.split('/').map(encodeURIComponent).join('/'));
      const blob = await res.blob();
      items.push({ file: new File([blob], f.rel.split('/').pop()), relPath: '431960/' + folder.id + '/' + f.rel });
    }
    await window.__WE.ingestFiles(items);
  })()`);
  console.log('loaded in', Date.now() - t0, 'ms');
  await page.waitFor(`window.__WE.state.wallpapers.length === ${ids.length} && window.__WE.state.wallpapers.every(w => ['ready','error','unsupported'].includes(w.status))`, 120000, 'analyzed');
  await sleep(800);

  const wps = JSON.parse(await page.evaluate(`JSON.stringify(window.__WE.state.wallpapers.map(w => ({ id: w.id, folder: w.folderName, title: w.title, status: w.status, error: w.error || null, sel: w.selectedCandId, comp: w.composite ? { available: w.composite.available, w: w.composite.width, h: w.composite.height, layers: w.composite.layers.length, stats: w.composite.stats } : null, cands: w.candidates.map(c => c.id + ' | ' + c.kind + ' | ' + c.width + 'x' + c.height + ' | tier ' + c.tier) })))`));
  for (const w of wps) console.log('\n##', w.folder, w.title, w.status, w.error || '', 'sel=' + w.sel, '\n   composite:', JSON.stringify(w.comp), '\n   cands:', w.cands.slice(0, 5).join('  ||  '));

  for (let i = 0; i < wps.length; i++) {
    const w = wps[i];
    console.log(`\n== [${i}] ${w.folder} ${w.title}`);
    await page.evaluate(`window.__WE.selectWallpaper(${JSON.stringify(w.id)})`);
    await sleep(300);
    const t1 = Date.now();
    // 等合成图出现在舞台（或错误）
    await page.waitFor(`(() => { const img = document.querySelector('#stageImg'); const ld = document.querySelector('#stageLoading'); const er = document.querySelector('#stageError'); if (er && !er.classList.contains('hidden')) return 'err'; return !!(img && !img.classList.contains('hidden') && ld && ld.classList.contains('hidden')); })()`, 180000, 'composite stage ' + w.folder);
    console.log('  composite stage ready in', Date.now() - t1, 'ms');
    await sleep(600);
    await page.screenshot(path.join(outDir, 'comp-' + w.folder + '.png'));
    console.log('  stage chips:', await page.evaluate(`document.querySelector('#stageRes').textContent + ' | ' + document.querySelector('#stageKind').textContent + ' | ' + document.querySelector('#stageSrc').textContent`));
    console.log('  infoBar:', (await page.evaluate(`document.querySelector('#infoBar').textContent`)).replace(/\s+/g, ' ').slice(0, 220));
    // 导出 PNG
    const before = new Set(fs.readdirSync(dlDir));
    await page.click('#btnExportPng');
    const f = await page.waitForDownload(dlDir, /\.png$/i, 120000);
    const fresh = fs.readdirSync(dlDir).find(n => !before.has(n) && /\.png$/i.test(n));
    const saved = path.join(keepDir, fresh || path.basename(f));
    fs.renameSync(path.join(dlDir, fresh || path.basename(f)), saved);
    const p = core.probeImage(fs.readFileSync(saved));
    const ok = p.width === w.comp.w && p.height === w.comp.h;
    console.log(`  [export] ${path.basename(saved)} ${fs.statSync(saved).size}B ${p.width}x${p.height} expect=${w.comp.w}x${w.comp.h} ${ok ? 'OK' : 'MISMATCH'}`);
    if (!ok) failed = true;
    // 保存一份供缩略图查看
    fs.copyFileSync(saved, path.join(compDir, w.folder + '_' + p.width + 'x' + p.height + '.png'));

    // Composite playback alone does not test opening a video TEX as a candidate.
    const videoIndex = await page.evaluate(`window.__WE.state.wallpapers[${i}].candidates.findIndex(c => c.kind === 'video')`);
    if (videoIndex >= 0) {
      await page.click(`[data-cand-idx="${videoIndex}"]`);
      await page.waitFor(`document.querySelector('#frameRange:enabled') && document.querySelector('#stageImg:not(.hidden)') || document.querySelector('#stageError:not(.hidden)') ? true : false`, 30000, 'video texture ' + w.folder);
      const error = await page.evaluate(`document.querySelector('#stageError:not(.hidden)')?.textContent || ''`);
      if (error) throw new Error(w.folder + ' video texture: ' + error);
    }
  }
  console.log('\npageErrors:', page.pageErrors.length ? page.pageErrors : 'none');
  console.log('consoleErrors:', page.consoleErrors.length ? page.consoleErrors : 'none');
  if (page.pageErrors.length) failed = true;
} catch (e) {
  console.error('TEST FAILED:', e.stack || e.message);
  try { await page.screenshot(path.join(outDir, 'fail-composite.png')); } catch (e2) {}
  console.error('pageErrors:', page.pageErrors, 'consoleErrors:', page.consoleErrors);
  failed = true;
} finally {
  await page.close(); await chrome.close(); server.close();
}
process.exit(failed ? 1 : 0);
