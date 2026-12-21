// 裁剪并放大图片区域：node tools/e2e/img-crop.mjs <in.png> <out.png> <x> <y> <w> <h> [scale=3]
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { launchChrome } from './cdp.mjs';

const [inp, out, x, y, w, h, s] = process.argv.slice(2);
const S = Number(s) || 3;
const chrome = await launchChrome({ port: 9352 });
const page = await chrome.newPage();
try {
  await page.goto(pathToFileURL(path.resolve(inp)).href);
  const dataUrl = await page.evaluate(`new Promise(function(res){var img=new Image();img.onload=function(){var c=document.createElement('canvas');c.width=${w}*${S};c.height=${h}*${S};var g=c.getContext('2d');g.imageSmoothingEnabled=false;g.drawImage(img,${x},${y},${w},${h},0,0,${w}*${S},${h}*${S});res(c.toDataURL('image/png'));};img.onerror=function(){res('ERR');};img.src=location.href;})`);
  if (dataUrl === 'ERR') throw new Error('load fail');
  fs.writeFileSync(out, Buffer.from(dataUrl.split(',')[1], 'base64'));
  console.log('cropped', out);
} finally { await page.close(); await chrome.close(); }
