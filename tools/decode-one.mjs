// 按路径片段解码指定贴图：node tools/decode-one.mjs <pkgPath> <pathSubstr> <outBase>
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../src/core.js');
const an = require('../src/analyze.js');

const [pkgPath, sub, outBase] = process.argv.slice(2);
function src(file) {
  return {
    size: fs.statSync(file).size,
    read(s, e) {
      const len = Math.min(e, fs.statSync(file).size) - s;
      const b = Buffer.alloc(len);
      const fd = fs.openSync(file, 'r');
      fs.readSync(fd, b, 0, len, s);
      fs.closeSync(fd);
      return Promise.resolve(new Uint8Array(b.buffer, b.byteOffset, b.byteLength));
    }
  };
}
const index = await an.loadPkgIndex(src(pkgPath));
const entry = index.entries.find(e => e.path.includes(sub));
if (!entry) { console.log('not found', sub, index.entries.map(e => e.path).join('\n')); process.exit(1); }
const bytes = await an.readEntry(index, entry);
const tex = core.parseTex(bytes);
const dec = core.decodeTexPrimary(tex);
const t0 = Date.now();
if (dec.kind === 'imagefile') {
  fs.writeFileSync(outBase + '.' + dec.ext, dec.bytes);
  console.log('imagefile', dec.width + 'x' + dec.height, dec.ext, dec.bytes.length, '->', outBase + '.' + dec.ext);
} else if (dec.kind === 'rgba') {
  const png = await core.encodePNG(dec.rgba, dec.width, dec.height);
  fs.writeFileSync(outBase + '.png', png);
  console.log('rgba', dec.width + 'x' + dec.height, 'src', dec.sourceWidth + 'x' + dec.sourceHeight, dec.sourceFormat, png.length, '->', outBase + '.png', (Date.now() - t0) + 'ms');
} else {
  fs.writeFileSync(outBase + '.mp4', dec.bytes);
  console.log('mp4', dec.width + 'x' + dec.height, dec.bytes.length);
}
