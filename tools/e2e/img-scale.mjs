// 缩放 / 拼接图片（用于和 WE 参考帧对比）：node tools/e2e/img-scale.mjs <in.png> <out.png> [width=1280] [height=720]
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { launchChrome, sleep } from './cdp.mjs';

const [inp, out, wArg, hArg] = process.argv.slice(2);
const W = Number(wArg) || 1280, H = Number(hArg) || 720;
const chrome = await launchChrome({ port: 9351 });
const page = await chrome.newPage();
try {
  await page.goto(pathToFileURL(path.resolve(inp)).href);
  const dataUrl = await page.evaluate(`new Promise(function(res){var img=new Image();img.onload=function(){var c=document.createElement('canvas');c.width=${W};c.height=${H};var x=c.getContext('2d');x.imageSmoothingEnabled=true;x.imageSmoothingQuality='high';x.fillStyle='#fff';x.fillRect(0,0,${W},${H});var s=Math.min(${W}/img.naturalWidth,${H}/img.naturalHeight);var dw=img.naturalWidth*s,dh=img.naturalHeight*s;x.drawImage(img,(${W}-dw)/2,(${H}-dh)/2,dw,dh);res(c.toDataURL('image/png'));};img.onerror=function(){res('ERR');};img.src=location.href;})`);
  if (dataUrl === 'ERR') throw new Error('图片加载失败');
  fs.writeFileSync(out, Buffer.from(dataUrl.split(',')[1], 'base64'));
  console.log('scaled', out);
} finally { await page.close(); await chrome.close(); }
