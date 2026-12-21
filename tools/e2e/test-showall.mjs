// E2E 测试 4：显示全部贴图开关 + 切换非主候选 + 筛选按钮 + 键盘方向键切换
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { launchChrome, sleep } from './cdp.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..', '..');
const appHtml = path.join(root, 'dist', 'WE静态图提取器.html');
const base = 'D:/Steam/steamapps/workshop/content/431960';
const ids = ['3001571832', '3493992395'];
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
await new Promise(r => server.listen(9446, '127.0.0.1', r));
const chrome = await launchChrome({ port: 9337 });
const page = await chrome.newPage();
await page.setViewport(1440, 900);
let failed = false;
try {
  await page.goto('http://127.0.0.1:9446/app.html');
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
  await page.waitFor(`window.__WE.state.wallpapers.length === 2 && window.__WE.state.wallpapers.every(w => w.status === 'ready')`, 60000, 'ready');
  await sleep(600);
  await page.evaluate(`window.__WE.selectWallpaper(window.__WE.state.wallpapers[0].id)`);
  await sleep(1200);
  const before = await page.evaluate(`document.querySelectorAll('.cand').length`);
  console.log('cand tiles before showAll:', before);
  const chk = await page.evaluate(`!!document.querySelector('#chkShowAll')`);
  console.log('has chkShowAll:', chk);
  if (chk) {
    await page.click('#chkShowAll');
    await sleep(500);
    const after = await page.evaluate(`document.querySelectorAll('.cand').length`);
    console.log('cand tiles after showAll:', after);
    if (after <= before) { console.log('FAIL: showAll 没有增加候选'); failed = true; }
    // 点击最后一个贴图
    await page.click('.cand[data-cand-idx="' + (after - 1) + '"]');
    await page.waitFor(`(() => { const img = document.querySelector('#stageImg'); const ld = document.querySelector('#stageLoading'); const er = document.querySelector('#stageError'); if (er && !er.classList.contains('hidden')) return 'err'; return !!(img && !img.classList.contains('hidden') && ld && ld.classList.contains('hidden')); })()`, 60000, 'last tex stage');
    await sleep(500);
    await page.screenshot(path.join(outDir, 'showall-last.png'));
    console.log('last tile res chip:', await page.evaluate(`document.querySelector('#stageRes').textContent`), '| src:', await page.evaluate(`document.querySelector('#stageSrc').textContent`));
  }
  // 键盘方向键切换壁纸
  await page.evaluate(`document.body.focus()`);
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
  await sleep(1200);
  console.log('selected after ArrowDown:', await page.evaluate(`window.__WE.state.selectedId`), '| title:', await page.evaluate(`(document.querySelector('.detail-head h2')||{}).textContent`));
  // 筛选按钮
  await page.click('.chip[data-filter="video"]');
  await sleep(300);
  console.log('rows with filter=video:', await page.evaluate(`document.querySelectorAll('.wp-item').length`));
  await page.click('.chip[data-filter="all"]');
  await sleep(300);
  console.log('rows with filter=all:', await page.evaluate(`document.querySelectorAll('.wp-item').length`));
  console.log('pageErrors:', page.pageErrors.length ? page.pageErrors : 'none');
  console.log('consoleErrors:', page.consoleErrors.length ? page.consoleErrors : 'none');
  if (page.pageErrors.length) failed = true;
} catch (e) {
  console.error('TEST FAILED:', e.stack || e.message);
  try { await page.screenshot(path.join(outDir, 'fail-showall.png')); } catch (e2) {}
  console.error('pageErrors:', page.pageErrors, 'consoleErrors:', page.consoleErrors);
  failed = true;
} finally {
  await page.close(); await chrome.close(); server.close();
}
process.exit(failed ? 1 : 0);
