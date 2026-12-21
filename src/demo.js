/*
 * WEDemo — 在浏览器内合成两张演示壁纸（scene.pkg 场景 + web 网页），
 * 用于在没有真实壁纸时体验完整「解析 → 候选排序 → 解码 → 导出」流程。
 * 同时也可作为打包器 / DXT5 编码器的参考实现。
 */
(function (root, factory) {
  if (typeof module === 'object' && typeof module.exports === 'object') {
    module.exports = factory(require('./core.js'));
  } else {
    root.WEDemo = factory(root.WECore);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (core) {
  'use strict';
  const tr = globalThis.WEText || ((zh) => zh);

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  function smooth(e0, e1, x) { var t = clamp01((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); }

  // ---------------------------------------------------------------------------
  // 演示图 1：极光山谷 1920×1080
  // ---------------------------------------------------------------------------
  function paintAurora(w, h) {
    var rgba = new Uint8Array(w * h * 4);
    var rnd = mulberry32(20261221);
    var scale = h / 1080;
    var stars = [];
    for (var i = 0; i < 320; i++) stars.push({ x: rnd() * w, y: rnd() * h * 0.62, r: (0.5 + rnd() * 1.7) * scale, a: 0.3 + rnd() * 0.7 });
    var farRidge = new Float32Array(w), nearRidge = new Float32Array(w);
    for (var x = 0; x < w; x++) {
      var u = x / w;
      farRidge[x] = h * 0.60 + Math.sin(u * 9.2 + 1.1) * h * 0.055 + Math.sin(u * 23.0 + 0.4) * h * 0.024 + Math.sin(u * 51.0) * h * 0.008;
      nearRidge[x] = h * 0.775 + Math.sin(u * 6.1 + 3.3) * h * 0.05 + Math.sin(u * 15.7 + 1.0) * h * 0.022 + Math.sin(u * 37.0 + 2.0) * h * 0.007;
    }
    var moonX = w * 0.795, moonY = h * 0.185, moonR = h * 0.042;
    var horizon = h * 0.845;

    for (var y = 0; y < h; y++) {
      var v = y / h;
      // 天空基础渐变
      var skyR, skyG, skyB;
      if (v < 0.62) {
        var t1 = v / 0.62;
        skyR = 7 + t1 * t1 * 26; skyG = 11 + t1 * t1 * 34; skyB = 38 + t1 * 74;
      } else {
        var t2 = (v - 0.62) / 0.38;
        skyR = 33 + t2 * 30; skyG = 45 + t2 * 46; skyB = 112 + t2 * 46;
      }
      for (var x = 0; x < w; x++) {
        var u = x / w;
        var r = skyR, g = skyG, b = skyB;
        // 星星
        // 极光：三条飘带（叠加混合）
        var aur = 0, aurR = 0, aurG = 0, aurB = 0;
        for (var k = 0; k < 3; k++) {
          var baseY = 0.20 + k * 0.085;
          var yc = baseY + Math.sin(u * (5.0 + k * 1.7) + k * 2.1) * 0.055 + Math.sin(u * (13.0 + k * 2.0) + k) * 0.02;
          var dy = (v - yc) / (0.075 + k * 0.02);
          var band = Math.exp(-dy * dy * 2.6);
          var rays = 0.55 + 0.45 * Math.sin(u * (38 + k * 13) + Math.sin(u * 9 + k) * 2.2 + k * 1.7);
          var fade = smooth(0.02, 0.16, v) * (1 - smooth(0.52, 0.66, v));
          var inten = band * (0.35 + 0.65 * rays) * fade;
          aur += inten;
          var mixv = clamp01(Math.sin(u * 4.0 + k * 1.3) * 0.5 + 0.5);
          aurR += inten * (40 + mixv * 95);
          aurG += inten * (235 - mixv * 30);
          aurB += inten * (175 + mixv * 80);
        }
        r += aurR * 0.62; g += aurG * 0.62; b += aurB * 0.62;

        // 月光与月晕
        var mdx = x - moonX, mdy = y - moonY;
        var md = Math.sqrt(mdx * mdx + mdy * mdy);
        var halo = Math.exp(-(md * md) / (2 * (moonR * 5.5) * (moonR * 5.5)));
        r += halo * 40; g += halo * 52; b += halo * 78;
        if (md < moonR) {
          var mf = 1 - md / moonR;
          var crater = 0.88 + 0.12 * Math.sin((x - moonX) * 0.21) * Math.sin((y - moonY) * 0.17);
          var mr = 236 * crater, mg = 240 * crater, mb = 250 * crater;
          var edge = smooth(moonR, moonR * 0.92, md);
          r = r * (1 - edge) + mr * edge; g = g * (1 - edge) + mg * edge; b = b * (1 - edge) + mb * edge;
        }

        // 星星（仅天空且非月亮附近）
        // （星星在主循环之后单独叠加，避免逐像素遍历星星列表）

        // 远山
        var fy = farRidge[x];
        if (y >= fy) {
          var fd = clamp01((y - fy) / (h * 0.2));
          var rim = Math.exp(-(y - fy) / (3.5 * scale));
          var fr = 13 + rim * 34, fg = 22 + rim * 58, fb = 52 + rim * 96;
          fr += fd * 4; fg += fd * 6; fb += fd * 10;
          r = fr; g = fg; b = fb;
        }
        // 近山
        var ny = nearRidge[x];
        if (y >= ny) {
          var nd = clamp01((y - ny) / (h * 0.14));
          var rim2 = Math.exp(-(y - ny) / (2.6 * scale));
          var nr = 6 + rim2 * 22, ng = 10 + rim2 * 40, nb = 24 + rim2 * 70;
          nr += nd * 2; ng += nd * 4; nb += nd * 8;
          r = nr; g = ng; b = nb;
        }

        // 湖面
        if (y >= horizon) {
          var lv = (y - horizon) / (h - horizon);
          var shimmer = 0.5 + 0.5 * Math.sin(y * 0.9 + Math.sin(x * 0.012) * 3.0);
          var lr = 8 + lv * 8 + shimmer * 3, lg = 16 + lv * 14 + shimmer * 6, lb = 42 + lv * 26 + shimmer * 10;
          // 极光倒影
          var refl = 0;
          for (var k2 = 0; k2 < 3; k2++) {
            var yc2 = horizon - (0.20 + k2 * 0.085) * h + Math.sin(u * (5.0 + k2 * 1.7) + k2 * 2.1) * 0.055 * h;
            var ry = horizon + (horizon - yc2) * 0.55 * (1 - lv * 0.2);
            var dyr = (y - ry) / (h * 0.06);
            refl += Math.exp(-dyr * dyr * 2.2) * (0.5 + 0.5 * Math.sin(x * 0.06 + y * 0.5 + k2));
          }
          var rf = (1 - lv * 0.65) * 0.55;
          lr += refl * 26 * rf; lg += refl * 120 * rf; lb += refl * 108 * rf;
          // 月光倒影光柱
          var beam = Math.exp(-((x - moonX) * (x - moonX)) / (2 * Math.pow(26 * scale, 2))) * (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(y * 1.3 + x * 0.05)));
          lr += beam * 90 * (1 - lv * 0.5); lg += beam * 100 * (1 - lv * 0.5); lb += beam * 120 * (1 - lv * 0.5);
          r = lr; g = lg; b = lb;
        }
        // 暗角
        var vx = u - 0.5, vy = v - 0.5;
        var vig = 1 - (vx * vx + vy * vy) * 0.62;
        var o = (y * w + x) * 4;
        rgba[o] = Math.max(0, Math.min(255, r * vig)) | 0;
        rgba[o + 1] = Math.max(0, Math.min(255, g * vig)) | 0;
        rgba[o + 2] = Math.max(0, Math.min(255, b * vig)) | 0;
        rgba[o + 3] = 255;
      }
    }
    // 叠加星星（只在远山之上的天空区域）
    for (var si = 0; si < stars.length; si++) {
      var st = stars[si];
      var reach = Math.ceil(st.r * 3);
      for (var oy = -reach; oy <= reach; oy++) {
        var py = Math.round(st.y + oy);
        if (py < 0 || py >= h) continue;
        if (py >= farRidge[Math.min(w - 1, Math.max(0, Math.round(st.x)))]) continue;
        var vv = py / h;
        var skyFade = 1 - smooth(0.50, 0.62, vv);
        if (skyFade <= 0.01) continue;
        for (var ox = -reach; ox <= reach; ox++) {
          var pxx = Math.round(st.x + ox);
          if (pxx < 0 || pxx >= w) continue;
          var sd2 = ox * ox + oy * oy;
          if (sd2 > st.r * st.r * 6.5) continue;
          var sa = st.a * Math.exp(-sd2 / (st.r * st.r * 2.1)) * skyFade * 0.85;
          var so2 = (py * w + pxx) * 4;
          rgba[so2] = Math.min(255, rgba[so2] + 220 * sa) | 0;
          rgba[so2 + 1] = Math.min(255, rgba[so2 + 1] + 228 * sa) | 0;
          rgba[so2 + 2] = Math.min(255, rgba[so2 + 2] + 255 * sa) | 0;
        }
      }
    }
    return rgba;
  }

  // 演示图 2：前景光斑 1280×720（带透明通道，用于展示 DXT5 解码）
  function paintGlow(w, h) {
    var rgba = new Uint8Array(w * h * 4);
    var orbs = [
      { x: 0.24, y: 0.30, r: 0.20, c: [120, 235, 255] },
      { x: 0.70, y: 0.26, r: 0.16, c: [190, 150, 255] },
      { x: 0.52, y: 0.62, r: 0.24, c: [255, 150, 210] },
      { x: 0.84, y: 0.72, r: 0.13, c: [120, 255, 210] }
    ];
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        var u = x / w, v = y / h, r = 0, g = 0, b = 0, a = 0;
        for (var i = 0; i < orbs.length; i++) {
          var o = orbs[i];
          var dx = (u - o.x) * (w / h), dy = v - o.y;
          var d = Math.sqrt(dx * dx + dy * dy) / o.r;
          if (d < 1.6) {
            var f = Math.exp(-d * d * 2.2);
            var ring = Math.exp(-Math.pow((d - 0.62) * 5.5, 2)) * 0.35;
            var amt = f + ring;
            r += o.c[0] * amt; g += o.c[1] * amt; b += o.c[2] * amt; a += amt;
          }
        }
        a = clamp01(a);
        var px = (y * w + x) * 4;
        if (a > 0.004) {
          rgba[px] = Math.min(255, r / Math.max(a, 0.001) * Math.min(1, a * 1.4)) | 0;
          rgba[px + 1] = Math.min(255, g / Math.max(a, 0.001) * Math.min(1, a * 1.4)) | 0;
          rgba[px + 2] = Math.min(255, b / Math.max(a, 0.001) * Math.min(1, a * 1.4)) | 0;
          rgba[px + 3] = (a * 235) | 0;
        }
      }
    }
    return rgba;
  }

  // 演示图 3：像素黄昏 1600×900（网页壁纸素材）
  function paintSunset(w, h) {
    var rgba = new Uint8Array(w * h * 4);
    var horizon = h * 0.64;
    var sunX = w * 0.5, sunY = h * 0.52, sunR = h * 0.23;
    for (var y = 0; y < h; y++) {
      var v = y / h;
      for (var x = 0; x < w; x++) {
        var u = x / w, r, g, b;
        if (y < horizon) {
          var t = v / (horizon / h);
          r = 22 + t * 150 + Math.pow(t, 3) * 70;
          g = 12 + t * 66 + Math.pow(t, 2) * 40;
          b = 58 + t * 46 - Math.pow(t, 2) * 40;
          // 太阳
          var dx = x - sunX, dy = y - sunY, d = Math.sqrt(dx * dx + dy * dy);
          if (d < sunR * 1.9) {
            var halo = Math.exp(-Math.pow(d / (sunR * 1.25), 2)) * 0.55;
            r += 255 * halo * 0.55; g += 150 * halo * 0.5; b += 90 * halo * 0.3;
          }
          if (d < sunR) {
            // 条纹切割的复古太阳
            var sy = (y - (sunY - sunR)) / (2 * sunR);
            var stripe = 1;
            if (sy > 0.56) {
              var cut = Math.sin((sy - 0.56) * 52.0);
              stripe = cut > (0.15 + (sy - 0.56) * 0.6) ? 1 : 0;
            }
            if (stripe) {
              var sf = 1 - Math.pow(d / sunR, 6) * 0.35;
              var rr = 255 * sf, gg = (208 - sy * 110) * sf, bb = (120 - sy * 80) * sf;
              r = rr; g = gg; b = bb;
            }
          }
          // 横向扫描线纹理
          var scan = (y & 3) === 0 ? 0.94 : 1;
          r *= scan; g *= scan; b *= scan;
        } else {
          // 网格地面
          var gy = (y - horizon) / (h - horizon);
          var base = 1 - gy * 0.55;
          r = 18 * base + 10; g = 6 * base + 4; b = 34 * base + 16;
          var persp = 1 / (0.06 + gy * 0.94);
          var gridX = Math.abs(((u * 22 * persp) % 1) - 0.5);
          var gridY = Math.abs(((persp * 0.9) % 1) - 0.5);
          var line = (gridX < 0.035 / Math.max(0.25, persp * 0.3) || gridY < 0.045) ? 1 : 0;
          if (line) {
            var glow = (1 - gy * 0.6);
            r += 255 * 0.75 * glow; g += 60 * 0.7 * glow; b += 190 * 0.8 * glow;
          }
          // 地平线辉光
          var hz = Math.exp(-gy * 16);
          r += 120 * hz; g += 60 * hz; b += 90 * hz;
        }
        // 远山剪影
        var ridge = horizon - (Math.sin(u * 7.0 + 1.0) * 0.045 + Math.sin(u * 17.0) * 0.02 + 0.045) * h;
        if (y > ridge && y < horizon + 1) {
          r = 14; g = 7; b = 30;
        }
        var vx = u - 0.5, vy = v - 0.5;
        var vig = 1 - (vx * vx + vy * vy) * 0.5;
        var o = (y * w + x) * 4;
        rgba[o] = Math.max(0, Math.min(255, r * vig)) | 0;
        rgba[o + 1] = Math.max(0, Math.min(255, g * vig)) | 0;
        rgba[o + 2] = Math.max(0, Math.min(255, b * vig)) | 0;
        rgba[o + 3] = 255;
      }
    }
    return rgba;
  }

  // ---------------------------------------------------------------------------
  // 最小 DXT5 编码器（端点取块内最值，测试/演示用）
  // ---------------------------------------------------------------------------
  function encodeDXT5(rgba, w, h) {
    var bw = Math.ceil(w / 4), bh = Math.ceil(h / 4);
    var out = new Uint8Array(bw * bh * 16);
    var to565 = function (r, g, b) { return ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3); };
    var from565 = function (v) { var r = (v >> 11) & 31, g = (v >> 5) & 63, b = v & 31; return [(r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2)]; };
    var p = 0;
    for (var by = 0; by < bh; by++) {
      for (var bx = 0; bx < bw; bx++) {
        var block = out.subarray(p, p + 16); p += 16;
        var px = [];
        for (var i = 0; i < 16; i++) {
          var sx = Math.min(w - 1, bx * 4 + (i & 3)), sy = Math.min(h - 1, by * 4 + (i >> 2));
          var o = (sy * w + sx) * 4;
          px.push([rgba[o], rgba[o + 1], rgba[o + 2], rgba[o + 3]]);
        }
        // alpha
        var aMax = 0, aMin = 255;
        for (var ai = 0; ai < 16; ai++) { aMax = Math.max(aMax, px[ai][3]); aMin = Math.min(aMin, px[ai][3]); }
        block[0] = aMax; block[1] = aMin;
        var ac = [aMax, aMin];
        if (aMax > aMin) { for (var k = 1; k <= 6; k++) ac.push(Math.round(((7 - k) * aMax + k * aMin) / 7)); }
        else { for (var k2 = 1; k2 <= 4; k2++) ac.push(aMax); ac.push(0, 255); }
        var bitsLo = 0, bitsHi = 0;
        for (var ai2 = 0; ai2 < 16; ai2++) {
          var a = px[ai2][3], best = 0, bd = 1e9;
          for (var ak = 0; ak < 8; ak++) { var d = Math.abs(ac[ak] - a); if (d < bd) { bd = d; best = ak; } }
          if (ai2 < 8) bitsLo |= best << (3 * ai2); else bitsHi |= best << (3 * (ai2 - 8));
        }
        block[2] = bitsLo & 255; block[3] = (bitsLo >> 8) & 255; block[4] = (bitsLo >> 16) & 255;
        block[5] = bitsHi & 255; block[6] = (bitsHi >> 8) & 255; block[7] = (bitsHi >> 16) & 255;
        // color
        var rMin = 255, gMin = 255, bMin = 255, rMax = 0, gMax = 0, bMax = 0;
        for (var ci = 0; ci < 16; ci++) {
          if (px[ci][3] < 8) continue;
          var pr = px[ci][0], pg = px[ci][1], pb = px[ci][2];
          rMin = Math.min(rMin, pr); gMin = Math.min(gMin, pg); bMin = Math.min(bMin, pb);
          rMax = Math.max(rMax, pr); gMax = Math.max(gMax, pg); bMax = Math.max(bMax, pb);
        }
        if (rMax < rMin) { rMin = rMax = gMin = gMax = bMin = bMax = 0; }
        var c0 = to565(rMax, gMax, bMax), c1 = to565(rMin, gMin, bMin);
        if (c0 < c1) { var t = c0; c0 = c1; c1 = t; }
        block[8] = c0 & 255; block[9] = c0 >> 8; block[10] = c1 & 255; block[11] = c1 >> 8;
        var p0 = from565(c0), p1 = from565(c1);
        var pal = [p0, p1, [0, 1, 2].map(function (j) { return Math.floor((2 * p0[j] + p1[j]) / 3); }), [0, 1, 2].map(function (j) { return Math.floor((p0[j] + 2 * p1[j]) / 3); })];
        for (var ry = 0; ry < 4; ry++) {
          var packed = 0;
          for (var rx = 0; rx < 4; rx++) {
            var c = px[ry * 4 + rx], bestC = 0, bdc = 1e9;
            for (var ck = 0; ck < 4; ck++) {
              var dc = Math.abs(pal[ck][0] - c[0]) + Math.abs(pal[ck][1] - c[1]) + Math.abs(pal[ck][2] - c[2]);
              if (dc < bdc) { bdc = dc; bestC = ck; }
            }
            packed |= bestC << (2 * rx);
          }
          block[12 + ry] = packed;
        }
      }
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // TEX / PKG 打包
  // ---------------------------------------------------------------------------
  var enc = new TextEncoder();
  function i32(v) { var b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, v, true); return b; }
  function cstr(s) { var b = enc.encode(s); var out = new Uint8Array(b.length + 1); out.set(b); return out; }
  function i32str(s) { var b = enc.encode(s); return core.concatBytes([i32(b.length), b]); }

  function buildTex(opts) {
    // opts: {format, flags, texW, texH, imgW, imgH, container:'TEXB0003', imageFormat, mip:{w,h,lz4,decomp,bytes}}
    var parts = [cstr('TEXV0005'), cstr('TEXI0001')];
    parts.push(i32(opts.format), i32(opts.flags || 0), i32(opts.texW), i32(opts.texH), i32(opts.imgW), i32(opts.imgH), i32(0));
    parts.push(cstr(opts.container || 'TEXB0003'), i32(1), i32(opts.imageFormat === undefined ? -1 : opts.imageFormat));
    var m = opts.mip;
    parts.push(i32(1), i32(m.w), i32(m.h), i32(m.lz4 ? 1 : 0), i32(m.lz4 ? (m.decomp || 0) : 0), i32(m.bytes.length), m.bytes);
    return core.concatBytes(parts);
  }

  function buildPkg(entries) {
    // entries: [{path, data}]
    var offset = 0, table = [], datas = [];
    for (var i = 0; i < entries.length; i++) {
      table.push(i32str(entries[i].path), i32(offset), i32(entries[i].data.length));
      datas.push(entries[i].data);
      offset += entries[i].data.length;
    }
    return core.concatBytes([i32str('PKGV0007'), i32(entries.length)].concat(table, datas));
  }

  function makeFile(bytes, name, type) {
    return new File([bytes], name, { type: type || 'application/octet-stream' });
  }
  function pushFile(list, base, name, bytes, type) {
    list.push({ file: makeFile(bytes, name, type), relPath: base + name });
  }

  // ---------------------------------------------------------------------------
  // 生成演示壁纸文件列表（异步，因为需要 PNG 编码）
  // ---------------------------------------------------------------------------
  function sampleTitle(type) {
    return type === 'scene' ? tr('演示 · 极光山谷', 'Demo · Aurora Valley') : tr('演示 · 像素黄昏', 'Demo · Pixel Dusk');
  }

  function buildDemoFiles() {
    var tasks = [];
    var files = [];

    // ---------- 演示 1：场景壁纸 ----------
    tasks.push((function () {
      var W = 1920, H = 1080;
      var art = paintAurora(W, H);
      return core.encodePNG(art, W, H).then(function (mainPng) {
        var base = 'Demo/900000001/';
        var pj = { title: sampleTitle('scene'), type: 'scene', file: 'scene.json', preview: 'preview.png', tags: ['Demo', 'Scene'], contentrating: 'Everyone', description: tr('内置合成的演示场景壁纸：一张 1920×1080 内嵌 PNG 主图 + 一张 1280×720 DXT5 前景光斑贴图。', 'A 1920×1080 PNG with a 1280×720 DXT5 light overlay.') };
        var scene = {
          camera: { center: '0 0 0', eye: '0 0 1', up: '0 1 0' },
          general: { ambientcolor: '0.3 0.3 0.3', clearcolor: '0 0 0', bloom: true },
          objects: [
            { id: 1, name: 'main_bg', image: 'models/main.json', origin: '960 540 0', size: '1920 1080', copybackground: true, visible: true, alpha: 1 },
            { id: 2, name: 'glow', image: 'models/glow.json', origin: '960 540 0', size: '1280 720', visible: true, alpha: 0.85 }
          ],
          version: 1
        };
        var mainTex = buildTex({ format: 0, flags: 2, texW: W, texH: H, imgW: W, imgH: H, imageFormat: 13, mip: { w: W, h: H, bytes: mainPng } });
        var GW = 1280, GH = 720;
        var glowRgba = paintGlow(GW, GH);
        var glowTex = buildTex({ format: 4, flags: 2, texW: GW, texH: GH, imgW: GW, imgH: GH, imageFormat: -1, mip: { w: GW, h: GH, bytes: encodeDXT5(glowRgba, GW, GH) } });
        // 预览图（480×270 缩小版）
        var pw = 480, ph = 270, prev = new Uint8Array(pw * ph * 4);
        for (var y = 0; y < ph; y++) for (var x = 0; x < pw; x++) {
          var sx = Math.floor(x * W / pw), sy = Math.floor(y * H / ph);
          var so = (sy * W + sx) * 4, po = (y * pw + x) * 4;
          prev[po] = art[so]; prev[po + 1] = art[so + 1]; prev[po + 2] = art[so + 2]; prev[po + 3] = 255;
        }
        return core.encodePNG(prev, pw, ph).then(function (prevPng) {
          var pkg = buildPkg([
            { path: 'scene.json', data: enc.encode(JSON.stringify(scene, null, '\t')) },
            { path: 'models/main.json', data: enc.encode(JSON.stringify({ material: 'materials/main.json', width: W, height: H })) },
            { path: 'models/glow.json', data: enc.encode(JSON.stringify({ material: 'materials/glow.json', width: GW, height: GH })) },
            { path: 'materials/main.json', data: enc.encode(JSON.stringify({ passes: [{ shader: 'genericimage2', textures: ['main'] }] })) },
            { path: 'materials/glow.json', data: enc.encode(JSON.stringify({ passes: [{ shader: 'genericimage2', blending: 'additive', textures: ['glow'] }] })) },
            { path: 'materials/main.tex', data: mainTex },
            { path: 'materials/glow.tex', data: glowTex },
            { path: 'preview.png', data: prevPng }
          ]);
          pushFile(files, base, 'project.json', enc.encode(JSON.stringify(pj, null, '\t')), 'application/json');
          pushFile(files, base, 'scene.pkg', pkg);
          pushFile(files, base, 'preview.png', prevPng, 'image/png');
        });
      });
    })());

    // ---------- 演示 2：网页壁纸 ----------
    tasks.push((function () {
      var W = 1600, H = 900;
      var art = paintSunset(W, H);
      return core.encodePNG(art, W, H).then(function (artPng) {
        var base = 'Demo/900000002/';
        var pj = { title: sampleTitle('web'), type: 'web', file: 'index.html', preview: 'preview.png', tags: ['Demo', 'Web'], contentrating: 'Everyone', description: tr('内置合成的演示网页壁纸：目录里有一张 1600×900 的 art.png 主视觉素材。', 'A web wallpaper with a 1600×900 image.') };
        var pw = 480, ph = 270, prev = new Uint8Array(pw * ph * 4);
        for (var y = 0; y < ph; y++) for (var x = 0; x < pw; x++) {
          var sx = Math.floor(x * W / pw), sy = Math.floor(y * H / ph);
          var so = (sy * W + sx) * 4, po = (y * pw + x) * 4;
          prev[po] = art[so]; prev[po + 1] = art[so + 1]; prev[po + 2] = art[so + 2]; prev[po + 3] = 255;
        }
        return core.encodePNG(prev, pw, ph).then(function (prevPng) {
          pushFile(files, base, 'project.json', enc.encode(JSON.stringify(pj, null, '\t')), 'application/json');
          pushFile(files, base, 'index.html', enc.encode('<!doctype html><html><body style="margin:0;background:#000"><canvas id="c"></canvas><script>/* demo web wallpaper */</script></body></html>'), 'text/html');
          pushFile(files, base, 'art.png', artPng, 'image/png');
          pushFile(files, base, 'preview.png', prevPng, 'image/png');
        });
      });
    })());

    return Promise.all(tasks).then(function () { return files; });
  }

  return {
    sampleTitle,
    buildDemoFiles: buildDemoFiles,
    buildPkg: buildPkg,
    buildTex: buildTex,
    encodeDXT5: encodeDXT5,
    paintAurora: paintAurora,
    paintGlow: paintGlow,
    paintSunset: paintSunset
  };
});
