// E2E 测试 2：真实 Wallpaper Engine 壁纸（本地 HTTP 服务提供文件，页面内构造 File 走 ingestFiles）
// 用法：node test-real.mjs [--set=core|batch] [--shots]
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

const args = process.argv.slice(2);
const setArg = args.find(a => a.startsWith('--set='));
const setName = setArg ? setArg.split('=')[1] : 'core';

const SETS = {
  core: ['3493992395', '3607566601', '3480869183', '2160580922', '3151794391'],
  batch: ['3001571832', '3607566601', '3480869183', '2160580922', '3151794391'],
  quick: ['3001571832', '3151794391'],
  cands: ['3493992395']
};
const ids = SETS[setName];
if (!ids) { console.error('未知 set: ' + setName); process.exit(1); }

const outDir = path.join(root, 'out-test', 'shots');
const dlDir = path.join(root, 'out-test', 'dl-real-' + setName);
const keepDir = path.join(dlDir, 'keep');
fs.mkdirSync(outDir, { recursive: true });
fs.rmSync(dlDir, { recursive: true, force: true });
fs.mkdirSync(keepDir, { recursive: true });

// ---------- 收集文件 ----------
function walk(dir, rel, out) {
  for (const n of fs.readdirSync(dir)) {
    const fp = path.join(dir, n), r = rel ? rel + '/' + n : n;
    const st = fs.statSync(fp);
    if (st.isDirectory()) walk(fp, r, out);
    else out.push({ rel: r, size: st.size });
  }
}
const folders = ids.map(id => {
  const files = [];
  walk(path.join(base, id), '', files);
  return { id, files };
});

// ---------- HTTP 服务 ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.mp4': 'video/mp4', '.webm': 'video/webm', '.js': 'text/javascript' };
const server = http.createServer((req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/app.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(fs.readFileSync(appHtml));
      return;
    }
    if (url.pathname === '/manifest') {
      const set = url.searchParams.get('set') || setName;
      const fs2 = (SETS[set] || ids).map(id => {
        const files = [];
        walk(path.join(base, id), '', files);
        return { id, files };
      });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ folders: fs2 }));
      return;
    }
    if (url.pathname.startsWith('/f/')) {
      const rest = decodeURIComponent(url.pathname.slice(3));
      const idx = rest.indexOf('/');
      const id = rest.slice(0, idx), rel = rest.slice(idx + 1);
      const fp = path.join(base, id, rel);
      if (!fs.existsSync(fp)) { res.writeHead(404); res.end('nf'); return; }
      const st = fs.statSync(fp);
      res.writeHead(200, { 'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream', 'Content-Length': st.size, 'Access-Control-Allow-Origin': '*' });
      fs.createReadStream(fp).pipe(res);
      return;
    }
    res.writeHead(404); res.end('404');
  } catch (e) { res.writeHead(500); res.end(String(e)); }
});
await new Promise(r => server.listen(9444, '127.0.0.1', r));

// ---------- 下载辅助 ----------
function moveToKeep(f) {
  const dest = path.join(keepDir, path.basename(f));
  fs.renameSync(f, dest);
  return dest;
}
function probe(file) {
  const b = fs.readFileSync(file);
  try { return core.probeImage(b); } catch (e) { return { error: e.message }; }
}

