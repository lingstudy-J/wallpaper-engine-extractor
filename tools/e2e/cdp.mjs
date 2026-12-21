// 极简 CDP 客户端（仅用 Node 22 内置 fetch / WebSocket），用于驱动本机 Chrome 做 E2E 测试
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const sleep = (ms) => new Promise(r => setTimeout(r, ms));

export async function launchChrome(opts = {}) {
  const port = opts.port || 9333;
  const exe = opts.exe || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'we-e2e-'));
  const args = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--allow-file-access-from-files', '--autoplay-policy=no-user-gesture-required',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    `--window-size=${opts.width || 1440},${opts.height || 900}`,
    '--force-device-scale-factor=1',
    '--headless=new',
    '--hide-scrollbars',
    'about:blank'
  ];
  const proc = spawn(exe, args, { stdio: 'ignore' });
  let up = false;
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (r.ok) { up = true; break; }
    } catch (e) {}
    await sleep(150);
  }
  if (!up) { try { proc.kill(); } catch (e) {} throw new Error('Chrome 启动失败'); }
  const browserInfo = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  return {
    proc, port, userDataDir, browserInfo,
    async newPage() {
      const r = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' });
      const target = await r.json();
      const page = new CDPPage(target.webSocketDebuggerUrl);
      await page.connect();
      return page;
    },
    async close() {
      try { await fetch(`http://127.0.0.1:${port}/json/close/browser`); } catch (e) {}
      try { proc.kill(); } catch (e) {}
      await sleep(300);
      try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (e) {}
    }
  };
}

export class CDPPage {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.seq = 0;
    this.pending = new Map();
    this.events = [];
    this.consoleErrors = [];
    this.pageErrors = [];
  }
  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.addEventListener('open', async () => {
        try {
          await this.send('Page.enable');
          await this.send('Runtime.enable');
          await this.send('DOM.enable');
          resolve();
        } catch (e) { reject(e); }
      });
      this.ws.addEventListener('error', (e) => reject(new Error('WebSocket error')));
      this.ws.addEventListener('message', (ev) => {
        let msg;
        try { msg = JSON.parse(ev.data); } catch (e) { return; }
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve, reject } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) reject(new Error(msg.error.message + ' ' + (msg.error.data || '')));
          else resolve(msg.result);
        } else if (msg.method) {
          if (msg.method === 'Runtime.exceptionThrown') {
            const d = msg.params.exceptionDetails;
            this.pageErrors.push((d.exception && (d.exception.description || d.exception.value)) || d.text);
          } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
            this.consoleErrors.push(msg.params.args.map(a => a.value || a.description || '').join(' '));
          }
        }
      });
    });
  }
  send(method, params = {}) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async setViewport(width, height) {
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  }
  async setDownloadDir(dir) {
    fs.mkdirSync(dir, { recursive: true });
    try { await this.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir, eventsEnabled: true }); }
    catch (e) { await this.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: dir }); }
  }
  async goto(url) {
    await this.send('Page.navigate', { url });
    await sleep(300);
  }
  async evaluate(expr, opts = {}) {
    const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: opts.awaitPromise !== false, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error('evaluate 异常: ' + ((d.exception && (d.exception.description || d.exception.value)) || d.text));
    }
    return r.result ? r.result.value : undefined;
  }
  async waitFor(condExpr, timeout = 30000, label = '') {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      let v = false;
      try { v = await this.evaluate(condExpr); } catch (e) {}
      if (v) return v;
      await sleep(120);
    }
    throw new Error('waitFor 超时: ' + (label || condExpr));
  }
  async screenshot(file) {
    const r = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
    return file;
  }
  async click(selector) {
    const ok = await this.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`);
    if (!ok) throw new Error('点击失败，找不到元素: ' + selector);
  }
  async setFiles(selector, files) {
    const doc = await this.send('DOM.getDocument', { depth: 0 });
    const q = await this.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector });
    if (!q.nodeId) throw new Error('找不到文件输入框: ' + selector);
    await this.send('DOM.setFileInputFiles', { nodeId: q.nodeId, files });
  }
  async waitForDownload(dir, pattern, timeout = 60000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const names = fs.readdirSync(dir).filter(n => !n.endsWith('.crdownload') && pattern.test(n));
      if (names.length) {
        const f = path.join(dir, names[0]);
        // 等文件大小稳定
        let prev = -1, size = fs.statSync(f).size;
        for (let i = 0; i < 20 && size !== prev; i++) { prev = size; await sleep(120); try { size = fs.statSync(f).size; } catch (e) {} }
        return f;
      }
      await sleep(150);
    }
    throw new Error('等待下载超时: ' + pattern + '，目录内容: ' + fs.readdirSync(dir).join(', '));
  }
  async close() {
    try { this.ws.close(); } catch (e) {}
  }
}
