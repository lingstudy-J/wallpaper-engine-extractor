// 构建单文件应用：node tools/build.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const src = (f) => fs.readFileSync(path.join(root, 'src', f), 'utf8');
const safeJs = (code) => code.replace(/<\/script/gi, '<\\/script');

let html = src('index.template.html');
const css = src('styles.css');
const core = safeJs(src('core.js'));
const render = safeJs(src('render.js'));
const analyze = safeJs(src('analyze.js'));
const demo = safeJs(src('demo.js'));
const app = safeJs(src('app.js'));

html = html.replace('/*__STYLES__*/', () => css)
  .replace('/*__LANG__*/', () => safeJs(src('language.js')))
  .replace('/*__CORE__*/', () => core)
  .replace('/*__RENDER__*/', () => render)
  .replace('/*__ANALYZE__*/', () => analyze)
  .replace('/*__DEMO__*/', () => demo)
  .replace('/*__APP__*/', () => app);

const outDir = path.join(root, 'dist');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 'WE静态图提取器.html');
fs.writeFileSync(outFile, html, 'utf8');
console.log('built:', outFile, (Buffer.byteLength(html) / 1024).toFixed(1) + ' KB');
