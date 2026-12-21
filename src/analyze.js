/*
 * WEAnalyze — scene.pkg 场景分析与「主图」候选排序（浏览器 / Node 通用）
 * 依赖 WECore（浏览器全局 WECore；Node 通过 require('./core.js') 注入）
 */
(function (root, factory) {
  if (typeof module === 'object' && typeof module.exports === 'object') {
    module.exports = factory(require('./core.js'), require('./render.js'));
  } else {
    root.WEAnalyze = factory(root.WECore, root.WERender);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (core, render) {
  'use strict';
  const tr = globalThis.WEText || ((zh) => zh);

  var MAX_JSON_SIZE = 2 * 1024 * 1024;

  function normalizePath(p) {
    return String(p || '').replace(/\\/g, '/').replace(/^\.?\//, '');
  }

  // ---------------------------------------------------------------------------
  // 数据源抽象：{ size, read(start, end) -> Promise<Uint8Array> }
  // ---------------------------------------------------------------------------
  function createFileSource(file) {
    return {
      size: file.size,
      read: function (start, end) {
        var blob = file.slice(start, Math.min(end, file.size));
        if (blob.arrayBuffer) return blob.arrayBuffer().then(function (ab) { return new Uint8Array(ab); });
        return new Promise(function (resolve, reject) {
          var fr = new FileReader();
          fr.onload = function () { resolve(new Uint8Array(fr.result)); };
          fr.onerror = function () { reject(fr.error || new Error(tr('读取文件失败', 'Could not read file'))); };
          fr.readAsArrayBuffer(blob);
        });
      }
    };
  }

  function createBufferSource(u8) {
    u8 = core.toU8(u8);
    return {
      size: u8.length,
      read: function (start, end) {
        return Promise.resolve(u8.subarray(start, Math.min(end, u8.length)));
      }
    };
  }

  // 逐步扩大读取窗口，直到 pkg 条目表完整
  function loadPkgIndex(source) {
    var initial = Math.min(source.size, 256 * 1024);
    function attempt(len) {
      return source.read(0, len).then(function (buf) {
        try {
          var header = core.parsePkgHeader(buf);
          return { source: source, header: header, entries: header.entries, magic: header.magic };
        } catch (err) {
          if (err && err.code === 'TRUNCATED' && len < source.size && len < 32 * 1024 * 1024) {
            return attempt(Math.min(source.size, len * 4));
          }
          throw err;
        }
      });
    }
    return attempt(initial);
  }

  function readEntry(index, entry) {
    return index.source.read(entry.absOffset, entry.absOffset + entry.length);
  }

  function parseJsonBytes(bytes) {
    var text = core.utf8(bytes);
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    return JSON.parse(text);
  }

  function mapLimit(items, limit, fn) {
    var results = new Array(items.length);
    var next = 0;
    function worker() {
      if (next >= items.length) return Promise.resolve();
      var i = next++;
      return Promise.resolve().then(function () { return fn(items[i], i); }).then(function (r) {
        results[i] = r;
        return worker();
      });
    }
    var workers = [];
    for (var w = 0; w < Math.min(limit, items.length); w++) workers.push(worker());
    return Promise.all(workers).then(function () { return results; });
  }

  // ---------------------------------------------------------------------------
  // 主图候选评分规则
  //   分档（tier）优先于面积：
  //     tier 3 = 背景/基准图/原图类命名，或作为主图层使用的视频贴图（最像「完整静态画面」）
  //     tier 2 = 普通视觉贴图（未命中关键词）
  //     tier 1 = 疑似拆件（人物部件/头发/眼睛/字体/框框…）或多对象复用的图集
  //     tier 0 = 叠加层（提示框/赞助/Logo）或遮罩/特效贴图
  //   同档内再按 像素面积 × 语义系数 排序
  // ---------------------------------------------------------------------------
  var RE_BG_NAME = /(^|[^a-z])(bg|background|backdrop|sky|skybox)([^a-z]|$)|背景|底图|远景/i;
  var RE_BASEART = /基准图|原图|原画|主图|成品|完整图|合成图|全图|插画|illustration|artwork|key\s*visual|main\s*(art|image|picture)/i;
  var RE_PART = /人物|角色|线稿|头发|发丝|束发|刘海|眼睛|眼珠|眼框|眼眶|瞳孔|眉毛|睫毛|嘴巴|鼻子|耳朵|手指|手臂|衣服|裙子|上衣|外套|袜子|配饰|蝴蝶结|表情|差分|部件|拆件|框框|字体|logo|图标|icon|按钮|提示|赞助|二维码|sponsor|tip|atlas|sprite|sheet|parts?|rig\b/i;
  var RE_OVERLAY = /(赞助|sponsor|提示|广告|advert|二维码|qr|logo|icon|按钮|button|文字|标题|title|说明|help|边框|frame|border|loading|进度|下载|download)/i;
  var RE_NONVISUAL_PATH = /^(materials\/)?(masks|effects|particles|presets)\/|(^|\/)(particle|masks?|effects?)\//i;

  function aspectOk(w, h) {
    if (!w || !h) return false;
    var r = w / h;
    return r >= 1.1 && r <= 2.4;
  }

  function scoreCandidates(candidates, links) {
    // 先求「主图层」面积基准
    var maxLayerArea = 0;
    for (var i = 0; i < candidates.length; i++) {
      var c = candidates[i];
      var l = links[c.path];
      if (l && l.bestArea > maxLayerArea) maxLayerArea = l.bestArea;
    }
    for (var j = 0; j < candidates.length; j++) {
      var cand = candidates[j];
      var link = links[cand.path];
      var area = cand.width * cand.height;
      var mult = 1;
      var reasons = [];
      cand.tags = [];

      var names = (cand.name + ' ' + (link && link.bestObjName ? link.bestObjName : '')).toLowerCase();
      var isBgName = RE_BG_NAME.test(names);
      var isBaseArt = RE_BASEART.test(names);
      var isPart = RE_PART.test(names);
      var isAtlas = (link && link.layers >= 3) || /atlas|sprite|sheet/i.test(names);
      var isOverlay = RE_OVERLAY.test(names) || RE_NONVISUAL_PATH.test(cand.path);
      var isMainVideoLayer = cand.isVideo && link && link.bestArea >= 1000000;

      if (cand.isVideo) { cand.tags.push('video'); }
      if (cand.imageFormat !== -1) { cand.tags.push('embedded'); }

      // ---- 分档 ----
      var tier;
      if (isOverlay || !cand.visual) {
        tier = 0;
        reasons.push(RE_NONVISUAL_PATH.test(cand.path) ? tr('遮罩/特效/粒子目录', 'Mask/effect/particle folder') : tr('疑似叠加层(提示/赞助/Logo/文字)', 'Possible overlay'));
      } else if (isBgName || isBaseArt || isMainVideoLayer) {
        tier = 3;
        if (isBaseArt) reasons.push(tr('原图/基准图类命名', 'Base artwork name'));
        if (isBgName) reasons.push(tr('背景/底图类命名', 'Background name'));
        if (isMainVideoLayer) reasons.push(tr('主图层视频贴图', 'Main video texture'));
      } else if (isPart || isAtlas) {
        tier = 1;
        if (isPart) reasons.push(tr('疑似分层拆件命名', 'Possible part'));
        if (isAtlas) reasons.push(tr('多对象复用图集', 'Shared atlas'));
      } else {
        tier = 2;
      }

      // ---- 档内系数 ----
      if (link && link.bestArea > 0) {
        cand.tags.push('layer');
        mult *= 1.6;
        if (link.copybackground) { mult *= 1.12; }
        if (maxLayerArea > 0 && link.bestArea >= maxLayerArea * 0.5) { mult *= 1.35; reasons.push(tr('主图层', 'Main layer')); }
      }
      if (isBaseArt) { mult *= 1.35; }
      if (isBgName) { mult *= 1.15; }
      if (isPart) { mult *= 0.6; }
      if (isAtlas) { mult *= 0.7; }
      if (cand.isVideo) { mult *= 0.96; }
      if (cand.isGif) { mult *= 0.5; }
      if (aspectOk(cand.width, cand.height)) { mult *= 1.15; }
      else if (cand.width / cand.height > 4.5 || cand.width / cand.height < 0.3) { mult *= 0.15; reasons.push(tr('长条/图集比例', 'Strip or atlas')); }
      if (cand.width < 480 || cand.height < 270) { mult *= 0.1; reasons.push(tr('尺寸过小', 'Too small')); }

      cand.tier = tier;
      cand.score = Math.round(area * mult);
      cand.mult = mult;
      cand.reasons = reasons;
      cand.layerArea = link ? link.bestArea : 0;
      cand.layerName = link ? link.bestObjName : null;
      cand.layerW = link ? link.layerW : 0;
      cand.layerH = link ? link.layerH : 0;
      cand.layerCount = link ? link.layers : 0;
    }
    candidates.sort(function (a, b) {
      if (b.tier !== a.tier) return b.tier - a.tier;
      if (b.score !== a.score) return b.score - a.score;
      return (b.width * b.height) - (a.width * a.height);
    });
    for (var k = 0; k < candidates.length; k++) candidates[k].rank = k;
    return candidates;
  }

  // ---------------------------------------------------------------------------
  // 分析 scene.pkg：读取条目表、scene.json / models / materials，解析全部 .tex 元数据并评分
  // ---------------------------------------------------------------------------
  function analyzeScenePkg(source) {
    return loadPkgIndex(source).then(function (index) {
      var entries = index.entries;
      var byLower = {};
      for (var i = 0; i < entries.length; i++) byLower[entries[i].path.toLowerCase()] = entries[i];

      var texEntries = entries.filter(function (e) { return /\.tex$/i.test(e.path); });
      var jsonEntries = entries.filter(function (e) {
        return /\.json$/i.test(e.path) && e.length <= MAX_JSON_SIZE && !/^shaders\//i.test(e.path) && !/^particles\//i.test(e.path);
      });

      return mapLimit(jsonEntries, 8, function (e) {
        return readEntry(index, e).then(function (bytes) {
          try { return [e.path, parseJsonBytes(bytes)]; } catch (err) { return [e.path, null]; }
        }, function () { return [e.path, null]; });
      }).then(function (jsonPairs) {
        var jsonMap = {};
        jsonPairs.forEach(function (p) { if (p[1]) jsonMap[p[0]] = p[1]; });

        // ---- 骨骼网格（puppet）MDL 数据：供场景合成解析网格 ----
        var mdlPaths = {};
        Object.keys(jsonMap).forEach(function (mp) {
          if (mp.toLowerCase().indexOf('models/') !== 0) return;
          var model = jsonMap[mp];
          if (!model || !model.puppet || typeof model.puppet !== 'string') return;
          var p = normalizePath(model.puppet);
          if (byLower[p.toLowerCase()]) mdlPaths[p.toLowerCase()] = p;
        });
        var mdlList = Object.keys(mdlPaths).map(function (k) { return mdlPaths[k]; });
        return mapLimit(mdlList, 4, function (p) {
          return readEntry(index, byLower[p.toLowerCase()]).then(function (bytes) { return [p.toLowerCase(), bytes]; }, function () { return [p.toLowerCase(), null]; });
        }).then(function (mdlPairs) {
          var mdlBytes = {};
          mdlPairs.forEach(function (pair) { if (pair[1]) mdlBytes[pair[0]] = pair[1]; });

          // ---- 场景合成计划（按 scene.json 渲染完整静态画面）----
          var composite = null;
          try { composite = render ? render.buildScenePlan(jsonMap, byLower, { mdlBytes: mdlBytes }) : null; } catch (e) { composite = null; }

        // ---- 材质 → 贴图列表 ----
        var materialTex = {};   // 材质路径(小写) → [tex 实际路径]
        Object.keys(jsonMap).forEach(function (mp) {
          var lower = mp.toLowerCase();
          if (lower.indexOf('materials/') !== 0) return;
          if (/^materials\/(presets|workshop)\//i.test(mp)) return;
          var mat = jsonMap[mp];
          if (!mat || !mat.passes || !mat.passes.length) return;
          var list = [];
          mat.passes.forEach(function (pass) {
            (pass.textures || []).forEach(function (tn) {
              if (!tn || typeof tn !== 'string') return;
              var name = tn.replace(/\\/g, '/').replace(/\.tex$/i, '');
              var found = byLower[('materials/' + name + '.tex').toLowerCase()] || byLower[(name + '.tex').toLowerCase()];
              if (found && list.indexOf(found.path) === -1) list.push(found.path);
            });
          });
          materialTex[lower] = list;
        });

        // ---- 模型 → 材质 ----
        var modelMap = {};
        Object.keys(jsonMap).forEach(function (mp) {
          var lower = mp.toLowerCase();
          if (lower.indexOf('models/') !== 0) return;
          var model = jsonMap[mp];
          if (!model || !model.material) return;
          var matPath = normalizePath(model.material);
          if (!/\.json$/i.test(matPath)) matPath += '.json';
          modelMap[lower] = {
            material: matPath.toLowerCase(),
            width: Number(model.width) || 0,
            height: Number(model.height) || 0
          };
        });

        // ---- scene.json 对象 → 图层 ----
        var links = {};
        var sceneJson = jsonMap['scene.json'] || jsonMap['Scene.json'] || null;
        var objects = sceneJson && Array.isArray(sceneJson.objects) ? sceneJson.objects : [];
        var sceneObjects = 0, linkedObjects = 0;
        objects.forEach(function (obj) {
          if (!obj || !obj.image || typeof obj.image !== 'string') return;
          var imgPath = normalizePath(obj.image).toLowerCase();
          if (imgPath.indexOf('models/') !== 0) return;
          sceneObjects++;
          if (obj.visible === false) return;
          var model = modelMap[imgPath];
          if (!model) return;
          var texList = materialTex[model.material];
          if (!texList || !texList.length) return;
          var size = String(obj.size || '').trim().split(/\s+/).map(Number);
          var lw = size[0] > 0 ? size[0] : model.width;
          var lh = size[1] > 0 ? size[1] : model.height;
          var area = lw > 0 && lh > 0 ? lw * lh : 0;
          linkedObjects++;
          texList.forEach(function (tp) {
            var cur = links[tp];
            var rec = {
              bestArea: area, bestObjName: obj.name || imgPath.replace(/^models\//, ''), layerW: lw, layerH: lh,
              copybackground: !!obj.copybackground, layers: 1
            };
            if (!cur) { links[tp] = rec; }
            else {
              cur.layers++;
              if (area > cur.bestArea) {
                cur.bestArea = area; cur.bestObjName = rec.bestObjName; cur.layerW = lw; cur.layerH = lh;
                cur.copybackground = rec.copybackground;
              }
            }
          });
        });

        // ---- 读取每个 .tex 的头部元数据 ----
        return mapLimit(texEntries, 8, function (e) {
          return readTexMeta(index, e).then(function (tex) {
            return buildCandidate(e, tex);
          }, function (err) {
            return { error: err && err.message ? err.message : String(err), path: e.path, name: e.path.split('/').pop() };
          });
        }).then(function (list) {
          var failed = [];
          var candidates = [];
          list.forEach(function (c) {
            if (c.error) { failed.push(c); return; }
            candidates.push(c);
          });
          scoreCandidates(candidates, links);
          return {
            magic: index.magic,
            entries: entries,
            candidates: candidates,
            failed: failed,
            links: links,
            composite: composite,
            sceneInfo: {
              objectCount: objects.length,
              sceneObjects: sceneObjects,
              linkedObjects: linkedObjects,
              hasSceneJson: !!sceneJson
            }
          };
        });
        });
      });
    });
  }

  // 先读 8KB 头部，不够再扩大（TEXB0004 条件 JSON 可能较长）
  function readTexMeta(index, entry, tryLen) {
    var len = Math.min(entry.length, tryLen || 8192);
    return readEntry(index, { absOffset: entry.absOffset, length: len }).then(function (head) {
      try {
        return core.parseTex(head, { partial: true });
      } catch (err) {
        if (err && err.code === 'TRUNCATED' && len < entry.length && len < 1024 * 1024) {
          return readTexMeta(index, entry, len * 4);
        }
        throw err;
      }
    });
  }

  function buildCandidate(entry, tex) {
    var mip = tex.firstMip || { width: tex.imageWidth, height: tex.imageHeight, isLz4: false, byteLength: 0 };
    var width = tex.imageWidth > 0 ? tex.imageWidth : mip.width;
    var height = tex.imageHeight > 0 ? tex.imageHeight : mip.height;
    var isVideo = !!tex.isVideo;
    var visualFormat = tex.imageFormat !== -1 || tex.format === 0 || tex.format === 4 || tex.format === 6 || tex.format === 7;
    var cand = {
      id: entry.path,
      path: entry.path,
      name: entry.path.split('/').pop(),
      kind: isVideo ? 'video' : 'image',
      width: width,
      height: height,
      mipWidth: mip.width,
      mipHeight: mip.height,
      texFormat: tex.format,
      formatName: tex.formatName,
      imageFormat: tex.imageFormat,
      imageFormatName: tex.imageFormatName,
      containerMagic: tex.containerMagic,
      containerVersion: tex.containerVersion,
      isLz4: !!mip.isLz4,
      mipByteLength: mip.byteLength || 0,
      entryLength: entry.length,
      flags: tex.flags,
      isGif: !!tex.isGif,
      isVideo: isVideo,
      mipCount: tex.mipmapCount,
      imageCount: tex.imageCount,
      visual: visualFormat
    };
    cand.visual = visualFormat;
    cand.embedded = tex.imageFormat !== -1 && !isVideo;
    Object.defineProperty(cand, 'sourceDesc', { enumerable: true, configurable: true, get() { return describeCandidate(this); } });
    return cand;
  }

  // 导出/解码方式的中文说明
  function describeCandidate(c) {
    if (c.isVideo) return tr('视频贴图抽帧', 'Video texture frame');
    if (c.imageFormat !== -1) return core.fifInfo(c.imageFormat).name + tr(' 内嵌直取', ' embedded image');
    var prefix = c.isLz4 ? 'LZ4 + ' : '';
    if (c.texFormat === 0) return prefix + tr('RGBA 原始像素', 'Raw RGBA');
    if (c.texFormat === 4) return prefix + tr('DXT5 解码', 'Decoded DXT5');
    if (c.texFormat === 6) return prefix + tr('DXT3 解码', 'Decoded DXT3');
    if (c.texFormat === 7) return prefix + tr('DXT1 解码', 'Decoded DXT1');
    if (c.texFormat === 8) return prefix + tr('RG88 灰度', 'RG88 grayscale');
    if (c.texFormat === 9) return prefix + tr('R8 灰度', 'R8 grayscale');
    return c.formatName || tr('贴图', 'Texture');
  }

  // 判断贴图是否适合作为「主图」候选（用于 UI 过滤）
  function isMainCandidate(c) {
    if (!c.visual) return false;
    if (c.width < 640 || c.height < 360) return false;
    var r = c.width / c.height;
    if (r < 0.25 || r > 5) return false;
    if (RE_NONVISUAL_PATH.test(c.path)) return false;
    return true;
  }

  return {
    createFileSource: createFileSource,
    createBufferSource: createBufferSource,
    loadPkgIndex: loadPkgIndex,
    readEntry: readEntry,
    analyzeScenePkg: analyzeScenePkg,
    scoreCandidates: scoreCandidates,
    buildCandidate: buildCandidate,
    describeCandidate: describeCandidate,
    isMainCandidate: isMainCandidate,
    mapLimit: mapLimit,
    normalizePath: normalizePath
  };
});
