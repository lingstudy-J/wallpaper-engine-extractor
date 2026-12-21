// E2E 测试 3：通过真实的 #fileInput 选择单个文件（scene.pkg / mp4 / png）→ 单文件壁纸流程 + 导出全部候选 ZIP
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { launchChrome, sleep } from './cdp.mjs';

const require = createRequire(import.meta.url);
const core = require('../../src/core.js');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..', '..');
const appUrl = pathToFileURL(path.join(root, 'dist', 'WE静态图提取器.html')).href;
const base = 'D:/Steam/steamapps/workshop/content/431960';
const outDir = path.join(root, 'out-test', 'shots');
const dlDir = path.join(root, 'out-test', 'dl-singles');
const keepDir = path.join(dlDir, 'keep');
fs.mkdirSync(outDir, { recursive: true });
fs.rmSync(dlDir, { recursive: true, force: true });
fs.mkdirSync(keepDir, { recursive: true });

const files = [
  path.join(base, '3001571832', 'scene.pkg'),
  path.join(base, '3480869183', 'SaveTik.co_7497310840010984762-hd.mp4'),
  path.join(base, '2160580922', 'shaii.png')
];
const expectDims = [[1920, 1080], [1920, 1080], [7680, 4320]];

const chrome = await launchChrome({ port: 9336 });
const page = await chrome.newPage();
await page.setViewport(1440, 900);
await page.setDownloadDir(dlDir);
let failed = false;
try {
  await page.goto(appUrl);
  await sleep(400);
  await page.setFiles('#fileInput', files);
  await page.waitFor(`window.__WE.state.wallpapers.length === 3 && window.__WE.state.wallpapers.every(w => ['ready','error','unsupported'].includes(w.status))`, 60000, 'singles analyzed');
  await sleep(600);
  const info = await page.evaluate(`JSON.stringify(window.__WE.state.wallpapers.map(w => ({ id: w.id, folder: w.folderName, title: w.title, type: w.type, mode: w.mode, single: w.single, status: w.status, error: w.error || null, selected: w.selectedCandId, cands: w.candidates.map(c => c.id + ' ' + c.width + 'x' + c.height + ' ' + c.kind) })), null, 1)`);
  console.log(info);
  await page.screenshot(path.join(outDir, 'singles-overview.png'));

  for (let i = 0; i < 3; i++) {
    await page.evaluate(`window.__WE.selectWallpaper(window.__WE.state.wallpapers[${i}].id)`);
    await sleep(400);
    await page.waitFor(`(() => { const img = document.querySelector('#stageImg'); const ld = document.querySelector('#stageLoading'); const er = document.querySelector('#stageError'); if (er && !er.classList.contains('hidden')) return 'err'; return !!(img && !img.classList.contains('hidden') && ld && ld.classList.contains('hidden')); })()`, 60000, 'stage ' + i);
    await sleep(500);
    await page.screenshot(path.join(outDir, `singles-${i}.png`));
    const before = new Set(fs.readdirSync(dlDir));
    await page.click('#btnExportPng');
    const f = await page.waitForDownload(dlDir, /\.png$/i, 60000);
    const fresh = fs.readdirSync(dlDir).find(n => !before.has(n) && /\.png$/i.test(n));
    const saved = path.join(keepDir, fresh || path.basename(f));
    fs.renameSync(path.join(dlDir, fresh || path.basename(f)), saved);
    const p = core.probeImage(fs.readFileSync(saved));
    const [ew, eh] = expectDims[i];
    const ok = p.width === ew && p.height === eh;
    console.log(`  [export ${i}] ${path.basename(saved)} ${fs.statSync(saved).size}B ${p.width}x${p.height} ${ok ? 'OK' : 'MISMATCH'}`);
    if (!ok) failed = true;
  }

  // 导出全部候选 ZIP（单 pkg 壁纸）
  await page.evaluate(`window.__WE.selectWallpaper(window.__WE.state.wallpapers[0].id)`);
  await sleep(600);
  const hasBtn = await page.evaluate(`!!document.querySelector('#btnExportAllCands')`);
  console.log('has btnExportAllCands:', hasBtn);
  if (hasBtn) {
    const before = new Set(fs.readdirSync(dlDir));
    await page.click('#btnExportAllCands');
    const f = await page.waitForDownload(dlDir, /\.zip$/i, 60000);
    const fresh = fs.readdirSync(dlDir).find(n => !before.has(n) && /\.zip$/i.test(n));
    const saved = path.join(keepDir, fresh || path.basename(f));
    fs.renameSync(path.join(dlDir, fresh || path.basename(f)), saved);
    console.log('  candidates zip:', path.basename(saved), fs.statSync(saved).size, 'B');
    fs.writeFileSync(path.join(root, 'out-test', 'last-cands-zip.txt'), saved);
  }
  console.log('pageErrors:', page.pageErrors.length ? page.pageErrors : 'none');
  console.log('consoleErrors:', page.consoleErrors.length ? page.consoleErrors : 'none');
  if (page.pageErrors.length) failed = true;
} catch (e) {
  console.error('TEST FAILED:', e.stack || e.message);
  try { await page.screenshot(path.join(outDir, 'fail-singles.png')); } catch (e2) {}
  console.error('pageErrors:', page.pageErrors, 'consoleErrors:', page.consoleErrors);
  failed = true;
} finally {
  await page.close();
  await chrome.close();
}
process.exit(failed ? 1 : 0);
