// 检查各场景壁纸的提示文案与合成可用性（3493992395 puppet / 3660962877 notice / 3610728777 composite）
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { launchChrome, sleep } from './cdp.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..', '..');
const appHtml = path.join(root, 'dist', 'WE静态图提取器.html');
const base = 'D:/Steam/steamapps/workshop/content/431960';
const ids = (process.argv[2] || '3493992395,3660962877,3610728777').split(',');
const outDir = path.join(root, 'out-test', 'shots');
fs.mkdirSync(outDir, { recursive: true });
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
await new Promise(r => server.listen(9448, '127.0.0.1', r));
const chrome = await launchChrome({ port: 9339 });
const page = await chrome.newPage();
await page.setViewport(1440, 900);
let failed = false;
try {
  await page.goto('http://127.0.0.1:9448/app.html');
  await sleep(400);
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
  await page.waitFor(`window.__WE.state.wallpapers.length === ${ids.length} && window.__WE.state.wallpapers.every(w => ['ready','error','unsupported'].includes(w.status))`, 120000, 'analyzed');
  await sleep(800);
  const wps = JSON.parse(await page.evaluate(`JSON.stringify(window.__WE.state.wallpapers.map(w => ({ id: w.id, folder: w.folderName, title: w.title, note: w.note, sel: w.selectedCandId, compAvail: !!(w.composite && w.composite.available), stats: w.composite && w.composite.stats, cands: w.candidates.length })))`));
  for (let i = 0; i < wps.length; i++) {
    const w = wps[i];
    console.log(`\n== ${w.folder} ${w.title} note=${w.note} sel=${w.sel} comp=${w.compAvail} cands=${w.cands} stats=${JSON.stringify(w.stats)}`);
    await page.evaluate(`window.__WE.selectWallpaper(${JSON.stringify(w.id)})`);
    await sleep(400);
    await page.waitFor(`(() => { const img = document.querySelector('#stageImg'); const ld = document.querySelector('#stageLoading'); const er = document.querySelector('#stageError'); if (er && !er.classList.contains('hidden')) return 'err'; return !!(img && !img.classList.contains('hidden') && ld && ld.classList.contains('hidden')); })()`, 120000, 'stage ' + w.folder);
    await sleep(500);
    const hint = await page.evaluate(`(() => { const h = document.querySelector('.hint-box'); return h ? h.textContent.replace(/\\s+/g, ' ').slice(0, 260) : '(no hint)'; })()`);
    console.log('  hint:', hint);
    console.log('  chips:', await page.evaluate(`document.querySelector('#stageRes').textContent + ' | ' + document.querySelector('#stageKind').textContent`));
    await page.screenshot(path.join(outDir, 'hint-' + w.folder + '.png'));
  }
  console.log('\npageErrors:', page.pageErrors.length ? page.pageErrors : 'none');
  console.log('consoleErrors:', page.consoleErrors.length ? page.consoleErrors : 'none');
  if (page.pageErrors.length) failed = true;
} catch (e) {
  console.error('TEST FAILED:', e.stack || e.message);
  try { await page.screenshot(path.join(outDir, 'fail-hints.png')); } catch (e2) {}
  failed = true;
} finally { await page.close(); await chrome.close(); server.close(); }
process.exit(failed ? 1 : 0);
