// E2E 测试 1：空状态 → 演示壁纸 → 候选切换 → 导出（CDP 驱动本机 Chrome）
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launchChrome, sleep } from './cdp.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..', '..');
const outDir = path.join(root, 'out-test', 'shots');
const dlDir = path.join(root, 'out-test', 'dl-demo');
const keepDir = path.join(dlDir, 'keep');
fs.mkdirSync(outDir, { recursive: true });
fs.rmSync(dlDir, { recursive: true, force: true });
fs.mkdirSync(keepDir, { recursive: true });
const appUrl = pathToFileURL(path.join(root, 'dist', 'WE静态图提取器.html')).href;

const chrome = await launchChrome({ port: 9333 });
const page = await chrome.newPage();
await page.setViewport(1440, 900);
await page.setDownloadDir(dlDir);
try {
  await page.goto(appUrl);
  await sleep(500);
  await page.screenshot(path.join(outDir, '01-empty.png'));
  console.log('title:', await page.evaluate('document.title'));

  // 演示
  await page.click('#btnDemo2');
  await page.waitFor('window.__WE && window.__WE.state.wallpapers.length === 2', 30000, 'demo files');
  await page.waitFor('window.__WE.state.wallpapers.every(w => w.status === "ready" || w.status === "error")', 30000, 'demo analyzed');
  await sleep(1500);
  await page.screenshot(path.join(outDir, '02-demo-ready.png'));

  const info = await page.evaluate('JSON.stringify(window.__WE.state.wallpapers.map(w => ({ id: w.id, title: w.title, type: w.type, status: w.status, error: w.error, selected: w.selectedCandId, cands: w.candidates.map(c => ({ id: c.id, w: c.width, h: c.height, tier: c.tier, kind: c.kind, desc: c.sourceDesc })) })), null, 1)');
  console.log(info);

  // 切到第二个候选（DXT5 光斑）
  await page.click('.cand[data-cand-idx="2"]');
  await page.waitFor('document.querySelector("#stageImg") && !document.querySelector("#stageImg").classList.contains("hidden")', 15000, 'cand2 stage');
  await sleep(700);
  await page.screenshot(path.join(outDir, '03-demo-cand2.png'));

  // 导出 PNG（DXT5）
  await page.click('#btnExportPng');
  const f1 = await page.waitForDownload(dlDir, /\.png$/i, 20000);
  console.log('download1:', path.basename(f1), fs.statSync(f1).size);
  fs.renameSync(f1, path.join(keepDir, 'cand2_' + path.basename(f1)));

  // 切回主图并导出 JPG
  await page.click('.cand[data-cand-idx="0"]');
  await page.waitFor('document.querySelector("#stageLoading").classList.contains("hidden")', 15000, 'cand0 stage');
  await sleep(500);
  await page.click('#btnExportJpg');
  const f2 = await page.waitForDownload(dlDir, /\.jpg$/i, 20000);
  console.log('download2:', path.basename(f2), fs.statSync(f2).size);
  fs.renameSync(f2, path.join(keepDir, 'main_' + path.basename(f2)));

  // 导出全部候选 ZIP（合成图 + 主图贴图 + 光斑贴图 + 预览）
  await page.click('#btnExportAllCands');
  const fz = await page.waitForDownload(dlDir, /\.zip$/i, 30000);
  console.log('candsZip:', path.basename(fz), fs.statSync(fz).size);
  fs.renameSync(fz, path.join(keepDir, 'cands_' + path.basename(fz)));

  // 第二个壁纸（web）
  await page.click('.wp-item:nth-child(2)');
  await sleep(1200);
  await page.screenshot(path.join(outDir, '04-demo-web.png'));
  await page.click('#btnExportPng');
  const f3 = await page.waitForDownload(dlDir, /\.png$/i, 20000);
  console.log('download3:', path.basename(f3), fs.statSync(f3).size);
  fs.renameSync(f3, path.join(keepDir, 'web_' + path.basename(f3)));

  console.log('pageErrors:', page.pageErrors.length ? page.pageErrors : 'none');
  console.log('consoleErrors:', page.consoleErrors.length ? page.consoleErrors : 'none');
} catch (e) {
  console.error('TEST FAILED:', e.message);
  try { await page.screenshot(path.join(outDir, 'fail.png')); } catch (e2) {}
  console.error('pageErrors:', page.pageErrors);
  console.error('consoleErrors:', page.consoleErrors);
  process.exitCode = 1;
} finally {
  await page.close();
  await chrome.close();
}
