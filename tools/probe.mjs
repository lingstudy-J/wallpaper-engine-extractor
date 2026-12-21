// 探测真实 Wallpaper Engine 壁纸包结构：node tools/probe.mjs <workshopDir> [pkgLimit]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../src/core.js');

const dir = process.argv[2] || 'D:/Steam/steamapps/workshop/content/431960';
const pkgLimit = parseInt(process.argv[3] || '99', 10);
const only = process.argv[4];

const subs = fs.readdirSync(dir).filter(n => fs.statSync(path.join(dir, n)).isDirectory());
let shown = 0;
for (const id of subs) {
  if (only && id !== only) continue;
  const pkgPath = path.join(dir, id, 'scene.pkg');
  if (!fs.existsSync(pkgPath)) continue;
  if (shown >= pkgLimit) break;
  shown++;
  const buf = fs.readFileSync(pkgPath);
  console.log('\n========== ' + id + '  pkg=' + (buf.length / 1048576).toFixed(2) + 'MB');
  try {
    const pkg = core.parsePkg(buf);
    console.log('magic=' + pkg.magic + ' entries=' + pkg.entries.length + ' dataStart=' + pkg.dataStart);
    for (const e of pkg.entries) {
      const ext = path.extname(e.path).toLowerCase();
      if (ext === '.tex') {
        try {
          const tex = core.parseTex(e.data);
          const mip = tex.images[0]?.mipmaps[0];
          console.log(`  TEX  ${e.path}  len=${e.length}  fmt=${tex.formatName} flags=${tex.flags} tex=${tex.texWidth}x${tex.texHeight} img=${tex.imageWidth}x${tex.imageHeight} cont=${tex.containerMagic} imgFmt=${tex.imageFormatName} imgs=${tex.images.length} mips=${tex.mipmapCount} mip0=${mip?.width}x${mip?.height} lz4=${mip?.isLz4} bytes=${mip?.bytes.length} sniff=${core.sniffImage(mip?.bytes || new Uint8Array())}`);
          if (only) {
            const t0 = Date.now();
            const res = core.decodeTexPrimary(tex);
            console.log('       decode => kind=' + res.kind + ' ' + res.width + 'x' + res.height + ' src=' + res.sourceWidth + 'x' + res.sourceHeight + ' (' + res.sourceFormat + ') ' + (Date.now() - t0) + 'ms' + (res.rgba ? ' rgbaLen=' + res.rgba.length : ' bytes=' + res.bytes.length));
          }
        } catch (err) {
          console.log('  TEX! ' + e.path + ' 解析失败: ' + err.message);
        }
      } else {
        console.log(`  FILE ${e.path}  len=${e.length}  head=${JSON.stringify(Buffer.from(e.data.subarray(0, 16)).toString('latin1'))}`);
      }
    }
    const sj = pkg.entries.find(e => e.path.toLowerCase().endsWith('scene.json'));
    if (sj) {
      const txt = Buffer.from(sj.data).toString('utf8');
      console.log('  scene.json length=' + txt.length + ' preview: ' + txt.slice(0, 700).replace(/\s+/g, ' '));
    }
  } catch (err) {
    console.log('  PKG 解析失败: ' + err.message);
  }
}
