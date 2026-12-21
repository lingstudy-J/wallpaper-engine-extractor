// 冒烟测试打包后的 Windows exe：启动真实桌面程序（带 --remote-debugging-port），
// 通过 CDP 驱动页面：加载检查 → 演示壁纸（合成图）→ 导出 PNG / 候选 ZIP → 网页壁纸导出 → 截图。
// 导出文件由 main.js 在 WE_DL_DIR 设置时直接写入该目录（不弹另存为）。
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { CDPPage, sleep } from './cdp.mjs';

const require = createRequire(import.meta.url);
const core = require('../../src/core.js');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..', '..');
const exe = process.argv[2] || path.join(root, 'dist', 'win', 'WE静态图提取器-win32-x64', 'WE静态图提取器.exe');
const outDir = path.join(root, 'out-test', 'shots');
const dlDir = path.join(root, 'out-test', 'dl-exe');
const keepDir = path.join(dlDir, 'keep');
const port = 9341;
fs.mkdirSync(outDir, { recursive: true });
fs.rmSync(dlDir, { recursive: true, force: true });
fs.mkdirSync(keepDir, { recursive: true });
if (!fs.existsSync(exe)) { console.error('找不到 exe:', exe); process.exit(1); }

const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'we-exe-'));
// 当前终端环境可能带 ELECTRON_RUN_AS_NODE=1（把 Electron 当 Node 跑）与 NODE_OPTIONS 注入，启动桌面程序前清掉
const childEnv = { ...process.env, WE_DL_DIR: dlDir };
delete childEnv.ELECTRON_RUN_AS_NODE;
delete childEnv.NODE_OPTIONS;
const proc = spawn(exe, [`--remote-debugging-port=${port}`, `--user-data-dir=${userDataDir}`], {
  env: childEnv,
  stdio: 'ignore'
});
let exited = null;
proc.on('exit', (code) => { exited = code; });

async function waitTarget() {
  for (let i = 0; i < 150; i++) {
    if (exited !== null) throw new Error('exe 提前退出，code=' + exited);
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const t = list.find(x => x.type === 'page' && /WE|\.html/i.test(x.url));
      if (t) return t;
    } catch (e) {}
    await sleep(200);
  }
  throw new Error('等待 exe 窗口调试目标超时');
}

