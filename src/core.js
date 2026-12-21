/*
 * WECore — Wallpaper Engine 资源解析核心（纯 JS，无依赖，浏览器 / Node 通用）
 *  - scene.pkg (PKGV) 包解析
 *  - .tex (TEXV0005) 纹理解析：LZ4 解压、DXT1/3/5 解码、内嵌 PNG/JPG 直取、RGBA/R8/RG88 原始像素
 *  - 输出始终使用纹理头里的 ImageWidth × ImageHeight（原始分辨率），必要时做左上角裁剪
 */
(function (root, factory) {
  if (typeof module === 'object' && typeof module.exports === 'object') {
    module.exports = factory();
  } else {
    root.WECore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const tr = globalThis.WEText || ((zh) => zh);

  // ---------------------------------------------------------------------------
  // 基础工具
  // ---------------------------------------------------------------------------
  function toU8(buf) {
    if (buf instanceof Uint8Array) return buf;
    if (buf instanceof ArrayBuffer) return new Uint8Array(buf);
    if (ArrayBuffer.isView(buf)) return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    throw new Error(tr('不支持的二进制类型', 'Unsupported binary type'));
  }

  var utf8Decoder = (typeof TextDecoder !== 'undefined') ? new TextDecoder('utf-8') : null;
  function utf8(bytes) {
    if (utf8Decoder) return utf8Decoder.decode(bytes);
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return s;
  }

  function Reader(u8) {
    this.u8 = u8;
    this.dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    this.pos = 0;
  }
  Reader.prototype = {
    get length() { return this.u8.length; },
    remaining: function () { return this.u8.length - this.pos; },
    need: function (n) {
      if (n < 0 || this.pos + n > this.u8.length) {
        var err = new Error(tr('数据越界（offset ', 'Out of bounds (offset ') + this.pos + tr('，需要 ', ', need ') + n + tr(' 字节）', ' bytes)'));
        err.code = 'TRUNCATED';
        throw err;
      }
    },
    i32: function () { this.need(4); var v = this.dv.getInt32(this.pos, true); this.pos += 4; return v; },
    u32: function () { this.need(4); var v = this.dv.getUint32(this.pos, true); this.pos += 4; return v; },
    f32: function () { this.need(4); var v = this.dv.getFloat32(this.pos, true); this.pos += 4; return v; },
    bytes: function (n) { this.need(n); var s = this.u8.subarray(this.pos, this.pos + n); this.pos += n; return s; },
    skip: function (n) { this.need(n); this.pos += n; },
    // 以 \0 结尾的 ASCII 字符串（魔数等）
    cstr: function (maxLen) {
      var out = '', limit = maxLen > 0 ? Math.min(this.u8.length, this.pos + maxLen) : this.u8.length;
      while (this.pos < limit) {
        var c = this.u8[this.pos++];
        if (c === 0) break;
        out += String.fromCharCode(c);
      }
      return out;
    },
    // int32 长度前缀 + UTF8 字符串
    i32str: function (maxLen) {
      var n = this.i32();
      if (n < 0 || n > 1 << 20) throw new Error(tr('字符串长度异常: ', 'Invalid string length: ') + n);
      if (maxLen > -1) n = Math.min(n, maxLen);
      this.need(n);
      var s = utf8(this.u8.subarray(this.pos, this.pos + n));
      this.pos += n;
      return s;
    }
  };

  // ---------------------------------------------------------------------------
  // scene.pkg (PKGV000x)
  // 结构：i32str("PKGV0007") | i32 entryCount | { i32str(path) i32 offset i32 length } * count | data...
  // entry 数据绝对偏移 = dataStart + offset
  // ---------------------------------------------------------------------------
  function parsePkgHeader(buf) {
    var r = new Reader(toU8(buf));
    var magic = r.i32str(32);
    if (magic.slice(0, 4) !== 'PKGV') {
      throw new Error(tr('不是 Wallpaper Engine 的 scene.pkg（文件头为 "', 'Invalid scene.pkg (header "') + magic.slice(0, 8) + tr('"）', '")'));
    }
    var count = r.i32();
    if (count < 0 || count > 100000) throw new Error(tr('pkg 条目数量异常: ', 'Invalid package entry count: ') + count);
    var entries = [];
    for (var i = 0; i < count; i++) {
      var path = r.i32str(255);
      var offset = r.i32();
      var length = r.i32();
      entries.push({ path: path, offset: offset, length: length, absOffset: -1 });
    }
    var dataStart = r.pos;
    for (var j = 0; j < entries.length; j++) entries[j].absOffset = dataStart + entries[j].offset;
    return { magic: magic, entries: entries, dataStart: dataStart, headerSize: dataStart };
  }

  // 一次性解析（内存中的完整 pkg）
  function parsePkg(buf) {
    var u8 = toU8(buf);
    var pkg = parsePkgHeader(u8);
    for (var i = 0; i < pkg.entries.length; i++) {
      var e = pkg.entries[i];
      if (e.absOffset < 0 || e.absOffset + e.length > u8.length) throw new Error(tr('pkg 条目越界: ', 'Package entry out of bounds: ') + e.path);
      e.data = u8.subarray(e.absOffset, e.absOffset + e.length);
    }
    return pkg;
  }

  // ---------------------------------------------------------------------------
  // .tex (TEXV0005 / TEXI0001 / TEXB0001-0004 [/ TEXS000x])
  // ---------------------------------------------------------------------------
  var TEX_FORMAT_NAMES = { 0: 'RGBA8888', 4: 'DXT5', 6: 'DXT3', 7: 'DXT1', 8: 'RG88', 9: 'R8' };

  // FreeImageFormat -> {ext, mime, name}
  var FIF_INFO = {
    0: { ext: 'bmp', mime: 'image/bmp', name: 'BMP' },
    1: { ext: 'ico', mime: 'image/x-icon', name: 'ICO' },
    2: { ext: 'jpg', mime: 'image/jpeg', name: 'JPEG' },
    13: { ext: 'png', mime: 'image/png', name: 'PNG' },
    17: { ext: 'tga', mime: 'image/x-tga', name: 'TGA' },
    18: { ext: 'tif', mime: 'image/tiff', name: 'TIFF' },
    24: { ext: 'dds', mime: 'image/vnd-ms.dds', name: 'DDS' },
    25: { ext: 'gif', mime: 'image/gif', name: 'GIF' },
    26: { ext: 'hdr', mime: 'image/vnd.radiance', name: 'HDR' },
    29: { ext: 'exr', mime: 'image/x-exr', name: 'EXR' },
    35: { ext: 'mp4', mime: 'video/mp4', name: 'MP4' }
  };
  function fifInfo(fif) {
    return FIF_INFO[fif] || { ext: 'bin', mime: 'application/octet-stream', name: 'FIF_' + fif };
  }

  // opts.partial = true 时只解析到「首图首 mipmap 的头信息」，允许缓冲区被截断（用于快速读取元数据）
  function parseTex(buf, opts) {
    var partial = !!(opts && opts.partial);
    var u8 = toU8(buf);
    var r = new Reader(u8);
    var magic1 = r.cstr(16);
    if (magic1 !== 'TEXV0005') throw new Error(tr('未知 TEX 版本魔数: "', 'Unknown TEX version: "') + magic1 + '"');
    var magic2 = r.cstr(16);
    if (magic2 !== 'TEXI0001') throw new Error(tr('未知 TEX 头魔数: "', 'Unknown TEX header: "') + magic2 + '"');

    var format = r.i32();
    var flags = r.i32();
    var texWidth = r.i32(), texHeight = r.i32();
    var imageWidth = r.i32(), imageHeight = r.i32();
    var unk0 = r.u32();

    var containerMagic = r.cstr(16);
    var imageCount = r.i32();
    if (imageCount < 0 || imageCount > 4096) throw new Error(tr('TEX 图像数量异常: ', 'Invalid TEX image count: ') + imageCount);
    var imageFormat = -1;
    var containerVersion;
    if (containerMagic === 'TEXB0001') containerVersion = 1;
    else if (containerMagic === 'TEXB0002') containerVersion = 2;
    else if (containerMagic === 'TEXB0003') { containerVersion = 3; imageFormat = r.i32(); }
    else if (containerMagic === 'TEXB0004') {
      containerVersion = 4;
      imageFormat = r.i32();
      var isVideoMp4 = r.i32() === 1;
      if (imageFormat === -1 && isVideoMp4) imageFormat = 35; // FIF_MP4
    } else {
      throw new Error(tr('未知 TEX 容器魔数: "', 'Unknown TEX container: "') + containerMagic + '"');
    }
    // TEXB0004 且不是 MP4 时，mipmap 布局与 V2/V3 相同
    var mipLayout = (containerVersion === 4 && imageFormat !== 35) ? 3 : containerVersion;

    var images = [];
    var firstMip = null;
    outer:
    for (var i = 0; i < imageCount; i++) {
      var mipCount = r.i32();
      if (mipCount < 0 || mipCount > 64) throw new Error(tr('mipmap 数量异常: ', 'Invalid mipmap count: ') + mipCount);
      var mipmaps = [];
      for (var m = 0; m < mipCount; m++) {
        var width, height, isLz4 = false, decompressedSize = 0;
        if (mipLayout === 1) {
          width = r.i32(); height = r.i32();
        } else if (mipLayout === 4) {
          var p1 = r.i32(), p2 = r.i32();
          r.cstr(4096); // condition json
          var p3 = r.i32();
          width = r.i32(); height = r.i32();
          isLz4 = r.i32() === 1;
          decompressedSize = r.i32();
        } else {
          width = r.i32(); height = r.i32();
          isLz4 = r.i32() === 1;
          decompressedSize = r.i32();
        }
        var byteCount = r.i32();
        if (byteCount < 0) throw new Error(tr('mipmap 字节数异常: ', 'Invalid mipmap size: ') + byteCount);
        var bytes;
        if (partial && r.pos + byteCount > u8.length) {
          bytes = null; // 元数据模式：数据未完整读入
        } else {
          bytes = r.bytes(byteCount);
        }
        var mip = { width: width, height: height, isLz4: isLz4, decompressedSize: decompressedSize, bytes: bytes, byteLength: byteCount };
        mipmaps.push(mip);
        if (!firstMip) firstMip = mip;
        if (partial) break outer;
      }
      images.push({ mipmaps: mipmaps });
    }

    var isGif = (flags & 4) !== 0;
    var isVideo = (flags & 32) !== 0 || imageFormat === 35;
    var frameInfo = null;
    if (!partial && isGif && r.remaining() >= 8) {
      try {
        var fMagic = r.cstr(16);
        var frameCount = r.i32();
        var fi = { magic: fMagic, frameCount: frameCount, gifWidth: 0, gifHeight: 0 };
        if (fMagic === 'TEXS0003') { fi.gifWidth = r.i32(); fi.gifHeight = r.i32(); }
        frameInfo = fi;
      } catch (e) { frameInfo = null; }
    }

    return {
      version: magic1,
      format: format,
      formatName: TEX_FORMAT_NAMES[format] || ('UNKNOWN_' + format),
      flags: flags,
      texWidth: texWidth, texHeight: texHeight,
      imageWidth: imageWidth, imageHeight: imageHeight,
      unk0: unk0,
      containerMagic: containerMagic,
      containerVersion: containerVersion,
      imageFormat: imageFormat,
      imageFormatName: imageFormat === -1 ? null : fifInfo(imageFormat).name,
      isGif: isGif,
      isVideo: isVideo,
      images: images,
      frameInfo: frameInfo,
      firstMip: firstMip,
      mipmapCount: images.length ? images[0].mipmaps.length : 0,
      imageCount: imageCount,
      partial: partial
    };
  }

  // ---------------------------------------------------------------------------
  // LZ4 block 解压
  // ---------------------------------------------------------------------------
  function lz4Decompress(src, destSize) {
    src = toU8(src);
    var dst = new Uint8Array(destSize);
    var ip = 0, op = 0, n = src.length;
    while (ip < n) {
      var token = src[ip++];
      var litLen = token >> 4;
      if (litLen === 15) {
        var b;
        do { if (ip >= n) throw new Error(tr('LZ4 字面量长度越界', 'LZ4 literal length out of bounds')); b = src[ip++]; litLen += b; } while (b === 255);
      }
      if (litLen > 0) {
        if (ip + litLen > n || op + litLen > destSize) throw new Error(tr('LZ4 字面量拷贝越界', 'LZ4 literal copy out of bounds'));
        dst.set(src.subarray(ip, ip + litLen), op);
        ip += litLen; op += litLen;
      }
      if (ip >= n) break;
      if (ip + 2 > n) throw new Error(tr('LZ4 偏移读取越界', 'LZ4 offset out of bounds'));
      var offset = src[ip] | (src[ip + 1] << 8); ip += 2;
      if (offset === 0 || offset > op) throw new Error(tr('LZ4 回溯偏移非法: ', 'Invalid LZ4 back-reference: ') + offset);
      var matchLen = token & 15;
      if (matchLen === 15) {
        var b2;
        do { if (ip >= n) throw new Error(tr('LZ4 匹配长度越界', 'LZ4 match length out of bounds')); b2 = src[ip++]; matchLen += b2; } while (b2 === 255);
      }
      matchLen += 4;
      if (op + matchLen > destSize) throw new Error(tr('LZ4 匹配拷贝越界', 'LZ4 match out of bounds'));
      var ref = op - offset;
      for (var k = 0; k < matchLen; k++) dst[op + k] = dst[ref + k];
      op += matchLen;
    }
    if (op !== destSize) throw new Error(tr('LZ4 解压长度不符: ', 'LZ4 output size mismatch: ') + op + ' / ' + destSize);
    return dst;
  }

  // ---------------------------------------------------------------------------
  // DXT1 / DXT3 / DXT5 解码（移植自 RePKG DXT.cs / libsquish）
  // 返回 RGBA8888 Uint8Array，尺寸 width × height
  // ---------------------------------------------------------------------------
  function decodeDXT(width, height, data, kind) {
    data = toU8(data);
    var rgba = new Uint8Array(width * height * 4);
    var isDxt1 = kind === 'dxt1';
    var bytesPerBlock = isDxt1 ? 8 : 16;
    var codes = new Uint8Array(16);
    var alphaCodes = new Uint8Array(8);
    var src = 0;

    for (var y = 0; y < height; y += 4) {
      for (var x = 0; x < width; x += 4) {
        if (src + bytesPerBlock > data.length) { src += bytesPerBlock; continue; }
        var colorIdx = isDxt1 ? src : src + 8;

        // ---- 颜色端点 ----
        var c0 = data[colorIdx] | (data[colorIdx + 1] << 8);
        var c1 = data[colorIdx + 2] | (data[colorIdx + 3] << 8);
        unpack565(c0, codes, 0);
        unpack565(c1, codes, 4);
        for (var i = 0; i < 3; i++) {
          var cc = codes[i], dd = codes[4 + i];
          if (isDxt1 && c0 <= c1) {
            codes[8 + i] = (cc + dd) >> 1;
            codes[12 + i] = 0;
          } else {
            codes[8 + i] = ((2 * cc + dd) / 3) | 0;
            codes[12 + i] = ((cc + 2 * dd) / 3) | 0;
          }
        }
        codes[11] = 255;
        codes[15] = (isDxt1 && c0 <= c1) ? 0 : 255;

        // ---- Alpha 码表 ----
        if (kind === 'dxt5') {
          var a0 = data[src], a1 = data[src + 1];
          alphaCodes[0] = a0; alphaCodes[1] = a1;
          if (a0 <= a1) {
            for (var ai = 1; ai < 5; ai++) alphaCodes[1 + ai] = (((5 - ai) * a0 + ai * a1) / 5) | 0;
            alphaCodes[6] = 0; alphaCodes[7] = 255;
          } else {
            for (var aj = 1; aj < 7; aj++) alphaCodes[1 + aj] = (((7 - aj) * a0 + aj * a1) / 7) | 0;
          }
        }

        // ---- 写入 4x4 像素 ----
        var packed0 = data[colorIdx + 4], packed1 = data[colorIdx + 5], packed2 = data[colorIdx + 6], packed3 = data[colorIdx + 7];
        for (var py = 0; py < 4; py++) {
          var sy = y + py;
          if (sy >= height) continue;
          var packed = py === 0 ? packed0 : py === 1 ? packed1 : py === 2 ? packed2 : packed3;
          for (var px = 0; px < 4; px++) {
            var sx = x + px;
            if (sx >= width) continue;
            var idx = (packed >> (2 * px)) & 3;
            var o = 4 * (width * sy + sx);
            rgba[o] = codes[idx * 4];
            rgba[o + 1] = codes[idx * 4 + 1];
            rgba[o + 2] = codes[idx * 4 + 2];
            var alpha = codes[idx * 4 + 3];
            if (kind === 'dxt3') {
              var p = py * 4 + px;
              var q = data[src + (p >> 1)];
              var nib = (p & 1) ? (q >> 4) : (q & 0x0F);
              alpha = (nib << 4) | nib;
            } else if (kind === 'dxt5') {
              var ap = py * 4 + px;
              var bits = ap < 8
                ? (data[src + 2] | (data[src + 3] << 8) | (data[src + 4] << 16))
                : (data[src + 5] | (data[src + 6] << 8) | (data[src + 7] << 16));
              var aidx = (bits >> (3 * (ap & 7))) & 7;
              alpha = alphaCodes[aidx];
            }
            rgba[o + 3] = alpha;
          }
        }
        src += bytesPerBlock;
      }
    }
    return rgba;
  }

  function unpack565(value, colour, off) {
    var red = (value >> 11) & 0x1F;
    var green = (value >> 5) & 0x3F;
    var blue = value & 0x1F;
    colour[off] = (red << 3) | (red >> 2);
    colour[off + 1] = (green << 2) | (green >> 4);
    colour[off + 2] = (blue << 3) | (blue >> 2);
    colour[off + 3] = 255;
  }

  // ---------------------------------------------------------------------------
  // 将 TEX 的首帧解码为静态图像
  // 返回：
  //   { kind: 'rgba', rgba: Uint8Array, width, height, sourceWidth, sourceHeight, sourceFormat }
  //   { kind: 'imagefile', bytes, ext, mime, width, height, sourceFormat }
  //   { kind: 'mp4', bytes, width, height }
  // 其中 width/height 恒为原始分辨率（TEX 头 ImageWidth/ImageHeight）
  // ---------------------------------------------------------------------------
  function decodeTexPrimary(tex) {
    if (!tex.images.length || !tex.images[0].mipmaps.length) throw new Error(tr('TEX 中没有可用的图像帧', 'No frames in TEX'));
    var mip = tex.images[0].mipmaps[0];
    var bytes = mip.bytes;
    if (mip.isLz4) {
      bytes = lz4Decompress(bytes, mip.decompressedSize || 0);
    }
    var outW = tex.imageWidth > 0 ? tex.imageWidth : mip.width;
    var outH = tex.imageHeight > 0 ? tex.imageHeight : mip.height;

    if (tex.isVideo) {
      return { kind: 'mp4', bytes: bytes, ext: 'mp4', mime: 'video/mp4', width: outW, height: outH, sourceWidth: mip.width, sourceHeight: mip.height, sourceFormat: 'MP4' };
    }

    // 1) 容器直接内嵌标准图片文件（PNG / JPG / GIF / ...）
    if (tex.imageFormat !== -1) {
      var info = fifInfo(tex.imageFormat);
      var dim = probeImage(bytes, tex.imageFormat);
      return {
        kind: 'imagefile', bytes: bytes, ext: info.ext, mime: info.mime,
        width: dim.width || outW, height: dim.height || outH,
        sourceWidth: mip.width, sourceHeight: mip.height, sourceFormat: info.name
      };
    }

    // 2) 原始像素 / DXT 压缩块
    var w = mip.width, h = mip.height;
    var rgba;
    switch (tex.format) {
      case 0: { // RGBA8888
        if (bytes.length < w * h * 4) throw new Error(tr('RGBA8888 数据长度不足: ', 'Insufficient RGBA8888 data: ') + bytes.length + ' < ' + (w * h * 4));
        rgba = bytes.subarray(0, w * h * 4);
        break;
      }
      case 4: rgba = decodeDXT(w, h, bytes, 'dxt5'); break;
      case 6: rgba = decodeDXT(w, h, bytes, 'dxt3'); break;
      case 7: rgba = decodeDXT(w, h, bytes, 'dxt1'); break;
      case 8: { // RG88
        if (bytes.length < w * h * 2) throw new Error(tr('RG88 数据长度不足', 'Insufficient RG88 data'));
        rgba = new Uint8Array(w * h * 4);
        for (var i8 = 0, o8 = 0; i8 < w * h; i8++, o8 += 4) {
          rgba[o8] = bytes[i8 * 2]; rgba[o8 + 1] = bytes[i8 * 2 + 1]; rgba[o8 + 2] = 0; rgba[o8 + 3] = 255;
        }
        break;
      }
      case 9: { // R8
        if (bytes.length < w * h) throw new Error(tr('R8 数据长度不足', 'Insufficient R8 data'));
        rgba = new Uint8Array(w * h * 4);
        for (var i1 = 0, o1 = 0; i1 < w * h; i1++, o1 += 4) {
          var v = bytes[i1]; rgba[o1] = v; rgba[o1 + 1] = v; rgba[o1 + 2] = v; rgba[o1 + 3] = 255;
        }
        break;
      }
      default:
        throw new Error(tr('不支持的 TEX 像素格式: ', 'Unsupported TEX pixel format: ') + tex.formatName);
    }

    // 纹理可能按 2 的幂存储，显示尺寸以 ImageWidth/ImageHeight 为准，左上角裁剪
    if (outW !== w || outH !== h) {
      if (outW > w || outH > h) throw new Error(tr('图像尺寸大于纹理尺寸，无法裁剪: ', 'Image exceeds texture size: ') + outW + 'x' + outH + ' > ' + w + 'x' + h);
      rgba = cropRGBA(rgba, w, h, outW, outH);
    }
    return {
      kind: 'rgba', rgba: rgba, width: outW, height: outH,
      sourceWidth: w, sourceHeight: h, sourceFormat: tex.formatName
    };
  }

  function cropRGBA(rgba, w, h, cw, ch) {
    var out = new Uint8Array(cw * ch * 4);
    var rowBytes = cw * 4;
    for (var y = 0; y < ch; y++) {
      var srcOff = y * w * 4;
      out.set(rgba.subarray(srcOff, srcOff + rowBytes), y * rowBytes);
    }
    return out;
  }

  // 探测常见图片文件头的尺寸（PNG / JPEG / GIF / BMP）
  function probeImage(bytes, fif) {
    bytes = toU8(bytes);
    try {
      if (bytes.length > 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) {
        var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        return { width: dv.getUint32(16, false), height: dv.getUint32(20, false), format: 'png' };
      }
      if (bytes.length > 10 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
        var w = bytes[6] | (bytes[7] << 8), h = bytes[8] | (bytes[9] << 8);
        return { width: w, height: h, format: 'gif' };
      }
      if (bytes.length > 26 && bytes[0] === 0x42 && bytes[1] === 0x4D) {
        var dvb = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        return { width: dvb.getInt32(18, true), height: Math.abs(dvb.getInt32(22, true)), format: 'bmp' };
      }
      if (bytes.length > 4 && bytes[0] === 0xFF && bytes[1] === 0xD8) {
        var p = 2;
        while (p + 9 < bytes.length) {
          if (bytes[p] !== 0xFF) { p++; continue; }
          var marker = bytes[p + 1];
          if (marker === 0xD8 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) { p += 2; continue; }
          var segLen = (bytes[p + 2] << 8) | bytes[p + 3];
          if (marker >= 0xC0 && marker <= 0xCF && marker !== 0xC4 && marker !== 0xC8 && marker !== 0xCC) {
            var hh = (bytes[p + 5] << 8) | bytes[p + 6];
            var ww = (bytes[p + 7] << 8) | bytes[p + 8];
            return { width: ww, height: hh, format: 'jpeg' };
          }
          p += 2 + segLen;
        }
      }
    } catch (e) { /* ignore */ }
    return { width: 0, height: 0, format: 'unknown' };
  }

  // 魔数嗅探：判断一段字节是不是标准图片文件
  function sniffImage(bytes) {
    bytes = toU8(bytes);
    if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) return 'png';
    if (bytes.length > 4 && bytes[0] === 0xFF && bytes[1] === 0xD8) return 'jpg';
    if (bytes.length > 10 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'gif';
    if (bytes.length > 2 && bytes[0] === 0x42 && bytes[1] === 0x4D) return 'bmp';
    if (bytes.length > 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) return 'mp4';
    return null;
  }

  // ---------------------------------------------------------------------------
  // PNG 编码（Paeth 滤波 + zlib deflate），逐像素原样写出，不经过 canvas 缩放/重采样
  // ---------------------------------------------------------------------------
  var CRC_TABLE = null;
  function crc32(bytes, seed) {
    if (!CRC_TABLE) {
      CRC_TABLE = new Uint32Array(256);
      for (var n = 0; n < 256; n++) {
        var c = n;
        for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        CRC_TABLE[n] = c >>> 0;
      }
    }
    var crc = (seed === undefined ? 0 : seed) ^ 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function zlibDeflate(data) {
    if (typeof CompressionStream !== 'function') {
      return Promise.reject(new Error(tr('当前浏览器不支持 CompressionStream，无法进行 PNG 编码', 'PNG encoding requires CompressionStream.')));
    }
    var cs = new CompressionStream('deflate');
    var stream = new Blob([data]).stream().pipeThrough(cs);
    return new Response(stream).arrayBuffer().then(function (ab) { return new Uint8Array(ab); });
  }

  function concatBytes(parts) {
    var total = 0, i;
    for (i = 0; i < parts.length; i++) total += parts[i].length;
    var out = new Uint8Array(total), off = 0;
    for (i = 0; i < parts.length; i++) { out.set(parts[i], off); off += parts[i].length; }
    return out;
  }

  function pngChunk(type, data) {
    var typeBytes = new Uint8Array(4);
    for (var i = 0; i < 4; i++) typeBytes[i] = type.charCodeAt(i);
    var out = new Uint8Array(12 + data.length);
    var dv = new DataView(out.buffer);
    dv.setUint32(0, data.length, false);
    out.set(typeBytes, 4);
    out.set(data, 8);
    var crc = crc32(concatBytes([typeBytes, data]));
    dv.setUint32(8 + data.length, crc, false);
    return out;
  }

  function encodePNG(rgba, width, height) {
    rgba = toU8(rgba);
    if (rgba.length < width * height * 4) return Promise.reject(new Error(tr('RGBA 数据长度不足', 'Insufficient RGBA data')));
    var stride = width * 4;
    var raw = new Uint8Array((stride + 1) * height);
    var y, x;
    for (y = 0; y < height; y++) {
      var rowStart = y * stride;
      var outStart = y * (stride + 1);
      raw[outStart] = 4; // Paeth
      var prevStart = rowStart - stride;
      if (y === 0) {
        for (x = 0; x < stride; x++) {
          var a0 = x >= 4 ? rgba[rowStart + x - 4] : 0;
          raw[outStart + 1 + x] = (rgba[rowStart + x] - a0) & 255;
        }
      } else {
        for (x = 0; x < stride; x++) {
          var a = x >= 4 ? rgba[rowStart + x - 4] : 0;
          var b = rgba[prevStart + x];
          var c = x >= 4 ? rgba[prevStart + x - 4] : 0;
          var p = a + b - c;
          var pa = p - a; if (pa < 0) pa = -pa;
          var pb = p - b; if (pb < 0) pb = -pb;
          var pc = p - c; if (pc < 0) pc = -pc;
          var pred = (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
          raw[outStart + 1 + x] = (rgba[rowStart + x] - pred) & 255;
        }
      }
    }
    return zlibDeflate(raw).then(function (compressed) {
      var ihdr = new Uint8Array(13);
      var dv = new DataView(ihdr.buffer);
      dv.setUint32(0, width, false);
      dv.setUint32(4, height, false);
      ihdr[8] = 8;  // bit depth
      ihdr[9] = 6;  // color type RGBA
      ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
      var sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
      return concatBytes([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', compressed), pngChunk('IEND', new Uint8Array(0))]);
    });
  }

  // ---------------------------------------------------------------------------
  // 简易 ZIP 打包（store 存储，不压缩；PNG/JPG 本身已压缩）
  // files: [{ name: string, bytes: Uint8Array }]
  // ---------------------------------------------------------------------------
  function buildZip(files) {
    var enc = new TextEncoder();
    var now = new Date();
    var dosTime = ((now.getHours() & 31) << 11) | ((now.getMinutes() & 63) << 5) | ((now.getSeconds() >> 1) & 31);
    var dosDate = (((now.getFullYear() - 1980) & 127) << 9) | (((now.getMonth() + 1) & 15) << 5) | (now.getDate() & 31);
    var locals = [], centrals = [], offset = 0;
    for (var i = 0; i < files.length; i++) {
      var nameBytes = enc.encode(files[i].name);
      var data = toU8(files[i].bytes);
      var crc = crc32(data);
      var lh = new Uint8Array(30 + nameBytes.length);
      var ldv = new DataView(lh.buffer);
      ldv.setUint32(0, 0x04034b50, true);
      ldv.setUint16(4, 20, true);          // version needed
      ldv.setUint16(6, 0x0800, true);      // UTF-8 flag
      ldv.setUint16(8, 0, true);           // store
      ldv.setUint16(10, dosTime, true);
      ldv.setUint16(12, dosDate, true);
      ldv.setUint32(14, crc, true);
      ldv.setUint32(18, data.length, true);
      ldv.setUint32(22, data.length, true);
      ldv.setUint16(26, nameBytes.length, true);
      ldv.setUint16(28, 0, true);
      lh.set(nameBytes, 30);
      locals.push(lh, data);

      var ch = new Uint8Array(46 + nameBytes.length);
      var cdv = new DataView(ch.buffer);
      cdv.setUint32(0, 0x02014b50, true);
      cdv.setUint16(4, 20, true);
      cdv.setUint16(6, 20, true);
      cdv.setUint16(8, 0x0800, true);
      cdv.setUint16(10, 0, true);
      cdv.setUint16(12, dosTime, true);
      cdv.setUint16(14, dosDate, true);
      cdv.setUint32(16, crc, true);
      cdv.setUint32(20, data.length, true);
      cdv.setUint32(24, data.length, true);
      cdv.setUint16(28, nameBytes.length, true);
      // 30..41: extra/comment/disk/attrs 全 0
      cdv.setUint32(42, offset, true);
      ch.set(nameBytes, 46);
      centrals.push(ch);
      offset += lh.length + data.length;
    }
    var centralSize = 0;
    for (var c = 0; c < centrals.length; c++) centralSize += centrals[c].length;
    var eocd = new Uint8Array(22);
    var edv = new DataView(eocd.buffer);
    edv.setUint32(0, 0x06054b50, true);
    edv.setUint16(8, files.length, true);
    edv.setUint16(10, files.length, true);
    edv.setUint32(12, centralSize, true);
    edv.setUint32(16, offset, true);
    return concatBytes(locals.concat(centrals, [eocd]));
  }

  return {
    toU8: toU8,
    parsePkgHeader: parsePkgHeader,
    parsePkg: parsePkg,
    parseTex: parseTex,
    decodeTexPrimary: decodeTexPrimary,
    decodeDXT: decodeDXT,
    lz4Decompress: lz4Decompress,
    probeImage: probeImage,
    sniffImage: sniffImage,
    fifInfo: fifInfo,
    encodePNG: encodePNG,
    crc32: crc32,
    buildZip: buildZip,
    concatBytes: concatBytes,
    utf8: utf8
  };
});
