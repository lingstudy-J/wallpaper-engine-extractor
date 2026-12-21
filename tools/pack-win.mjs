// 打包 Windows 桌面版：node tools/pack-win.mjs [--no-build] [--no-pack]
// 1) 重新构建单文件 HTML（dist/WE静态图提取器.html）
// 2) 把 HTML / 使用说明复制进 electron/ 作为应用资源
// 3) 用 @electron/packager 生成 dist/win/WE静态图提取器-win32-x64/WE静态图提取器.exe
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const distDir = path.join(root, 'dist');
const electronDir = path.join(root, 'electron');
const args = new Set(process.argv.slice(2));

// ---------- 1) 构建 HTML ----------
if (!args.has('--no-build')) {
  console.log('[1/3] 构建单文件 HTML …');
  execFileSync(process.execPath, [path.join(__dirname, 'build.mjs')], { stdio: 'inherit' });
}

// ---------- 2) 同步资源到 electron/ ----------
console.log('[2/3] 同步应用资源 …');
const htmlSrc = path.join(distDir, 'WE静态图提取器.html');
const readmeSrc = path.join(distDir, '使用说明.txt');
if (!fs.existsSync(htmlSrc)) throw new Error('缺少构建产物: ' + htmlSrc);
const appDir = path.join(electronDir, 'app');
fs.mkdirSync(appDir, { recursive: true });
fs.copyFileSync(htmlSrc, path.join(appDir, 'WE静态图提取器.html'));
if (fs.existsSync(readmeSrc)) fs.copyFileSync(readmeSrc, path.join(electronDir, '使用说明.txt'));
console.log('      app/WE静态图提取器.html', fs.statSync(path.join(appDir, 'WE静态图提取器.html')).size, 'bytes');
console.log('      使用说明.txt', fs.existsSync(path.join(electronDir, '使用说明.txt')) ? fs.statSync(path.join(electronDir, '使用说明.txt')).size + ' bytes' : '(缺失)');

if (args.has('--no-pack')) process.exit(0);

// ---------- 3) Electron 打包 ----------
console.log('[3/3] Electron 打包 win32-x64 …');
const req = createRequire(path.join(electronDir, 'package.json'));
const packagerEntry = req.resolve('@electron/packager');
const { packager } = await import(pathToFileURL(packagerEntry).href);
const electronVersion = JSON.parse(fs.readFileSync(path.join(electronDir, 'node_modules', 'electron', 'package.json'), 'utf8')).version;

const outDir = path.join(distDir, 'win');
const APP_NAME = 'WE静态图提取器';
const EXE_NAME = 'WE静态图提取器';

const appPaths = await packager({
  dir: electronDir,
  out: outDir,
  name: APP_NAME,
  executableName: EXE_NAME,
  appVersion: '1.0.0',
  platform: 'win32',
  arch: 'x64',
  electronVersion,
  asar: true,
  prune: true,
  overwrite: true,
  icon: path.join(electronDir, 'assets', 'icon.ico'),
  appCopyright: 'WE Static Extractor',
  win32metadata: {
    FileDescription: 'WE 静态图提取器 — Wallpaper Engine 动态壁纸提取静态图',
    ProductName: APP_NAME,
    CompanyName: 'WE Static Extractor',
    OriginalFilename: EXE_NAME + '.exe',
    InternalName: 'WEStaticExtractor',
    LegalCopyright: 'Copyright (c) 2026 WE Static Extractor'
  },
  // 应用本身没有运行时 npm 依赖：开发期文件与 node_modules 全部排除，保持 asar 干净
  ignore: [
    /^\/node_modules(\/|$)/,
    /^\/package-lock\.json$/,
    /^\/app\/.*\.map$/,
    /^\/tools(\/|$)/
  ],
  download: {
    mirrorOptions: { mirror: process.env.ELECTRON_MIRROR || 'https://npmmirror.com/mirrors/electron/' }
  }
});

console.log('打包完成:');
for (const p of appPaths) {
  const exe = path.join(p, EXE_NAME + '.exe');
  console.log('  ', p, fs.existsSync(exe) ? '  [exe ' + (fs.statSync(exe).size / 1048576).toFixed(1) + ' MB]' : '  [缺少 exe]');
}
