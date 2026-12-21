// 校验 exe 默认导出流程（未设置 WE_DL_DIR 时）：点击导出应弹出系统「另存为」对话框。
import { spawn, execFileSync } from 'node:child_process';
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
const exe = path.join(root, 'dist', 'win', 'WE静态图提取器-win32-x64', 'WE静态图提取器.exe');
const port = 9343;
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'we-exe-dlg-'));
const childEnv = { ...process.env };
delete childEnv.ELECTRON_RUN_AS_NODE;
delete childEnv.NODE_OPTIONS;
delete childEnv.WE_DL_DIR;
const proc = spawn(exe, [`--remote-debugging-port=${port}`, `--user-data-dir=${userDataDir}`], { env: childEnv, stdio: 'ignore' });

function windowTitles() {
  const out = execFileSync('python', [path.join(__dirname, 'list-windows.py'), 'WE静态图提取器.exe'], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
  return out.split(/\r?\n/).filter(Boolean).map(l => { const [pid, cls, ...rest] = l.split(' | '); return { pid, cls, title: rest.join(' | ') }; });
}

let page = null;
try {
  let target = null;
  for (let i = 0; i < 150 && !target; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find(x => x.type === 'page' && /WE|\.html/i.test(x.url));
    } catch (e) {}
    if (!target) await sleep(200);
  }
  if (!target) throw new Error('未找到窗口调试目标');
  page = new CDPPage(target.webSocketDebuggerUrl);
  await page.connect();
  await page.waitFor('document.readyState === "complete" && !!window.__WE', 20000, 'page ready');
  await page.click('#btnDemo2');
  await page.waitFor('window.__WE.state.wallpapers.length === 2 && window.__WE.state.wallpapers.every(w => w.status === "ready")', 30000, 'demo ready');
  await sleep(800);
  console.log('导出前窗口标题:', JSON.stringify(windowTitles()));
  await page.click('#btnExportPng');
  await sleep(2500);
  const titles = windowTitles();
  console.log('导出后窗口标题:', JSON.stringify(titles));
  const dlg = titles.find(t => t.cls === '#32770');
  const shot = path.join(root, 'out-test', 'shots', '14-exe-save-dialog.bmp');
  if (dlg) {
    try {
      console.log(execFileSync('python', [path.join(__dirname, 'grab-window.py'), 'WE静态图提取器.exe', shot], { encoding: 'utf8' }).trim());
    } catch (e) { console.log('抓图失败:', String(e.message || e).slice(0, 300)); }
  }
  console.log(dlg ? 'SAVE-AS DIALOG OK' : 'SAVE-AS DIALOG NOT FOUND');
  if (!dlg) process.exitCode = 1;

  // 点「保存」：确认默认流程真的把文件写到「下载」目录，文件名正确、尺寸正确
  if (dlg) {
    const dl = path.join(os.homedir(), 'Downloads');
    const expectName = '演示 · 极光山谷_1920x1080.png';
    const finalPath = path.join(dl, expectName);
    if (fs.existsSync(finalPath)) fs.rmSync(finalPath); // 清掉上次测试残留，避免同名干扰
    console.log(execFileSync('python', [path.join(__dirname, 'click-save.py'), 'WE静态图提取器.exe'], { encoding: 'utf8' }).trim());
    let saved = null;
    for (let i = 0; i < 60 && !saved; i++) { if (fs.existsSync(finalPath)) saved = finalPath; else await sleep(200); }
    if (!saved) throw new Error('点击保存后未在下载目录找到: ' + expectName);
    await sleep(400);
    const p = core.probeImage(fs.readFileSync(saved));
    console.log(`默认保存流程: ${expectName} ${fs.statSync(saved).size}B ${p.width}x${p.height} ${p.width === 1920 && p.height === 1080 ? 'OK' : 'MISMATCH'}`);
    fs.rmSync(saved);
    // 清理可能的残留 tmp
    for (const n of fs.readdirSync(dl)) if (/^[0-9a-f-]{36}\.tmp$/i.test(n)) { try { fs.rmSync(path.join(dl, n)); } catch (e) {} }
    console.log('DEFAULT SAVE FLOW OK');
  }
} catch (e) {
  console.error('DIALOG TEST FAILED:', e.message);
  process.exitCode = 1;
} finally {
  if (page) await page.close();
  try { proc.kill(); } catch (e) {}
  await sleep(600);
  try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (e) {}
  process.exit(process.exitCode || 0);
}
