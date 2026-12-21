// 界面巡检截图：空状态 / 演示详情，两种窗口尺寸
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launchChrome, sleep } from './cdp.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..', '..');
const outDir = path.join(root, 'out-test', 'shots');
fs.mkdirSync(outDir, { recursive: true });
const appUrl = pathToFileURL(path.join(root, 'dist', 'WE静态图提取器.html')).href;

const chrome = await launchChrome({ port: 9337 });
const page = await chrome.newPage();
try {
  await page.setViewport(1140, 720);
  await page.goto(appUrl);
  await sleep(500);
  await page.screenshot(path.join(outDir, 'ui-empty-1140.png'));
  await page.click('#btnDemo2');
  await page.waitFor('window.__WE && window.__WE.state.wallpapers.length === 2 && window.__WE.state.wallpapers.every(w => w.status === "ready")', 30000, 'demo ready');
  await sleep(1200);
  await page.screenshot(path.join(outDir, 'ui-demo-1140.png'));
  await page.setViewport(1440, 900);
  await sleep(600);
  await page.screenshot(path.join(outDir, 'ui-demo-1440.png'));
  console.log('shots ok; pageErrors:', page.pageErrors.length, 'consoleErrors:', page.consoleErrors.length);
} catch (e) {
  console.error('FAILED', e.message);
  process.exitCode = 1;
} finally {
  await page.close();
  await chrome.close();
}