let page = null;
try {
  const target = await waitTarget();
  console.log('target url:', decodeURIComponent(target.url).replace(/^.*[\\/]/, '…/'));
  page = new CDPPage(target.webSocketDebuggerUrl);
  await page.connect();
  await page.waitFor('document.readyState === "complete" && !!window.__WE', 20000, 'page ready');
  await sleep(600);
  console.log('title:', await page.evaluate('document.title'));
  console.log('UA:', (await page.evaluate('navigator.userAgent')).replace(/.*(Electron\/[\d.]+).*/, '$1'));
  console.log('process.versions.node in page (应为 undefined):', await page.evaluate('typeof window.process'));
  await page.screenshot(path.join(outDir, '10-exe-empty.png'));

  // 演示壁纸（多层场景 → 默认合成图）
  await page.click('#btnDemo2');
  await page.waitFor('window.__WE.state.wallpapers.length === 2', 30000, 'demo files');
  await page.waitFor('window.__WE.state.wallpapers.every(w => w.status === "ready" || w.status === "error")', 30000, 'demo analyzed');
  await sleep(1500);
  await page.screenshot(path.join(outDir, '11-exe-demo-ready.png'));
  const info = await page.evaluate('JSON.stringify(window.__WE.state.wallpapers.map(w => ({ title: w.title, type: w.type, status: w.status, sel: w.selectedCandId, cands: w.candidates.map(c => c.id + " " + c.width + "x" + c.height) })))');
  console.log('demo:', info);

  // 导出合成图 PNG
  await page.click('#btnExportPng');
  const f1 = await page.waitForDownload(dlDir, /\.png$/i, 30000);
  console.log('export png:', path.basename(f1), fs.statSync(f1).size);
  fs.renameSync(f1, path.join(keepDir, 'composite_' + path.basename(f1)));

  // 导出全部候选 ZIP
  await page.click('#btnExportAllCands');
  const fz = await page.waitForDownload(dlDir, /\.zip$/i, 30000);
  console.log('export cands zip:', path.basename(fz), fs.statSync(fz).size);
  fs.renameSync(fz, path.join(keepDir, 'cands_' + path.basename(fz)));

  // 网页壁纸导出 JPG
  await page.click('.wp-item:nth-child(2)');
  await sleep(1200);
  await page.click('#btnExportJpg');
  const f2 = await page.waitForDownload(dlDir, /\.jpg$/i, 30000);
  console.log('export jpg:', path.basename(f2), fs.statSync(f2).size);
  fs.renameSync(f2, path.join(keepDir, 'web_' + path.basename(f2)));
  await page.screenshot(path.join(outDir, '12-exe-web-exported.png'));

  // 真实壁纸：通过 #fileInput 选单个文件（scene.pkg / mp4 / png），校验导出尺寸
  const realBase = 'D:/Steam/steamapps/workshop/content/431960';
  const realFiles = [
    path.join(realBase, '3001571832', 'scene.pkg'),
    path.join(realBase, '3480869183', 'SaveTik.co_7497310840010984762-hd.mp4'),
    path.join(realBase, '2160580922', 'shaii.png')
  ];
  if (realFiles.every(f => fs.existsSync(f))) {
    const before = await page.evaluate('window.__WE.state.wallpapers.length');
    await page.setFiles('#fileInput', realFiles);
    await page.waitFor(`window.__WE.state.wallpapers.length === ${before + 3} && window.__WE.state.wallpapers.every(w => ['ready','error','unsupported'].includes(w.status))`, 90000, 'real singles analyzed');
    await sleep(600);
    const expectDims = [[1920, 1080], [1920, 1080], [7680, 4320]];
    for (let i = 0; i < 3; i++) {
      const idx = before + i;
      await page.evaluate(`window.__WE.selectWallpaper(window.__WE.state.wallpapers[${idx}].id)`);
      await sleep(400);
      await page.waitFor(`(() => { const img = document.querySelector('#stageImg'); const ld = document.querySelector('#stageLoading'); const er = document.querySelector('#stageError'); if (er && !er.classList.contains('hidden')) return 'err'; return !!(img && !img.classList.contains('hidden') && ld && ld.classList.contains('hidden')); })()`, 90000, 'real stage ' + i);
      await sleep(500);
      const beforeSet = new Set(fs.readdirSync(dlDir));
      await page.click('#btnExportPng');
      await page.waitForDownload(dlDir, /\.png$/i, 90000);
      const fresh = fs.readdirSync(dlDir).find(n => !beforeSet.has(n) && /\.png$/i.test(n));
      const saved = path.join(keepDir, 'real' + i + '_' + fresh);
      fs.renameSync(path.join(dlDir, fresh), saved);
      const p = core.probeImage(fs.readFileSync(saved));
      const [ew, eh] = expectDims[i];
      const ok = p.width === ew && p.height === eh;
      console.log(`  [real ${i}] ${fresh} ${fs.statSync(saved).size}B ${p.width}x${p.height} ${ok ? 'OK' : 'MISMATCH'}`);
      if (!ok) throw new Error('真实壁纸导出尺寸不符: ' + fresh);
    }
    await page.screenshot(path.join(outDir, '13-exe-real.png'));
  } else {
    console.log('(跳过真实壁纸：未找到 Steam 样本目录)');
  }

  console.log('pageErrors:', page.pageErrors.length ? page.pageErrors : 'none');
  console.log('consoleErrors:', page.consoleErrors.length ? page.consoleErrors : 'none');
  console.log('EXE TEST OK');
} catch (e) {
  console.error('EXE TEST FAILED:', e.message);
  if (page) {
    try { await page.screenshot(path.join(outDir, 'fail-exe.png')); } catch (e2) {}
    console.error('pageErrors:', page.pageErrors);
    console.error('consoleErrors:', page.consoleErrors);
  }
  process.exitCode = 1;
} finally {
  if (page) await page.close();
  try { proc.kill(); } catch (e) {}
  await sleep(600);
  try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (e) {}
  process.exit(process.exitCode || 0);
}