const chrome = await launchChrome({ port: 9334 });
const page = await chrome.newPage();
await page.setViewport(1440, 900);
await page.setDownloadDir(dlDir);
let failed = false;
try {
  await page.goto('http://127.0.0.1:9444/app.html');
  await sleep(400);

  // 载入真实壁纸（页面内 fetch → File → ingestFiles）
  const t0 = Date.now();
  const loadRes = await page.evaluate(`(async () => {
    const man = await (await fetch('/manifest?set=${setName}')).json();
    const items = [];
    for (const folder of man.folders) {
      const parts = await Promise.all(folder.files.map(async f => {
        const res = await fetch('/f/' + folder.id + '/' + f.rel.split('/').map(encodeURIComponent).join('/'));
        if (!res.ok) throw new Error('fetch fail ' + f.rel + ' ' + res.status);
        const blob = await res.blob();
        const name = f.rel.split('/').pop();
        const file = new File([blob], name, { type: blob.type || '', lastModified: Date.now() });
        return { file, relPath: '431960/' + folder.id + '/' + f.rel };
      }));
      items.push(...parts);
    }
    const t = performance.now();
    await window.__WE.ingestFiles(items);
    return { count: items.length, ingestMs: Math.round(performance.now() - t) };
  })()`);
  console.log('loaded files:', loadRes.count, 'ingestMs:', loadRes.ingestMs, 'totalMs:', Date.now() - t0);

  const N = ids.length;
  await page.waitFor(`window.__WE.state.wallpapers.length === ${N} && window.__WE.state.wallpapers.every(w => ['ready','error','unsupported'].includes(w.status))`, 90000, 'real analyzed');
  await sleep(800);
  const info = await page.evaluate(`JSON.stringify(window.__WE.state.wallpapers.map(w => ({
    id: w.id, title: w.title, type: w.type, mode: w.mode || null, status: w.status, error: w.error || null, note: w.note || null,
    selected: w.selectedCandId, previewCand: w.previewCand ? 1 : 0,
    cands: w.candidates.map(c => ({ id: c.id, w: c.width, h: c.height, tier: c.tier, kind: c.kind, fmt: c.formatName || c.imageFormatName || '', desc: c.sourceDesc, main: !!c.isMain })),
    allTextures: w.allTextures ? w.allTextures.length : 0
  })), null, 1)`);
  console.log(info);
  await page.screenshot(path.join(outDir, 'real-' + setName + '-overview.png'));

  async function waitStage(label, timeout = 90000) {
    await page.waitFor(`(() => { const img = document.querySelector('#stageImg'); const ld = document.querySelector('#stageLoading'); const er = document.querySelector('#stageError'); if (er && !er.classList.contains('hidden')) return 'err'; return !!(img && !img.classList.contains('hidden') && ld && ld.classList.contains('hidden')); })()`, timeout, label);
    await sleep(500);
  }

  async function exportAndCheck(wpIdx, btnSel, expectW, expectH, tag) {
    const before = new Set(fs.readdirSync(dlDir));
    await page.click(btnSel);
    const f = await page.waitForDownload(dlDir, /\.(png|jpg|jpeg|zip)$/i, 120000);
    // 只接受新出现的文件
    const after = fs.readdirSync(dlDir).filter(n => !before.has(n));
    let file = f;
    if (!after.includes(path.basename(f))) {
      // 找到真正的新文件
      const nf = after.find(n => /\.(png|jpg|jpeg|zip)$/i.test(n));
      if (nf) file = path.join(dlDir, nf);
    }
    const saved = moveToKeep(file);
    const p = probe(saved);
    const okDim = !expectW || (p.width === expectW && p.height === expectH);
    console.log(`  [export ${tag}] ${path.basename(saved)} ${fs.statSync(saved).size}B dims=${p.width}x${p.height} expect=${expectW || '?'}x${expectH || '?'} ${okDim ? 'OK' : 'MISMATCH!'}`);
    if (!okDim) failed = true;
    return saved;
  }

  // 逐个壁纸：选中 → 截图 → 导出
  const wps = JSON.parse(await page.evaluate('JSON.stringify(window.__WE.state.wallpapers.map(w => ({ id: w.id, folder: w.folderName, title: w.title, type: w.type, status: w.status })))'));
  for (let i = 0; i < wps.length; i++) {
    const w = wps[i];
    console.log(`\n== [${i}] ${w.id} ${w.folder} ${w.title} (${w.type}/${w.status})`);
    await page.evaluate(`window.__WE.selectWallpaper(${JSON.stringify(w.id)})`);
    await sleep(300);
    const sel = await page.evaluate(`(() => { const wp = window.__WE.state.wallpapers.find(x => x.id === ${JSON.stringify(w.id)}); const c = wp && wp.candidates.find(c => c.id === wp.selectedCandId); return c ? JSON.stringify({ id: c.id, w: c.width, h: c.height, kind: c.kind, video: !!c.isVideo }) : 'null'; })()`);
    console.log('  selected cand:', sel);
    const c = JSON.parse(sel);

    if (w.status !== 'ready' || !c) {
      await sleep(400);
      await page.screenshot(path.join(outDir, `real-${setName}-${w.id}.png`));
      continue;
    }

    if (c.kind === 'video') {
      // 视频壁纸：等视频元数据就绪
      await page.waitFor(`(() => { const v = document.querySelector('#stage video, video'); const r = document.querySelector('#frameRange'); return !!(r && !r.disabled); })()`, 60000, 'video ready');
      const vmeta = await page.evaluate(`(() => { const wp = window.__WE.state.wallpapers.find(x => x.id === ${JSON.stringify(w.id)}); const rt = wp && wp.videoRuntime; const v = rt && rt.el; return JSON.stringify(v ? { vw: v.videoWidth, vh: v.videoHeight, dur: Math.round(v.duration * 100) / 100, rs: v.readyState, cur: v.currentTime } : null); })()`);
      console.log('  video meta:', vmeta);
      const vm = JSON.parse(vmeta);
      await waitStage('video stage', 60000);
      await page.screenshot(path.join(outDir, `real-${setName}-${w.id}.png`));
      // 拖动时间轴到 35%
      await page.evaluate(`(() => { const r = document.querySelector('#frameRange'); r.value = String(Number(r.min) + (Number(r.max) - Number(r.min)) * 0.35); r.dispatchEvent(new Event('input', { bubbles: true })); r.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await sleep(1200);
      await waitStage('video seek stage', 60000);
      await page.screenshot(path.join(outDir, `real-${setName}-${w.id}-seek.png`));
      const lbl = await page.evaluate(`document.querySelector('#frameTimeLabel') ? document.querySelector('#frameTimeLabel').textContent : ''`);
      console.log('  frame label after seek:', lbl);
      const resTxt = await page.evaluate(`document.querySelector('#stageRes') ? document.querySelector('#stageRes').textContent : ''`);
      console.log('  stage res chip:', resTxt);
      await exportAndCheck(i, '#btnExportPng', vm.vw, vm.vh, w.id + ' video frame');
      await exportAndCheck(i, '#btnExportJpg', vm.vw, vm.vh, w.id + ' video frame jpg');
      continue;
    }

    await waitStage('stage ' + w.id);
    const infoBar = await page.evaluate(`document.querySelector('#infoBar') ? document.querySelector('#infoBar').textContent : ''`);
    console.log('  infoBar:', infoBar.replace(/\s+/g, ' ').slice(0, 160));
    await page.screenshot(path.join(outDir, `real-${setName}-${w.id}.png`));
    await exportAndCheck(i, '#btnExportPng', c.w, c.h, w.id + ' png');

    // 3493992395：再测 DXT5 候选（人物 3300x3100）导出 PNG 与 JPG
    if (w.folder === '3493992395') {
      await page.click('.cand[data-cand-idx="1"]');
      await waitStage('dxt5 cand', 90000);
      await page.screenshot(path.join(outDir, `real-${setName}-${w.id}-cand2.png`));
      await exportAndCheck(i, '#btnExportPng', 3300, 3100, w.id + ' cand2 dxt5 png');
      await exportAndCheck(i, '#btnExportJpg', 3300, 3100, w.id + ' cand2 dxt5 jpg');
      if (await page.evaluate("!!document.querySelector('#btnExportAllCands')")) {
        const beforeZ = new Set(fs.readdirSync(dlDir));
        await page.click('#btnExportAllCands');
        const z = await page.waitForDownload(dlDir, /\.zip$/i, 120000);
        const fresh = fs.readdirSync(dlDir).find(n => !beforeZ.has(n) && /\.zip$/i.test(n));
        const savedZ = path.join(keepDir, fresh || path.basename(z));
        fs.renameSync(path.join(dlDir, fresh || path.basename(z)), savedZ);
        console.log('  [export cands zip]', path.basename(savedZ), fs.statSync(savedZ).size, 'B');
        fs.writeFileSync(path.join(root, 'out-test', 'last-cands-zip.txt'), savedZ);
      }
    }
  }

  // 批量导出
  if (setName === 'batch') {
    console.log('\n== 批量导出');
    await page.evaluate(`(() => { const s = document.querySelector('#batchFormat'); s.value = 'png'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    const before = new Set(fs.readdirSync(dlDir));
    await page.click('#btnBatch');
    await sleep(600);
    await page.screenshot(path.join(outDir, 'real-batch-progress.png'));
    const zf = await page.waitForDownload(dlDir, /\.zip$/i, 240000);
    const after = fs.readdirSync(dlDir).filter(n => !before.has(n));
    let file = zf;
    if (!after.includes(path.basename(zf))) { const nf = after.find(n => /\.zip$/i.test(n)); if (nf) file = path.join(dlDir, nf); }
    await sleep(400);
    await page.screenshot(path.join(outDir, 'real-batch-done.png'));
    const saved = moveToKeep(file);
    console.log('  zip:', path.basename(saved), fs.statSync(saved).size, 'B');
    fs.writeFileSync(path.join(root, 'out-test', 'last-batch-zip.txt'), saved);
  }

  console.log('\npageErrors:', page.pageErrors.length ? page.pageErrors : 'none');
  console.log('consoleErrors:', page.consoleErrors.length ? page.consoleErrors : 'none');
  if (page.pageErrors.length) failed = true;
} catch (e) {
  console.error('TEST FAILED:', e.stack || e.message);
  try { await page.screenshot(path.join(outDir, 'fail-real.png')); } catch (e2) {}
  console.error('pageErrors:', page.pageErrors);
  console.error('consoleErrors:', page.consoleErrors);
  failed = true;
} finally {
  await page.close();
  await chrome.close();
  server.close();
}
process.exit(failed ? 1 : 0);
