/*
 * WE 静态图提取器 · 应用逻辑（浏览器端，无外部依赖）
 * 依赖：WECore / WEAnalyze / WEDemo
 */
(function () {
  'use strict';
  const tr = globalThis.WEText || ((zh) => zh);

  var core = window.WECore, an = window.WEAnalyze, demo = window.WEDemo, render = window.WERender;

  // =========================================================================
  // 图标
  // =========================================================================
  function svg(inner, extra) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"' + (extra || '') + '>' + inner + '</svg>';
  }
  var ICON = {
    check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
    star: svg('<path d="M12 3l2.6 5.6 6.1.8-4.5 4.2 1.2 6-5.4-3-5.4 3 1.2-6L3.3 9.4l6.1-.8z"/>', ' style="width:11px;height:11px"'),
    download: svg('<path d="M12 3v12"/><path d="M8 11l4 4 4-4"/><path d="M4 19h16"/>'),
    zip: svg('<rect x="4" y="3" width="16" height="18" rx="3"/><path d="M10 3v3M14 6v3M10 9v3M14 12v3M10 15v3"/>'),
    alert: svg('<path d="M12 3l9.5 17h-19z"/><path d="M12 10v5"/><circle cx="12" cy="17.6" r=".6" fill="currentColor"/>'),
    info: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><circle cx="12" cy="7.8" r=".6" fill="currentColor"/>'),
    folder: svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
    film: svg('<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10 9.5l5 2.5-5 2.5z"/>'),
    globe: svg('<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18z"/>'),
    layers: svg('<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 12l9 5 9-5"/><path d="M3 17l9 5 9-5"/>'),
    scene: svg('<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 12l9 5 9-5"/><path d="M3 17l9 5 9-5"/>'),
    web: svg('<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18z"/>'),
    other: svg('<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8.4" cy="9.2" r="1.5"/><path d="M3 16.5l5-4.4a1.5 1.5 0 0 1 2 0L14 16"/><path d="M13.4 15l2.3-2a1.5 1.5 0 0 1 2 0L21 16"/>'),
    preset: svg('<path d="M4 7h16"/><path d="M4 12h16"/><path d="M4 17h10"/>'),
    cpu: svg('<rect x="7" y="7" width="10" height="10" rx="2"/><path d="M9 3v2M15 3v2M9 19v2M15 19v2M3 9h2M3 15h2M19 9h2M19 15h2"/>'),
    hdd: svg('<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 13h18"/><circle cx="17" cy="16" r=".8" fill="currentColor"/>'),
    clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/>'),
    close: svg('<path d="M6 6l12 12M18 6L6 18"/>')
  };
  var TYPE_META = {
    scene: { get label() { return tr('场景', 'Scene'); } },
    video: { get label() { return tr('视频', 'Video'); } },
    web: { get label() { return tr('网页', 'Web'); } },
    other: { get label() { return tr('图片', 'Image'); } },
    preset: { get label() { return tr('预设', 'Preset'); } }
  };

  // =========================================================================
  // 工具函数
  // =========================================================================
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtBytes(n) {
    if (!isFinite(n) || n <= 0) return '0 B';
    if (n >= 1073741824) return (n / 1073741824).toFixed(2) + ' GB';
    if (n >= 1048576) return (n / 1048576).toFixed(n >= 10485760 ? 0 : 1) + ' MB';
    if (n >= 1024) return Math.round(n / 1024) + ' KB';
    return n + ' B';
  }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function safeFileName(s, max) {
    max = max || 70;
    var out = String(s == null ? '' : s).replace(/[\\/:*?"<>|\r\n\t]/g, ' ').replace(/\s+/g, ' ').trim();
    if (out.length > max) out = out.slice(0, max).trim();
    return out || tr('未命名', 'Untitled');
  }
  function extOf(name) { var m = /\.([a-z0-9]+)$/i.exec(String(name || '')); return m ? m[1].toLowerCase() : ''; }
  function stripExt(name) { return String(name || '').replace(/\.[a-z0-9]+$/i, ''); }
  function baseOf(p) { var i = String(p).lastIndexOf('/'); return i < 0 ? String(p) : String(p).slice(i + 1); }
  function dirOf(p) { var i = String(p).lastIndexOf('/'); return i < 0 ? '' : String(p).slice(0, i); }
  function normalizeRel(p) { return String(p || '').replace(/\\/g, '/').replace(/^\.?\//, '').replace(/\/+/g, '/'); }
  function timestamp() {
    var d = new Date(), p = function (n) { return String(n).padStart(2, '0'); };
    return '' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
  }
  function isImageName(n) { return /\.(png|jpe?g|webp|bmp|gif|avif)$/i.test(n); }
  function isVideoName(n) { return /\.(mp4|webm|m4v|mov)$/i.test(n); }

  // =========================================================================
  // 状态
  // =========================================================================
  var state = {
    wallpapers: [],
    selectedId: null,
    filter: 'all',
    showAll: false,
    batchFormat: 'png',
    batchRunning: false,
    batchCancelled: false
  };
  var wpSeq = 0, singleSeq = 0;
  var queueRunning = false;
  var stageToken = 0;
  var currentStageView = null;
  var frameDebounce = null;
  var viewCache = new Map();
  var VIEW_CACHE_MAX = 6;

  // =========================================================================
  // 轻提示
  // =========================================================================
  function toast(type, msg, ms) {
    var host = $('#toasts');
    var el = document.createElement('div');
    el.className = 'toast ' + type;
    var ic = type === 'success' ? ICON.check : type === 'error' ? ICON.alert : ICON.info;
    el.innerHTML = ic + '<div>' + esc(msg) + '</div>';
    host.appendChild(el);
    // 最多同时显示 3 条，超出时立即移除最旧的
    while (host.children.length > 3) host.removeChild(host.firstElementChild);
    el._timer = setTimeout(function () { dismissToast(el); }, ms || 4200);
    return el;
  }
  function dismissToast(el) {
    if (!el || !el.parentNode) return;
    clearTimeout(el._timer);
    el.classList.add('out');
    setTimeout(function () { if (el.parentNode) el.remove(); }, 260);
  }

  // =========================================================================
  // 导入：收集文件 → 分组为壁纸
  // =========================================================================
  function hasFiles(e) {
    return !!(e.dataTransfer && e.dataTransfer.types && Array.prototype.indexOf.call(e.dataTransfer.types, 'Files') !== -1);
  }

  function walkEntry(entry, prefix, out) {
    if (entry.isFile) {
      return new Promise(function (res) { entry.file(function (f) { out.push({ file: f, relPath: prefix + entry.name }); res(); }, function () { res(); }); });
    }
    if (entry.isDirectory) {
      var reader = entry.createReader();
      function readBatch() {
        return new Promise(function (res) { reader.readEntries(function (batch) { res(batch); }, function () { res([]); }); }).then(function (batch) {
          if (!batch.length) return Promise.resolve();
          var chain = Promise.resolve();
          batch.forEach(function (en) { chain = chain.then(function () { return walkEntry(en, prefix + entry.name + '/', out); }); });
          return chain.then(readBatch);
        });
      }
      return readBatch();
    }
    return Promise.resolve();
  }

  function collectDrop(dt) {
    var out = [];
    var entries = [];
    if (dt.items && dt.items.length) {
      Array.prototype.forEach.call(dt.items, function (it) {
        if (it.kind !== 'file') return;
        var en = it.webkitGetAsEntry ? it.webkitGetAsEntry() : null;
        if (en) entries.push(en);
        else { var f = it.getAsFile(); if (f) out.push({ file: f, relPath: f.name }); }
      });
    }
    var chain = Promise.resolve();
    entries.forEach(function (en) { chain = chain.then(function () { return walkEntry(en, '', out); }); });
    return chain.then(function () {
      if (!out.length && dt.files) Array.prototype.forEach.call(dt.files, function (f) { out.push({ file: f, relPath: f.name }); });
      return out;
    });
  }

  // =========================================================================
  // 壁纸建模
  // =========================================================================
  function makePreviewCand(wp) {
    return {
      id: '__preview__', isPreview: true, kind: 'preview', name: wp.previewFile.name, path: wp.previewFile.relPath,
      width: wp.previewDims ? wp.previewDims.width : 0, height: wp.previewDims ? wp.previewDims.height : 0,
      visual: true, tier: -1, score: -1, rank: 9999, reasons: [],
      get sourceDesc() { return tr('官方缩略图', 'Workshop thumbnail'); }
    };
  }

  function buildWallpaper(dirDisplay, files, isSingle) {
    var rootKey = isSingle ? ('single:' + (++singleSeq)) : (dirDisplay.toLowerCase() || '/');
    var first = files[0];
    var folderName = isSingle ? baseOf(first.relPath) : (baseOf(dirDisplay) || (first ? baseOf(first.relPath) : tr('未命名', 'Untitled')));
    var wp = {
      id: 'wp' + (++wpSeq), rootKey: rootKey, rootDir: dirDisplay, folderName: folderName,
      filePrefix: isSingle ? stripExt(folderName) : folderName,
      files: files, project: null, title: '', type: 'other', mode: '', tags: [], contentrating: '', description: '',
      previewFile: null, previewUrl: null, previewDims: null, previewCand: null,
      pkgFile: null, videoFile: null, videoUrl: null, videoMeta: null, frameTime: null,
      sceneSource: null, entries: null, entryByPath: null, sceneInfo: null, failed: [],
      candidates: [], allTextures: [], selectedCandId: null, status: 'pending', error: null, excluded: false,
      thumbs: {}, videoRuntime: null, note: '', _analysisPromise: null, _queueDone: false
    };
    var pjFile = files.find(function (f) { return f.lowerName === 'project.json'; });
    var pjPromise = pjFile ? pjFile.file.text().then(function (t) {
      if (t.charCodeAt(0) === 0xFEFF) t = t.slice(1);
      try { wp.project = JSON.parse(t); } catch (e) { wp.project = null; }
    }, function () {}) : Promise.resolve();

    return pjPromise.then(function () {
      var pj = wp.project || {};
      wp.title = String(pj.title || '').trim() || stripExt(folderName) || tr('未命名壁纸', 'Untitled wallpaper');
      wp.tags = Array.isArray(pj.tags) ? pj.tags.map(String).slice(0, 8) : [];
      wp.contentrating = pj.contentrating ? String(pj.contentrating) : '';
      wp.description = pj.description ? String(pj.description) : '';

      var dirLower = dirDisplay.toLowerCase();
      function atRoot(f) { return f.dir.toLowerCase() === dirLower; }
      function findRel(rel) {
        if (!rel) return null;
        var want = normalizeRel((dirDisplay ? dirDisplay + '/' : '') + rel).toLowerCase();
        return files.find(function (f) { return f.lowerRel === want; }) || null;
      }
      wp.previewFile = findRel(pj.preview) || files.find(function (f) { return atRoot(f) && /^preview\.(jpe?g|png|gif|webp|bmp)$/i.test(f.name); }) || null;
      if (wp.previewFile) {
        wp.previewUrl = URL.createObjectURL(wp.previewFile.file);
        loadImageDims(wp.previewUrl).then(function (d) {
          if (!d) return;
          wp.previewDims = d;
          if (wp.previewCand) { wp.previewCand.width = d.width; wp.previewCand.height = d.height; }
        });
      }

      var pjFileVf = findRel(pj.file);
      var rootVideos = files.filter(function (f) { return atRoot(f) && isVideoName(f.name); }).sort(function (a, b) { return b.size - a.size; });
      if (pjFileVf && isVideoName(pjFileVf.name)) wp.videoFile = pjFileVf;
      else if (rootVideos.length) wp.videoFile = rootVideos[0];
      wp.pkgFile = files.find(function (f) { return atRoot(f) && f.lowerName === 'scene.pkg'; }) || files.find(function (f) { return f.lowerName === 'scene.pkg'; }) || null;
      var rootTex = files.filter(function (f) { return /\.tex$/i.test(f.name); });
      var hasIndexHtml = !!files.find(function (f) { return atRoot(f) && f.lowerName === 'index.html'; });
      var hasSceneJson = !!files.find(function (f) { return atRoot(f) && f.lowerName === 'scene.json'; });

      if (pj.preset || pj.dependency || pj.type === 'preset') {
        wp.type = 'preset'; wp.note = () => tr('这是配色 / 参数预设或依赖项，没有独立画面文件', 'This preset or dependency has no standalone image.');
      } else if (isSingle && /\.tex$/i.test(first.name)) {
        wp.type = 'scene'; wp.mode = 'tex';
      } else if (isSingle && isVideoName(first.name)) {
        wp.type = 'video'; wp.videoFile = first;
      } else if (wp.pkgFile) {
        wp.type = 'scene'; wp.mode = 'pkg';
      } else if (pj.type === 'web' || hasIndexHtml) {
        wp.type = 'web';
      } else if (hasSceneJson || (rootTex.length && !wp.videoFile)) {
        wp.type = 'scene'; wp.mode = 'folder';
      } else if (wp.videoFile) {
        wp.type = 'video';
      } else if (isSingle && isImageName(first.name)) {
        wp.type = 'other';
      } else if (pj.type === 'application') {
        wp.type = 'preset'; wp.note = () => tr('application 类型壁纸，没有静态画面文件', 'Application wallpapers have no static image.');
      } else if (wp.previewFile || files.some(function (f) { return atRoot(f) && isImageName(f.name); })) {
        wp.type = 'other';
      } else {
        wp.type = 'other';
      }
      return wp;
    });
  }

  function ingestFiles(rawItems, isDemo) {
    var items = [];
    rawItems.forEach(function (it) {
      var f = it.file;
      if (!f || !f.name) return;
      if (/^(\.ds_store|thumbs\.db|desktop\.ini)$/i.test(f.name)) return;
      var rel = normalizeRel(it.relPath || f.name);
      items.push({ file: f, relPath: rel, name: f.name, size: f.size, dir: dirOf(rel), lowerName: f.name.toLowerCase(), lowerRel: rel.toLowerCase() });
    });
    if (!items.length) { toast('info', tr('没有发现可导入的文件', 'No compatible files found.')); return Promise.resolve(); }

    // ---- 1) 根目录识别 ----
    var rootSet = new Map(); // dirLower → dirDisplay
    items.forEach(function (it) {
      // 没有目录信息的文件（「选择文件」多选或拖入零散文件）各自作为独立壁纸处理，不合并成一组
      if (!it.dir) return;
      if (it.lowerName === 'project.json' || it.lowerName === 'scene.pkg') rootSet.set(it.dir.toLowerCase(), it.dir);
    });
    // 有预览图 / 视频 / 贴图 / 图片 的非空目录 → 也视为壁纸根（无 project.json 的壁纸）
    items.forEach(function (it) {
      if (!it.dir) return;
      var dl = it.dir.toLowerCase();
      if (rootSet.has(dl)) return;
      if (/^preview\.(jpe?g|png|gif|webp|bmp)$/i.test(it.name) || isVideoName(it.name) || /\.tex$/i.test(it.name) || isImageName(it.name)) {
        rootSet.set(dl, it.dir);
      }
    });
    function findRoot(it) {
      var cur = it.dir.toLowerCase();
      while (true) {
        if (rootSet.has(cur)) return cur;
        if (!cur) return null;
        var idx = cur.lastIndexOf('/');
        cur = idx < 0 ? '' : cur.slice(0, idx);
      }
    }
    var groups = new Map(); // rootKey → {dir, files}
    var singles = [];
    items.forEach(function (it) {
      var rk = findRoot(it);
      if (rk !== null) {
        if (!groups.has(rk)) groups.set(rk, { dir: rootSet.get(rk), files: [] });
        groups.get(rk).files.push(it);
      } else {
        singles.push(it);
      }
    });
    // 去掉已被更具体根覆盖的「空根」：例如 431960 下既有 project.json 又有其他文件的情况不会发生；
    // 但如果某根没有任何直属文件且其所有文件都属于子根，则丢弃该空组
    var groupList = [];
    groups.forEach(function (g, key) { if (g.files.length) groupList.push(g); });

    var existingRoots = new Set(state.wallpapers.map(function (w) { return w.rootKey; }));
    var jobs = [];
    groupList.forEach(function (g) {
      var key = g.dir.toLowerCase() || '/';
      if (existingRoots.has(key)) return;
      jobs.push(buildWallpaper(g.dir, g.files, false));
    });
    singles.forEach(function (it) {
      jobs.push(buildWallpaper('', [it], true));
    });

    return Promise.all(jobs).then(function (wps) {
      if (!wps.length) {
        toast('info', tr('这些文件对应的壁纸已经在列表里了', 'These wallpapers are already in the list.'));
        return;
      }
      wps.forEach(function (wp) {
        // Only built-in samples have localized titles. Never rewrite imported metadata.
        if (isDemo) Object.defineProperty(wp, 'title', { get() { return demo.sampleTitle(wp.type); } });
        state.wallpapers.push(wp);
      });
      state.selectedId = wps[0].id;
      state.filter = 'all';
      $$('#filterChips .chip').forEach(function (c) { c.classList.toggle('active', c.dataset.filter === 'all'); });
      state.showAll = false;
      renderList();
      updateStats();
      renderDetail();
      pumpQueue();
      var count = wps.length;
      var totalBytes = wps.reduce(function (s, w) { return s + w.files.reduce(function (a, f) { return a + f.size; }, 0); }, 0);
      toast('success', tr('已载入 ', 'Wallpapers loaded: ') + count + tr(' 张壁纸（', ' (') + fmtBytes(totalBytes) + tr('）', ')'));
    });
  }

  // =========================================================================
  // 分析队列与各类壁纸解析
  // =========================================================================
  function pumpQueue() {
    if (queueRunning) return;
    queueRunning = true;
    (function next() {
      var wp = state.wallpapers.find(function (w) { return w.status === 'pending' && !w._analysisPromise; });
      if (!wp) { queueRunning = false; return; }
      ensureAnalyzed(wp).catch(function () {}).then(function () {
        setTimeout(next, 0);
      });
    })();
  }

  function ensureAnalyzed(wp) {
    if (wp._analysisPromise) return wp._analysisPromise;
    if (wp.status === 'ready' || wp.status === 'error' || wp.status === 'unsupported') return Promise.resolve();
    wp._analysisPromise = analyzeWallpaper(wp).then(function () {
      wp._analysisPromise = null;
    }, function (err) {
      wp._analysisPromise = null;
      wp.status = 'error';
      wp.error = (err && err.message) || String(err);
      updateRow(wp); updateStats();
      if (state.selectedId === wp.id) renderDetail();
    });
    return wp._analysisPromise;
  }

  function analyzeWallpaper(wp) {
    wp.status = 'analyzing';
    updateRow(wp);
    if (state.selectedId === wp.id) renderDetail();
    var p;
    if (wp.type === 'preset') {
      wp.status = 'unsupported';
      return Promise.resolve();
    }
    if (wp.type === 'scene') p = analyzeScene(wp);
    else if (wp.type === 'video') p = analyzeVideo(wp);
    else if (wp.type === 'web') p = analyzeWeb(wp);
    else p = analyzeOther(wp);

    return Promise.resolve(p).then(function () {
      if (!wp.candidates.length && !wp.previewCand) throw new Error(wp.type === 'video' ? tr('未找到视频文件', 'Video file not found.') : tr('没有找到可提取的静态图像', 'No extractable image found.'));
      if (!wp.selectedCandId) wp.selectedCandId = wp.candidates.length ? wp.candidates[0].id : '__preview__';
      if (wp.type === 'scene' && wp.candidates.length && wp.candidates[0].tier <= 1) wp.note = 'rigged';
      if (wp.type === 'scene' && wp.composite && !wp.composite.available && wp.composite.stats) {
        var cst = wp.composite.stats;
        if (cst.puppetFailed > 0) wp.note = 'puppet';
        else if (cst.sprites > 0) wp.note = 'sprite';
        else if (cst.notice > 0) wp.note = 'notice';
      }
      wp.status = 'ready';
    }).then(function () {
      updateRow(wp); updateStats();
      if (state.selectedId === wp.id) renderDetail();
    }, function (err) {
      wp.status = 'error';
      wp.error = (err && err.message) || String(err);
      updateRow(wp); updateStats();
      if (state.selectedId === wp.id) renderDetail();
    });
  }

  function analyzeScene(wp) {
    var all = [];
    if (wp.mode === 'pkg') {
      var source = an.createFileSource(wp.pkgFile.file);
      return an.analyzeScenePkg(source).then(function (res) {
        wp.sceneSource = source;
        wp.entries = res.entries;
        wp.entryByPath = {};
        res.entries.forEach(function (e) { wp.entryByPath[e.path] = e; });
        wp.sceneInfo = res.sceneInfo;
        wp.failed = res.failed;
        wp.composite = res.composite || null;
        all = res.candidates;
        return finishScene(wp, all);
      });
    }
    // folder / tex：直接扫描 .tex 文件
    var texFiles = wp.mode === 'tex' ? [wp.files[0]] : wp.files.filter(function (f) { return /\.tex$/i.test(f.name); });
    var chain = Promise.resolve();
    texFiles.forEach(function (vf) {
      chain = chain.then(function () {
        return readTexHeadFromFile(vf).then(function (tex) {
          var entry = { path: vf.relPath, length: vf.size, absOffset: 0 };
          var cand = an.buildCandidate(entry, tex);
          cand.vf = vf;
          all.push(cand);
        }, function (err) {
          wp.failed.push({ path: vf.relPath, error: err && err.message ? err.message : String(err) });
        });
      });
    });
    return chain.then(function () {
      an.scoreCandidates(all, {});
      return finishScene(wp, all);
    });
  }

  function readTexHeadFromFile(vf) {
    var len = Math.min(vf.size, 8192);
    return vf.file.slice(0, len).arrayBuffer().then(function (ab) {
      var head = new Uint8Array(ab);
      try {
        return core.parseTex(head, { partial: true });
      } catch (err) {
        if (err && err.code === 'TRUNCATED' && len < vf.size && len < 512 * 1024) return readTexHeadFromFileLen(vf, len * 4);
        throw err;
      }
    });
  }
  function readTexHeadFromFileLen(vf, len) {
    len = Math.min(vf.size, len);
    return vf.file.slice(0, len).arrayBuffer().then(function (ab) {
      var head = new Uint8Array(ab);
      try { return core.parseTex(head, { partial: true }); }
      catch (err) {
        if (err && err.code === 'TRUNCATED' && len < vf.size && len < 1024 * 1024) return readTexHeadFromFileLen(vf, len * 4);
        throw err;
      }
    });
  }

  function makeCompositeCand(wp) {
    var plan = wp.composite;
    if (!plan || !plan.available || !plan.layers || !plan.layers.length) return null;
    var n = plan.layers.length;
    var st = plan.stats || {};
    var skipped = [];
    if (st.particle) skipped.push(tr('粒子 ', 'particles: ') + st.particle);
    if (st.util) skipped.push(tr('后处理/分组层 ', 'post-processing/groups: ') + st.util);
    if (st.sprites) skipped.push(tr('精灵图 ', 'sprites: ') + st.sprites);
    if (st.puppetFailed) skipped.push(tr('骨骼网格图层 ', 'meshes: ') + st.puppetFailed);
    if (st.clockOverlays) skipped.push(tr('时钟及配套图层 ', 'clock overlays: ') + st.clockOverlays);
    if (st.notice) skipped.push(tr('提示/公告层 ', 'notices: ') + st.notice);
    if (st.fxLayers) skipped.push(tr('着色器特效 ', 'shader effects: ') + st.fxLayers + tr(' 层', ' layers'));
    return {
      id: '__composite__', kind: 'composite', get name() { return tr('场景合成图', 'Scene composite'); }, get path() { return tr('scene.json 合成', 'Scene from scene.json'); },
      width: plan.width, height: plan.height, visual: true, tier: 4, score: 0, rank: 0, reasons: [],
      get sourceDesc() { return tr('按 scene.json 叠加 ', 'Combined ') + n + tr(' 个可见图层（场景原始分辨率 ', ' visible layers (native resolution ') + plan.width + '×' + plan.height + tr('）', ')') + (skipped.length ? tr('；不含：', '; excluded: ') + skipped.join(tr('、', ', ')) : ''); },
      isComposite: true, layerCount: n
    };
  }

  function finishScene(wp, all) {
    var main = all.filter(an.isMainCandidate);
    if (!main.length) main = all.filter(function (c) { return c.visual; }).slice(0, 12);
    var comp = makeCompositeCand(wp);
    if (comp) main = [comp].concat(main);
    wp.allTextures = all;
    wp.candidates = main;
    if (wp.previewFile) wp.previewCand = makePreviewCand(wp);
    wp.selectedCandId = main.length ? main[0].id : (wp.previewCand ? '__preview__' : null);
  }

  function analyzeVideo(wp) {
    if (!wp.videoFile) return Promise.reject(new Error(tr('未找到视频文件', 'Video file not found.')));
    if (!wp.videoUrl) wp.videoUrl = URL.createObjectURL(wp.videoFile.file);
    return loadVideoMeta(wp.videoUrl).then(function (meta) {
      wp.videoMeta = { duration: meta.duration, width: meta.width, height: meta.height };
      wp.frameTime = defaultFrameTime(meta.duration);
      wp.videoRuntime = { candId: '__video__', url: wp.videoUrl, el: meta.el, revoke: false, duration: meta.duration, width: meta.width, height: meta.height };
      if (state.selectedId !== wp.id) releaseVideoRuntime(wp);
      var cand = {
        id: '__video__', kind: 'video', name: wp.videoFile.name, path: wp.videoFile.relPath,
        width: meta.width, height: meta.height, visual: true, tier: 3, score: 0, rank: 0, reasons: [],
        get sourceDesc() { return tr('原始分辨率抽帧', 'Native video frame'); }, duration: meta.duration
      };
      wp.candidates = [cand];
      wp.selectedCandId = cand.id;
    });
  }

  function analyzeWeb(wp) {
    var dirLower = wp.rootDir.toLowerCase();
    var imgs = wp.files.filter(function (f) {
      return isImageName(f.name) && f.dir.toLowerCase() === dirLower && f !== wp.previewFile && !/^preview\./i.test(f.name);
    });
    return collectImageCandidates(wp, imgs).then(function (cands) {
      if (!cands.length) {
        if (wp.previewFile) { wp.previewCand = makePreviewCand(wp); wp.selectedCandId = '__preview__'; return; }
        throw new Error(tr('该网页壁纸目录中没有找到图片素材', 'No image assets found in this web wallpaper.'));
      }
      wp.candidates = cands;
      wp.selectedCandId = cands[0].id;
    });
  }

  function analyzeOther(wp) {
    var dirLower = wp.rootDir.toLowerCase();
    var imgs = wp.files.filter(function (f) {
      if (!isImageName(f.name)) return false;
      if (f.dir.toLowerCase() !== dirLower) return false;
      if (f === wp.previewFile) return false;
      if (/^preview\.(jpe?g|png|gif|webp|bmp)$/i.test(f.name)) return false;
      return true;
    });
    if (!imgs.length && wp.previewFile) imgs = [wp.previewFile];
    return collectImageCandidates(wp, imgs).then(function (cands) {
      if (!cands.length) throw new Error(tr('没有找到可提取的静态图像（支持 scene.pkg、视频、图片或网页壁纸目录）', 'No images found. Try a scene.pkg, video, image or web wallpaper folder.'));
      wp.candidates = cands;
      wp.selectedCandId = cands[0].id;
    });
  }

  function collectImageCandidates(wp, vfs) {
    var cands = [];
    var chain = Promise.resolve();
    vfs.forEach(function (vf) {
      chain = chain.then(function () {
        var url = URL.createObjectURL(vf.file);
        return loadImageDims(url).then(function (dim) {
          URL.revokeObjectURL(url);
          if (!dim) return;
          cands.push({
            id: vf.relPath, kind: 'file', name: vf.name, path: vf.relPath, file: vf.file,
            width: dim.width, height: dim.height, visual: true, tier: 2, score: dim.width * dim.height, rank: 0, reasons: [],
            get sourceDesc() { return tr('原图直取', 'Original image'); }, isPreview: false
          });
        });
      });
    });
    return chain.then(function () {
      cands.sort(function (a, b) { return b.width * b.height - a.width * a.height; });
      cands.forEach(function (c, i) { c.rank = i; });
      return cands;
    });
  }

  function loadImageDims(url) {
    return new Promise(function (resolve) {
      var img = new Image();
      img.onload = function () { resolve({ width: img.naturalWidth, height: img.naturalHeight }); };
      img.onerror = function () { resolve(null); };
      img.src = url;
    });
  }

  // =========================================================================
  // 视频：元数据与抽帧
  // =========================================================================
  function defaultFrameTime(d) {
    if (!isFinite(d) || d <= 0.06) return 0;
    return Math.round(Math.min(Math.max(d * 0.25, 0.15), 6) * 20) / 20;
  }

  function createVideoEl(url) {
    return new Promise(function (resolve, reject) {
      var v = document.createElement('video');
      v.preload = 'auto'; v.muted = true; v.playsInline = true; v.setAttribute('playsinline', '');
      var done = false;
      function cleanup() { v.removeEventListener('loadedmetadata', onOk); v.removeEventListener('error', onErr); }
      function onOk() { if (done) return; done = true; cleanup(); resolve(v); }
      function onErr() {
        if (done) return;
        done = true;
        cleanup();
        const code = v.error && v.error.code;
        const message = {
          1: tr('视频加载已取消', 'Video loading was cancelled'),
          2: tr('无法读取视频文件，请检查文件是否仍可访问', 'Video read failed. Check file access'),
          3: tr('视频数据解码失败，请检查文件完整性或编码支持', 'Video decoding failed. Check file integrity or codec support'),
          4: tr('当前播放器无法识别视频格式或编码', 'The player cannot read this video format or codec')
        }[code] || tr('视频加载失败', 'Video loading failed');
        reject(new Error(message + (code ? ' (MediaError ' + code + ')' : '')));
      }
      v.addEventListener('loadedmetadata', onOk);
      v.addEventListener('error', onErr);
      v.src = url;
      v.load();
    });
  }

  function loadVideoMeta(url) {
    return createVideoEl(url).then(function (v) {
      var meta = { el: v, duration: isFinite(v.duration) ? v.duration : 0, width: v.videoWidth, height: v.videoHeight };
      if (!meta.width || !meta.height) {
        try { v.removeAttribute('src'); v.load(); } catch (e) {}
        throw new Error(tr('无法读取视频尺寸（编码不受支持）', 'Cannot read video dimensions. Unsupported codec.'));
      }
      return meta;
    });
  }

  // A video candidate inside a scene is still a TEX container. Parse its
  // mipmap and decompress it before passing the embedded bytes to the player.
  function readTexture(wp, cand) {
    let bytes;
    if (wp.mode === 'pkg') {
      const entry = wp.entryByPath[cand.path];
      if (!entry) return Promise.reject(new Error(tr('找不到贴图条目：', 'Missing texture: ') + cand.path));
      bytes = an.readEntry({ source: wp.sceneSource }, entry);
    } else {
      const vf = cand.vf || wp.files.find(f => f.relPath === cand.path);
      if (!vf) return Promise.reject(new Error(tr('找不到贴图文件：', 'Missing texture file: ') + cand.path));
      bytes = vf.file.arrayBuffer().then(ab => new Uint8Array(ab));
    }
    return bytes.then(data => core.decodeTexPrimary(core.parseTex(data)));
  }

  function getVideoRuntime(wp, cand) {
    if (wp.videoRuntime && wp.videoRuntime.candId === cand.id) return Promise.resolve(wp.videoRuntime);
    releaseVideoRuntime(wp);
    var urlPromise;
    var revoke = false;
    if (wp.type === 'video') {
      if (!wp.videoUrl) wp.videoUrl = URL.createObjectURL(wp.videoFile.file);
      urlPromise = Promise.resolve(wp.videoUrl);
    } else {
      urlPromise = readTexture(wp, cand).then(function (dec) {
        if (dec.kind !== 'mp4' || !dec.bytes.length) {
          throw new Error(tr('贴图中没有可播放的视频：', 'No playable video in texture: ') + cand.path);
        }
        revoke = true;
        return URL.createObjectURL(new Blob([dec.bytes], { type: dec.mime }));
      });
    }
    return urlPromise.then(function (url) {
      return loadVideoMeta(url).then(function (meta) {
        const el = meta.el;
        wp.videoRuntime = { candId: cand.id, url: url, el: el, revoke: revoke, duration: isFinite(el.duration) ? el.duration : 0, width: el.videoWidth, height: el.videoHeight };
        return wp.videoRuntime;
      }, function (err) {
        if (revoke) URL.revokeObjectURL(url);
        throw err;
      });
    });
  }

  function releaseVideoRuntime(wp) {
    var rt = wp.videoRuntime;
    if (!rt) return;
    try { rt.el.removeAttribute('src'); rt.el.load(); } catch (e) {}
    if (rt.revoke && rt.url) URL.revokeObjectURL(rt.url);
    wp.videoRuntime = null;
  }

  function seekVideo(v, t) {
    return new Promise(function (resolve, reject) {
      t = clamp(t, 0, Math.max(0, (isFinite(v.duration) ? v.duration : 0) - 0.03));
      if (v.readyState >= 2 && Math.abs(v.currentTime - t) < 0.004) { resolve(); return; }
      var timer = setTimeout(function () { cleanup(); reject(new Error(tr('视频定位超时，请重试或换一个时间点', 'Seeking timed out. Try another frame.'))); }, 20000);
      function cleanup() { clearTimeout(timer); v.removeEventListener('seeked', onSeeked); v.removeEventListener('error', onErr); }
      function onSeeked() { cleanup(); resolve(); }
      function onErr() { cleanup(); reject(new Error(tr('视频定位失败', 'Could not seek to this frame.'))); }
      v.addEventListener('seeked', onSeeked);
      v.addEventListener('error', onErr);
      try { v.currentTime = t; } catch (e) { cleanup(); reject(e); }
    });
  }

  function captureFrame(el, t) {
    return seekVideo(el, t).then(function () {
      var w = el.videoWidth, h = el.videoHeight;
      if (!w || !h) throw new Error(tr('视频尺寸无效', 'Invalid video dimensions.'));
      var canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      var ctx = canvas.getContext('2d');
      ctx.drawImage(el, 0, 0, w, h);
      return new Promise(function (resolve, reject) {
        canvas.toBlob(function (b) { b ? resolve({ blob: b, width: w, height: h }) : reject(new Error(tr('画面导出失败', 'Frame export failed.'))); }, 'image/png');
      });
    });
  }

  // =========================================================================
  // 候选解码（统一入口）
  // =========================================================================
  function cacheKey(wp, cand) { return wp.id + '|' + cand.id; }

  function putView(key, view) {
    var old = viewCache.get(key);
    if (old && old !== view && old.url !== view.url && old !== currentStageView) URL.revokeObjectURL(old.url);
    viewCache.delete(key);
    viewCache.set(key, view);
    if (viewCache.size > VIEW_CACHE_MAX) {
      var iter = viewCache.entries(), step;
      var removeKeys = [];
      while (!(step = iter.next()).done) {
        if (viewCache.size - removeKeys.length <= VIEW_CACHE_MAX) break;
        var k = step.value[0], v = step.value[1];
        if (v === currentStageView || v === view) continue;
        removeKeys.push(k);
      }
      removeKeys.forEach(function (k) {
        var v = viewCache.get(k);
        viewCache.delete(k);
        if (v && v.url) URL.revokeObjectURL(v.url);
      });
    }
  }

  // 按 scene.json 合成完整静态图（仅 scene.pkg 模式）
  function renderComposite(wp) {
    var plan = wp.composite;
    if (!plan || !plan.available) return Promise.reject(new Error(tr('该壁纸没有可用的场景合成计划', 'No scene composition available.')));
    if (!render) return Promise.reject(new Error(tr('合成渲染模块未加载', 'Scene renderer unavailable.')));
    if (wp.mode !== 'pkg' || !wp.sceneSource || !wp.entryByPath) return Promise.reject(new Error(tr('仅支持 scene.pkg 场景壁纸的图层合成', 'Layer composition requires a scene.pkg file.')));
    var lowerEntries = wp._lowerEntries;
    if (!lowerEntries) {
      lowerEntries = {};
      (wp.entries || []).forEach(function (e) { lowerEntries[e.path.toLowerCase()] = e; });
      wp._lowerEntries = lowerEntries;
    }
    function readTex(path) {
      var entry = wp.entryByPath[path] || lowerEntries[String(path || '').toLowerCase()];
      if (!entry) return Promise.reject(new Error(tr('找不到场景文件条目：', 'Missing scene file: ') + path));
      return an.readEntry({ source: wp.sceneSource }, entry);
    }
    return render.renderPlan(plan, readTex, {
      onProgress: function (done, total, name) {
        var t = document.getElementById('stageLoadingTxt');
        if (t) t.textContent = tr('正在合成场景图层 ', 'Compositing layer ') + Math.min(done + 1, total) + '/' + total + tr('：', ': ') + (name || '');
      }
    });
  }

  function decodeCandidate(wp, cand) {
    // 场景合成图（按 scene.json 叠加所有可见图像图层）
    if (cand.kind === 'composite') {
      return renderComposite(wp).then(function (res) {
        var blob = res.blob;
        return {
          url: URL.createObjectURL(blob), blob: blob, width: res.width, height: res.height, mime: 'image/png', ext: 'png', time: 0,
          get desc() { return tr('合成 ', 'Combined ') + res.drawn + '/' + res.layers + tr(' 个可见图层', ' visible layers') + (res.failed ? tr('（', ' (') + res.failed + tr(' 层解码失败）', ' failed to decode)') : ''); }
        };
      });
    }
    // 预览图
    if (cand.isPreview) {
      var pblob = wp.previewFile.file;
      var purl = URL.createObjectURL(pblob);
      return Promise.resolve({
        url: purl, blob: pblob, width: cand.width || (wp.previewDims && wp.previewDims.width) || 0, height: cand.height || (wp.previewDims && wp.previewDims.height) || 0,
        mime: pblob.type || 'image/jpeg', ext: extOf(cand.name) === 'png' ? 'png' : (extOf(cand.name) || 'jpg'), time: 0,
        get desc() { return tr('官方缩略图', 'Workshop thumbnail'); }
      });
    }
    // 普通图片文件
    if (cand.kind === 'file') {
      var blob = cand.file;
      return Promise.resolve({
        url: URL.createObjectURL(blob), blob: blob, width: cand.width, height: cand.height,
        mime: blob.type || 'image/' + (extOf(cand.name) === 'jpg' ? 'jpeg' : extOf(cand.name)), ext: extOf(cand.name) || 'png', time: 0,
        get desc() { return cand.sourceDesc; }
      });
    }
    // 视频帧
    if (cand.kind === 'video') {
      return getVideoRuntime(wp, cand).then(function (rt) {
        if (wp.frameTime == null || wp.frameTime > rt.duration - 0.02) wp.frameTime = defaultFrameTime(rt.duration);
        var t = clamp(wp.frameTime, 0, Math.max(0, rt.duration - 0.03));
        return captureFrame(rt.el, t).then(function (frame) {
          return {
            url: URL.createObjectURL(frame.blob), blob: frame.blob, width: frame.width, height: frame.height,
            mime: 'image/png', ext: 'png', time: t, duration: rt.duration,
            get desc() { return tr('原始分辨率抽帧', 'Native video frame'); }
          };
        });
      });
    }
    // scene.pkg / 文件夹 / 单 .tex 贴图
    return readTexture(wp, cand).then(function (dec) {
      if (dec.kind === 'imagefile') {
        var blob2 = new Blob([dec.bytes], { type: dec.mime });
        return { url: URL.createObjectURL(blob2), blob: blob2, width: dec.width, height: dec.height, mime: dec.mime, ext: dec.ext === 'jpg' ? 'jpg' : dec.ext, time: 0, get desc() { return cand.sourceDesc; } };
      }
      if (dec.kind === 'rgba') {
        return core.encodePNG(dec.rgba, dec.width, dec.height).then(function (png) {
          var blob3 = new Blob([png], { type: 'image/png' });
          return { url: URL.createObjectURL(blob3), blob: blob3, width: dec.width, height: dec.height, mime: 'image/png', ext: 'png', time: 0, get desc() { return cand.sourceDesc; } };
        });
      }
      throw new Error(tr('不支持的贴图内容：', 'Unsupported texture content: ') + (dec.kind || 'unknown'));
    });
  }

  function ensureView(wp, cand) {
    var key = cacheKey(wp, cand);
    var cached = viewCache.get(key);
    var isVideo = cand.kind === 'video';
    if (cached) {
      if (!isVideo || Math.abs((cached.time == null ? -1 : cached.time) - (wp.frameTime || 0)) < 0.004) {
        viewCache.delete(key); viewCache.set(key, cached);
        return Promise.resolve(cached);
      }
    }
    return decodeCandidate(wp, cand).then(function (view) {
      putView(key, view);
      return view;
    });
  }

  function convertView(view, fmt) {
    if (fmt === 'png' && view.mime === 'image/png') return Promise.resolve({ blob: view.blob, ext: 'png' });
    if (fmt === 'jpg' && view.mime === 'image/jpeg') return Promise.resolve({ blob: view.blob, ext: 'jpg' });
    if (fmt === 'gif' && view.mime === 'image/gif') return Promise.resolve({ blob: view.blob, ext: 'gif' });
    return createImageBitmap(view.blob).then(function (bmp) {
      var w = view.width || bmp.width, h = view.height || bmp.height;
      var c = document.createElement('canvas'); c.width = w; c.height = h;
      var ctx = c.getContext('2d');
      if (fmt === 'jpg') { ctx.fillStyle = '#0d1119'; ctx.fillRect(0, 0, w, h); }
      ctx.drawImage(bmp, 0, 0, w, h);
      try { bmp.close(); } catch (e) {}
      return new Promise(function (resolve, reject) {
        c.toBlob(function (b) { b ? resolve({ blob: b, ext: fmt === 'jpg' ? 'jpg' : 'png' }) : reject(new Error(tr('图像编码失败', 'Image encoding failed.'))); }, fmt === 'jpg' ? 'image/jpeg' : 'image/png', 0.95);
      });
    });
  }

  function makeThumb(blob, w, h) {
    return createImageBitmap(blob).then(function (bmp) {
      var TW = 340;
      var scale = Math.min(1, TW / bmp.width);
      var tw = Math.max(1, Math.round(bmp.width * scale)), th = Math.max(1, Math.round(bmp.height * scale));
      var c = document.createElement('canvas'); c.width = tw; c.height = th;
      var ctx = c.getContext('2d');
      var cs = 10;
      for (var yy = 0; yy < th; yy += cs) {
        for (var xx = 0; xx < tw; xx += cs) {
          ctx.fillStyle = ((((xx / cs) | 0) + ((yy / cs) | 0)) & 1) ? '#ffffff' : '#eef0f2';
          ctx.fillRect(xx, yy, cs, cs);
        }
      }
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bmp, 0, 0, tw, th);
      try { bmp.close(); } catch (e) {}
      return c.toDataURL('image/png');
    }).catch(function () { return null; });
  }

  function downloadBlob(blob, name) {
    var a = document.createElement('a');
    var url = URL.createObjectURL(blob);
    a.href = url; a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  }

  // =========================================================================
  // 列表与统计渲染
  // =========================================================================
  function selectedWp() {
    return state.wallpapers.find(function (w) { return w.id === state.selectedId; }) || null;
  }
  function currentCand(wp) {
    if (!wp) return null;
    if (wp.selectedCandId === '__preview__') return wp.previewCand || wp.candidates[0] || null;
    var found = wp.candidates.find(function (c) { return c.id === wp.selectedCandId; });
    if (found) return found;
    if (wp.selectedCandId && wp.allTextures && wp.allTextures.length) {
      var inAll = wp.allTextures.find(function (c) { return c.id === wp.selectedCandId; });
      if (inAll) return inAll;
    }
    return wp.candidates[0] || wp.previewCand || null;
  }

  function displayListFor(wp) {
    var base = (state.showAll && wp.allTextures && wp.allTextures.length) ? wp.allTextures : wp.candidates;
    var list = base.slice();
    if (wp.composite && wp.composite.available && !list.some(function (c) { return c.id === '__composite__'; })) {
      var comp = wp.candidates.find(function (c) { return c.id === '__composite__'; });
      if (comp) list.unshift(comp);
    }
    if (wp.previewCand && !list.some(function (c) { return c.id === '__preview__'; })) list.push(wp.previewCand);
    return list;
  }

  function typeBadge(type) {
    var tm = TYPE_META[type] || TYPE_META.other;
    return '<span class="type-badge ' + (TYPE_META[type] ? type : 'other') + '">' + (ICON[type] || ICON.other) + tm.label + '</span>';
  }

  function rowBadge(wp) {
    if (wp.status === 'pending') return '<span class="res-badge pending">' + tr('待解析', 'Pending') + '</span>';
    if (wp.status === 'analyzing') return '<span class="res-badge pending"><span class="mini-spinner"></span></span>';
    if (wp.status === 'error') return '<span class="res-badge err" title="' + esc(wp.error || '') + '">' + tr('解析失败', 'Failed') + '</span>';
    if (wp.status === 'unsupported') return '<span class="res-badge pending">' + tr('不可提取', 'Unavailable') + '</span>';
    var cand = currentCand(wp);
    var w = cand ? cand.width : 0, h = cand ? cand.height : 0;
    if (!w || !h) return '<span class="res-badge ok">' + tr('已就绪', 'Ready') + '</span>';
    return '<span class="res-badge ok">' + w + '×' + h + '</span>';
  }

  function rowHtml(wp) {
    var tm = TYPE_META[wp.type] || TYPE_META.other;
    var thumb = wp.previewUrl
      ? '<img src="' + wp.previewUrl + '" alt="" loading="lazy">'
      : '<span class="ph">' + (ICON[wp.type] || ICON.other) + '</span>';
    return '<div class="wp-item' + (wp.id === state.selectedId ? ' selected' : '') + (wp.excluded ? ' excluded' : '') + '" data-id="' + wp.id + '" title="' + esc(wp.title) + '">' +
      '<div class="wp-thumb">' + thumb + '</div>' +
      '<div class="wp-info"><div class="wp-title">' + esc(wp.title) + '</div>' +
      '<div class="wp-sub"><span>' + esc(wp.folderName) + '</span><span class="dot">·</span><span>' + tm.label + '</span></div></div>' +
      '<div class="wp-right">' + rowBadge(wp) + '</div>' +
      '<button class="wp-check' + (!wp.excluded ? ' on' : '') + '" data-check="' + wp.id + '" title="' + (wp.excluded ? tr('点击加入批量导出', 'Include in batch') : tr('点击从批量导出中排除', 'Exclude from batch')) + '">' + (!wp.excluded ? ICON.check : '') + '</button>' +
      '</div>';
  }

  function filteredWallpapers() {
    var f = state.filter;
    return state.wallpapers.filter(function (w) {
      if (f === 'all') return true;
      if (f === 'other') return w.type === 'other' || w.type === 'preset';
      return w.type === f;
    });
  }

  function renderList() {
    var host = $('#wpList');
    if (!state.wallpapers.length) {
      host.innerHTML = '<div class="side-empty" id="sideEmpty">' + tr('尚未载入壁纸', 'No wallpapers loaded') + '</div>';
      return;
    }
    var items = filteredWallpapers();
    if (!items.length) { host.innerHTML = '<div class="side-empty">' + tr('该分类下没有壁纸', 'No wallpapers in this category') + '</div>'; return; }
    host.innerHTML = items.map(rowHtml).join('');
  }

  function updateRow(wp) {
    var el = document.querySelector('.wp-item[data-id="' + wp.id + '"]');
    if (!el) {
      if (state.wallpapers.length && !document.querySelector('.wp-item')) renderList();
      return;
    }
    var tmp = document.createElement('div');
    tmp.innerHTML = rowHtml(wp);
    var fresh = tmp.firstElementChild;
    if (fresh) el.replaceWith(fresh);
  }

  function updateStats() {
    var wps = state.wallpapers;
    var c = { scene: 0, video: 0, web: 0, other: 0 };
    wps.forEach(function (w) {
      if (w.type === 'scene') c.scene++;
      else if (w.type === 'video') c.video++;
      else if (w.type === 'web') c.web++;
      else c.other++;
    });
    var ready = wps.filter(function (w) { return w.status === 'ready'; }).length;
    var totalSize = wps.reduce(function (s, w) { return s + w.files.reduce(function (a, f) { return a + f.size; }, 0); }, 0);
    $('#statTotal').textContent = wps.length;
    $('#statReady').textContent = ready;
    $('#statSize').textContent = fmtBytes(totalSize);
    $('#cntAll').textContent = wps.length;
    $('#cntScene').textContent = c.scene;
    $('#cntVideo').textContent = c.video;
    $('#cntWeb').textContent = c.web;
    $('#cntOther').textContent = c.other;
    var batchable = wps.filter(function (w) { return w.type !== 'preset' && !w.excluded; }).length;
    $('#batchCount').textContent = batchable;
    $('#btnBatch').disabled = !batchable || state.batchRunning;
    var head = $('.side-head');
    if (head) head.classList.toggle('hidden', !wps.length);
    var layout = $('main.layout');
    if (layout) layout.classList.toggle('no-side', !wps.length);
  }

  // =========================================================================
  // 详情渲染
  // =========================================================================
  function typeHint(wp) {
    if (wp.type === 'scene') return wp.mode === 'pkg' ? tr('正在解包 scene.pkg…', 'Unpacking scene.pkg…') : tr('正在读取 .tex…', 'Reading .tex…');
    if (wp.type === 'video') return tr('正在读取视频信息…', 'Reading video metadata…');
    if (wp.type === 'web') return tr('正在扫描网页壁纸素材…', 'Scanning web assets…');
    return tr('正在检查图片文件…', 'Checking images…');
  }

  function errorSkeleton(wp) {
    return '<div class="detail-head"><div class="left"><div class="crumb">' + typeBadge(wp.type) + '<span>' + esc(wp.folderName) + '</span></div><h2>' + esc(wp.title) + '</h2></div></div>' +
      '<div class="detail-error">' + ICON.alert + '<div class="msg">' + esc(wp.error || tr('解析失败', 'Analysis failed')) + '</div>' +
      '<div class="sub">' + tr('可以先看同目录的 preview 图，或换一张壁纸。', 'Try the preview in the same folder or choose another wallpaper.') + '</div></div>';
  }

  function unsupportedSkeleton(wp) {
    return '<div class="detail-head"><div class="left"><div class="crumb">' + typeBadge(wp.type) + '<span>' + esc(wp.folderName) + '</span></div><h2>' + esc(wp.title) + '</h2>' +
      (wp.tags.length ? '<div class="tag-row">' + wp.tags.map(function (t) { return '<span class="tag">' + esc(t) + '</span>'; }).join('') + '</div>' : '') +
      '</div></div>' +
      '<div class="detail-error muted">' + ICON.info +
      '<div class="msg">' + esc(typeof wp.note === 'function' ? wp.note() : tr('该条目没有独立的画面文件', 'This item has no standalone image.')) + '</div>' +
      '<div class="sub">' + tr('批量导出会自动跳过。', 'Skipped during batch export.') + '</div>' +
      (wp.previewUrl ? '<img class="preview-thumb" src="' + wp.previewUrl + '" alt="">' : '') +
      '</div>';
  }

  function videoBarHtml() {
    return '<span class="vlabel">' + ICON.film + '<span>' + tr('选择画面帧', 'Select frame') + '</span></span>' +
      '<input type="range" id="frameRange" min="0" max="1" step="0.05" value="0" disabled>' +
      '<div class="quick">' +
      '<button data-pct="0.1">10%</button><button data-pct="0.25">25%</button><button data-pct="0.5">50%</button><button data-pct="0.75">75%</button>' +
      '</div>' +
      '<span class="time mono" id="frameTimeLabel">0.00s / 0.00s</span>';
  }

  function candTileHtml(wp, cand, idx) {
    var selected = cand.id === wp.selectedCandId || (cand.isPreview && wp.selectedCandId === '__preview__');
    var thumb = wp.thumbs[cand.id];
    var fmt = cand.kind === 'composite' ? tr('合成', 'Scene') : (cand.isPreview ? 'PREVIEW' : (cand.kind === 'video' ? 'MP4' : (cand.kind === 'file' ? (extOf(cand.name) || 'IMG').toUpperCase() : (cand.imageFormatName || cand.formatName || extOf(cand.name).toUpperCase()))));
    var flags = '';
    if (cand.kind === 'composite') flags += '<span class="cand-flag accent right">' + tr('合成图', 'Composite') + '</span>';
    else if (cand.rank === 0 && !cand.isPreview) flags += '<span class="cand-flag">' + ICON.star + tr('推荐主图', 'Top pick') + '</span>';
    if (cand.isPreview) flags += '<span class="cand-flag preview">' + tr('预览图', 'Preview') + '</span>';
    if (cand.kind === 'video') flags += '<span class="cand-flag neutral right">' + tr('视频贴图', 'Video texture') + '</span>';
    var dims = cand.width && cand.height ? cand.width + '×' + cand.height : '—';
    var metaBits = [];
    if (cand.kind === 'composite') metaBits.push(tr('scene.json 合成 ', 'scene.json · ') + (cand.layerCount || '') + tr(' 层', ' layers'));
    else if (cand.isPreview) metaBits.push(tr('官方缩略图 · 非原尺寸', 'Thumbnail · reduced size'));
    else if (cand.kind === 'video') metaBits.push(tr('MP4 → 抽帧', 'MP4 frame'));
    else if (cand.kind === 'file') metaBits.push(extOf(cand.name).toUpperCase() + tr(' 直取', ' original'));
    else { metaBits.push(cand.imageFormatName ? cand.imageFormatName + tr(' 内嵌', ' embedded') : cand.formatName); if (cand.isLz4) metaBits.push('LZ4'); }
    var thumbHtml = thumb
      ? '<img src="' + thumb + '" alt="">'
      : '<span class="ph-format' + (cand.kind === 'video' ? ' video' : '') + '">' + esc(fmt) + '</span><span class="ph-sub">' + (cand.kind === 'composite' ? tr('点击开始合成', 'Click to compose') : (cand.isPreview ? tr('官方预览', 'Workshop preview') : tr('点击解码预览', 'Click to preview'))) + '</span>';
    return '<button class="cand' + (selected ? ' selected' : '') + '" data-cand-idx="' + idx + '" title="' + esc(cand.path || cand.name) + '">' +
      '<div class="cand-thumb">' + thumbHtml + '</div>' + flags +
      '<span class="cand-dims mono">' + dims + '</span>' +
      '<div class="cand-body"><div class="cand-name">' + esc(cand.name || cand.path) + '</div>' +
      '<div class="cand-meta">' + esc(metaBits.join(' · ')) + '</div></div></button>';
  }

  function hintsHtml(wp, cand) {
    var out = '';
    if (cand && cand.isComposite) {
      var st = (wp.composite && wp.composite.stats) || {};
      var skipped = [];
      if (st.particle) skipped.push(tr('粒子', 'particles'));
      if (st.util) skipped.push(tr('后处理 / 分组层', 'post-processing / groups'));
      if (st.sprites) skipped.push(tr('精灵图', 'sprites'));
      if (st.puppetFailed) skipped.push(tr('骨骼网格', 'skeletal meshes'));
      if (st.clockOverlays) skipped.push(tr('时钟、日期及配套装饰', 'clock and calendar overlays'));
      if (st.notice) skipped.push(tr('提示 / 公告层', 'notices'));
      if (st.fxLayers) skipped.push(tr('着色器特效', 'shader effects'));
      out += '<div class="hint-box">' + ICON.layers + '<div>' + tr('按 scene.json 叠加 ', 'Combined ') + (cand.layerCount || 0) + tr(' 个可见图层', ' visible layers') + (skipped.length ? tr('，不含', ', excluding ') + esc(skipped.join(tr('、', ', '))) : '') + tr('。', '.') + '</div></div>';
    } else if (wp.note === 'rigged') {
      out += '<div class="hint-box warn">' + ICON.alert + '<div>' + tr('分层 / 骨骼动画场景没有单张完整原图，已优先给出背景类贴图，可在下方切换其它图层或官方预览图。', 'This scene uses separate layers. Backgrounds appear first. Choose a layer or the Workshop preview below.') + '</div></div>';
    } else if (wp.note === 'puppet') {
      out += '<div class="hint-box warn">' + ICON.alert + '<div>' + tr('含无法解析的骨骼网格图层，已改为提供原始贴图。', 'Some meshes could not be read. Original textures are shown instead.') + '</div></div>';
    } else if (wp.note === 'sprite') {
      out += '<div class="hint-box warn">' + ICON.alert + '<div>' + tr('由精灵图集拼成，无法静态合成，已列出各张贴图。', 'This sprite atlas cannot be composited. Choose a texture below.') + '</div></div>';
    } else if (wp.note === 'notice') {
      out += '<div class="hint-box">' + ICON.info + '<div>' + tr('默认显示的是提示 / 公告层，已提取画面本体贴图。', 'The artwork is shown without the notice overlay.') + '</div></div>';
    } else if (wp.type === 'scene' && wp.candidates.length > 1) {
      out += '<div class="hint-box">' + ICON.info + '<div>' + tr('已按完整画面可能性排序，点击下方候选切换。', 'Likely complete images appear first. Select another image below.') + '</div></div>';
    } else if (wp.type === 'video') {
      out += '<div class="hint-box">' + ICON.info + '<div>' + tr('拖动时间轴选帧后导出，尺寸与视频原始宽高一致。', 'Scrub to a frame and export at native video resolution.') + '</div></div>';
    } else if (wp.type === 'web') {
      out += '<div class="hint-box">' + ICON.info + '<div>' + tr('网页壁纸没有单张原图，这里取面积最大的图片素材。', 'Showing the largest image asset by pixel area.') + '</div></div>';
    }
    if (wp.failed && wp.failed.length) {
      out += '<div class="hint-box warn">' + ICON.alert + '<div>' + wp.failed.length + tr(' 个贴图条目无法解析，已跳过（', ' unreadable textures skipped (') + esc(wp.failed[0].path + tr('：', ': ') + wp.failed[0].error) + tr('）', ')') + '</div></div>';
    }
    return out;
  }

  function renderDetail() {
    var wp = selectedWp();
    var detail = $('#detail'), empty = $('#emptyState');
    if (!wp) {
      detail.classList.add('hidden'); detail.innerHTML = '';
      empty.classList.remove('hidden');
      currentStageView = null; stageToken++;
      return;
    }
    empty.classList.add('hidden');
    detail.classList.remove('hidden');
    currentStageView = null;
    stageToken++;

    if (wp.status === 'pending' || wp.status === 'analyzing') {
      detail.innerHTML = '<div class="detail-head"><div class="left"><div class="crumb">' + typeBadge(wp.type) + '<span>' + esc(wp.folderName) + '</span></div><h2>' + esc(wp.title) + '</h2>' +
        (wp.tags.length ? '<div class="tag-row">' + wp.tags.map(function (t) { return '<span class="tag">' + esc(t) + '</span>'; }).join('') + '</div>' : '') +
        '</div></div>' +
        '<div class="detail-loading"><div class="spinner"></div><div>' + (wp.status === 'analyzing' ? tr('正在解析壁纸…', 'Analyzing wallpaper…') : tr('排队等待解析…', 'Waiting for analysis…')) + '</div><div class="sub">' + esc(typeHint(wp)) + '</div></div>';
      return;
    }
    if (wp.status === 'error') { detail.innerHTML = errorSkeleton(wp); return; }
    if (wp.status === 'unsupported') { detail.innerHTML = unsupportedSkeleton(wp); return; }

    var cand = currentCand(wp);
    if (!cand) { detail.innerHTML = errorSkeleton({ type: wp.type, folderName: wp.folderName, title: wp.title, error: tr('没有可显示的内容', 'Nothing to display') }); return; }
    var isVideoCand = cand.kind === 'video';
    var isScene = wp.type === 'scene';
    var showStrip = wp.type !== 'video';
    var list = displayListFor(wp);
    var hasAllToggle = isScene && wp.allTextures.length > wp.candidates.length;

    var kindLabel = cand.kind === 'video' ? tr('视频帧', 'Video frame') : (cand.kind === 'composite' ? tr('场景合成图', 'Scene composite') : (cand.isPreview ? tr('官方预览图', 'Workshop preview') : (cand.imageFormatName || cand.formatName || extOf(cand.name).toUpperCase() || tr('图片', 'Image'))));

    var html = '';
    // ---- 头部 ----
    html += '<div class="detail-head"><div class="left">' +
      '<div class="crumb">' + typeBadge(wp.type) + '<span>' + esc(wp.folderName) + '</span>' +
      (wp.contentrating ? '<span class="dot">·</span><span>' + esc(wp.contentrating) + '</span>' : '') +
      '</div>' +
      '<h2>' + esc(wp.title) + '</h2>' +
      (wp.tags.length ? '<div class="tag-row">' + wp.tags.map(function (t) { return '<span class="tag">' + esc(t) + '</span>'; }).join('') + '</div>' : '') +
      '</div>' +
      '<div class="head-actions">' +
      '<button class="btn primary" id="btnExportPng">' + ICON.download + '<span>' + (isVideoCand ? tr('导出当前帧 PNG', 'Save frame as PNG') : tr('导出 PNG', 'Export PNG')) + '</span></button>' +
      '<button class="btn" id="btnExportJpg">' + ICON.download + '<span>' + tr('导出 JPG', 'Export JPG') + '</span></button>' +
      (isScene && wp.candidates.length > 1 ? '<button class="btn" id="btnExportAllCands">' + ICON.zip + '<span>' + tr('导出全部候选', 'Export all images') + '</span></button>' : '') +
      '</div></div>';

    // ---- 舞台 ----
    html += '<div class="stage-wrap">' +
      '<div class="stage" id="stage">' +
      '<img id="stageImg" class="hidden" alt="">' +
      '<div class="stage-loading" id="stageLoading"><div class="spinner"></div><div class="txt" id="stageLoadingTxt">' + (isVideoCand ? tr('正在解码视频并截取画面…', 'Decoding video frame…') : tr('正在解码原图…', 'Decoding image…')) + '</div></div>' +
      '<div class="stage-error hidden" id="stageError">' + ICON.alert + '<div class="txt" id="stageErrorTxt"></div></div>' +
      '<div class="stage-chip res" id="stageRes">' + (cand.isPreview ? tr('预览图分辨率', 'Preview size') : tr('原始分辨率', 'Native size')) + ' <b>' + (cand.width ? cand.width + ' × ' + cand.height : '—') + '</b></div>' +
      '</div>' +
      '<div class="meta-line">' +
      '<span class="meta-kind" id="stageKind">' + esc(kindLabel) + '</span>' +
      '<span class="dot">·</span>' +
      '<span class="meta-src" id="stageSrc">' + esc(cand.kind === 'composite' ? 'scene.json' : (cand.path || cand.name || '')) + '</span>' +
      '<span class="info-bar" id="infoBar"></span>' +
      '</div>' +
      '<div class="video-bar' + (isVideoCand ? '' : ' hidden') + '" id="videoBar">' + videoBarHtml() + '</div>' +
      '</div>';

    // ---- 提示 ----
    html += hintsHtml(wp, cand);

    // ---- 候选 ----
    if (showStrip) {
      html += '<div class="cands"><div class="cands-head"><div class="t"><h3>' + (isScene ? tr('候选图像', 'Candidates') : tr('图像素材', 'Image assets')) + '</h3><span>' +
        (isScene ? wp.candidates.length + tr(' 个', '') + (wp.previewCand ? tr(' + 预览图', ' + preview') : '') : wp.candidates.length + tr(' 个', '')) +
        '</span></div>' +
        (hasAllToggle ? '<label class="switch"><input type="checkbox" id="chkShowAll"' + (state.showAll ? ' checked' : '') + '><i></i>' + tr('显示全部（', 'Show all (') + wp.allTextures.length + tr('）', ')') + '</label>' : '') +
        '</div>' +
        '<div class="cand-strip" id="candStrip">' + list.map(function (c, i) { return candTileHtml(wp, c, i); }).join('') + '</div></div>';
    }

    detail.innerHTML = html;
    loadStage(wp, cand);
  }

  // ---- 舞台状态 ----
  function showStageLoading(txt) {
    var loading = $('#stageLoading'), err = $('#stageError'), img = $('#stageImg');
    if (loading) { loading.classList.remove('hidden'); var t = $('#stageLoadingTxt'); if (t) t.textContent = txt || tr('正在解码原图…', 'Decoding image…'); }
    if (err) err.classList.add('hidden');
    if (img) img.classList.add('hidden');
  }
  function showStageError(msg) {
    var loading = $('#stageLoading'), err = $('#stageError'), img = $('#stageImg');
    if (loading) loading.classList.add('hidden');
    if (img) img.classList.add('hidden');
    if (err) { err.classList.remove('hidden'); var t = $('#stageErrorTxt'); if (t) t.textContent = tr('解码失败：', 'Decode failed: ') + msg; }
  }

  function loadStage(wp, cand) {
    var token = ++stageToken;
    showStageLoading(cand.kind === 'video' ? tr('正在解码视频并截取画面…', 'Decoding video frame…') : (cand.kind === 'composite' ? tr('正在按 scene.json 合成 ', 'Compositing ') + (cand.layerCount || '') + tr(' 个图层（', ' layers (') + cand.width + '×' + cand.height + tr('）…', ')…') : (cand.isPreview ? tr('正在载入官方预览图…', 'Loading preview…') : tr('正在解码原图（', 'Decoding image (') + cand.width + '×' + cand.height + tr('）…', ')…'))));
    decodeCandidate(wp, cand).then(function (view) {
      if (token !== stageToken || state.selectedId !== wp.id) {
        if (view && view.url && !view.keep) URL.revokeObjectURL(view.url);
        return;
      }
      putView(cacheKey(wp, cand), view);
      applyStageView(wp, cand, view);
      updateThumb(wp, cand, view);
      updateVideoBarState(wp);
    }, function (err) {
      if (token !== stageToken || state.selectedId !== wp.id) return;
      showStageError((err && err.message) || String(err));
    });
  }

  function applyStageView(wp, cand, view) {
    var img = $('#stageImg');
    if (!img) { URL.revokeObjectURL(view.url); return; }
    currentStageView = view;
    img.src = view.url;
    img.classList.remove('hidden');
    var loading = $('#stageLoading'); if (loading) loading.classList.add('hidden');
    var err = $('#stageError'); if (err) err.classList.add('hidden');
    var res = $('#stageRes');
    if (res) res.innerHTML = (cand.isPreview ? tr('预览图分辨率', 'Preview size') : tr('原始分辨率', 'Native size')) + ' <b>' + view.width + ' × ' + view.height + '</b>';
    var kind = $('#stageKind');
    if (kind) {
      kind.className = 'meta-kind';
      kind.textContent = cand.kind === 'video' ? tr('视频帧', 'Video frame') : (cand.kind === 'composite' ? tr('场景合成图', 'Scene composite') : (cand.isPreview ? tr('官方预览图', 'Workshop preview') : (cand.imageFormatName || cand.formatName || extOf(cand.name).toUpperCase() || tr('图片', 'Image'))));
    }
    var src = $('#stageSrc');
    if (src) src.textContent = (cand.kind === 'composite' ? 'scene.json' : (cand.path || cand.name || '')) + (cand.kind === 'video' ? '  ·  t = ' + (view.time || 0).toFixed(2) + 's' : '');

    // 信息条：解码说明 · 当前图像大小与像素
    var bar = $('#infoBar');
    if (bar) {
      var parts = [];
      parts.push('<span class="it">' + esc(view.desc || cand.sourceDesc || '') + '</span>');
      if (view.blob) parts.push('<span class="it">' + fmtBytes(view.blob.size) + '</span>');
      if (cand.isPreview) parts.push('<span class="it warn">' + ICON.alert + '<span>' + tr('非原始分辨率', 'Reduced size') + '</span></span>');
      bar.innerHTML = parts.map(function (p) { return '<span class="dot">·</span>' + p; }).join('');
    }
  }

  function updateThumb(wp, cand, view) {
    if (wp.thumbs[cand.id]) return;
    makeThumb(view.blob, view.width, view.height).then(function (dataUrl) {
      if (!dataUrl) return;
      wp.thumbs[cand.id] = dataUrl;
      var list = displayListFor(wp);
      var idx = list.findIndex(function (c) { return c.id === cand.id; });
      if (idx < 0) return;
      var tile = document.querySelector('#candStrip .cand[data-cand-idx="' + idx + '"] .cand-thumb');
      if (tile) tile.innerHTML = '<img src="' + dataUrl + '" alt="">';
    });
  }

  function updateVideoBarState(wp) {
    var bar = $('#videoBar');
    if (!bar) return;
    var rt = wp.videoRuntime;
    var dur = rt && rt.duration ? rt.duration : 0;
    var range = $('#frameRange', bar), label = $('#frameTimeLabel', bar);
    if (!range) return;
    if (!rt || !dur) { range.disabled = true; return; }
    range.disabled = false;
    range.max = dur.toFixed(2);
    var t = clamp(wp.frameTime == null ? 0 : wp.frameTime, 0, dur);
    range.value = t.toFixed(2);
    range.style.setProperty('--pct', (dur > 0 ? (t / dur) * 100 : 0).toFixed(1) + '%');
    if (label) label.textContent = t.toFixed(2) + 's / ' + dur.toFixed(2) + 's';
    $$('.quick button', bar).forEach(function (b) {
      b.classList.toggle('active', Math.abs(Number(b.dataset.pct) * dur - t) < 0.04);
    });
  }

  function updateVideoBarLabelsOnly(wp) {
    var bar = $('#videoBar'); if (!bar) return;
    var rt = wp.videoRuntime; var dur = rt && rt.duration ? rt.duration : 0;
    var range = $('#frameRange', bar), label = $('#frameTimeLabel', bar);
    if (!range || !dur) return;
    var t = Number(range.value);
    range.style.setProperty('--pct', ((t / dur) * 100).toFixed(1) + '%');
    if (label) label.textContent = t.toFixed(2) + 's / ' + dur.toFixed(2) + 's';
    $$('.quick button', bar).forEach(function (b) { b.classList.toggle('active', Math.abs(Number(b.dataset.pct) * dur - t) < 0.04); });
  }

  function captureAtTime(wp) {
    var cand = currentCand(wp);
    if (!cand || cand.kind !== 'video') return;
    var token = ++stageToken;
    var loading = $('#stageLoading'), txt = $('#stageLoadingTxt'), img = $('#stageImg');
    if (loading) { loading.classList.remove('hidden'); if (txt) txt.textContent = tr('正在截取 ', 'Capturing at ') + (wp.frameTime || 0).toFixed(2) + tr('s 处画面…', 's…'); }
    if (img) img.classList.add('hidden');
    decodeCandidate(wp, cand).then(function (view) {
      if (token !== stageToken || state.selectedId !== wp.id) { URL.revokeObjectURL(view.url); return; }
      putView(cacheKey(wp, cand), view);
      // 帧变化后旧缩略图失效，刷新之
      delete wp.thumbs[cand.id];
      applyStageView(wp, cand, view);
      updateThumb(wp, cand, view);
      updateVideoBarState(wp);
    }, function (err) {
      if (token !== stageToken) return;
      showStageError((err && err.message) || String(err));
    });
  }

  // =========================================================================
  // 选择与切换
  // =========================================================================
  function selectWallpaper(id) {
    if (state.selectedId === id) return;
    var prev = selectedWp();
    var next = state.wallpapers.find(function (w) { return w.id === id; });
    if (!next) return;
    state.selectedId = id;
    state.showAll = false;
    if (prev && prev !== next) releaseVideoRuntime(prev);
    $$('#wpList .wp-item').forEach(function (el) { el.classList.toggle('selected', el.dataset.id === id); });
    var row = document.querySelector('.wp-item[data-id="' + id + '"]');
    if (row && row.scrollIntoView) row.scrollIntoView({ block: 'nearest' });
    renderDetail();
  }

  function selectCandidateByIndex(wp, idx) {
    var list = displayListFor(wp);
    var cand = list[idx];
    if (!cand || wp.selectedCandId === cand.id) return;
    var prevCand = currentCand(wp);
    wp.selectedCandId = cand.id;
    if (prevCand && prevCand.kind === 'video' && cand.kind !== 'video') releaseVideoRuntime(wp);
    updateRow(wp);
    renderDetail();
  }

  // =========================================================================
  // 导出
  // =========================================================================
  function exportCurrent(fmt) {
    var wp = selectedWp();
    if (!wp || wp.status !== 'ready') return;
    var cand = currentCand(wp);
    if (!cand) return;
    var pending = toast('info', tr('正在导出…', 'Exporting…'), 1800);
    ensureView(wp, cand).then(function (view) {
      return convertView(view, fmt).then(function (out) {
        var name = safeFileName(wp.title) + '_' + view.width + 'x' + view.height + '.' + out.ext;
        downloadBlob(out.blob, name);
        var extra = fmt === 'jpg' && view.mime !== 'image/jpeg' ? tr('（透明区域填深色）', ' (dark background applied)') : '';
        dismissToast(pending);
        toast('success', tr('已导出 ', 'Exported ') + name + extra);
      });
    }).catch(function (err) {
      dismissToast(pending);
      toast('error', tr('导出失败：', 'Export failed: ') + ((err && err.message) || err));
    });
  }

  function exportAllCandidates(wp) {
    var cands = wp.candidates.filter(function (c) { return !c.isPreview; });
    if (!cands.length) return;
    var pending = toast('info', tr('正在导出候选贴图…', 'Exporting images…'), 2200);
    var entries = [], fail = 0, chain = Promise.resolve();
    cands.forEach(function (cand, i) {
      chain = chain.then(function () {
        return ensureView(wp, cand).then(function (view) {
          return convertView(view, 'png').then(function (out) {
            return out.blob.arrayBuffer();
          }).then(function (ab) {
            var nm = String(i + 1).padStart(2, '0') + '_' + safeFileName(cand.name, 48) + '_' + view.width + 'x' + view.height + '.png';
            entries.push({ name: nm, bytes: new Uint8Array(ab) });
          });
        }).catch(function () { fail++; });
      });
    });
    chain.then(function () {
      dismissToast(pending);
      if (!entries.length) { toast('error', tr('候选贴图导出失败', 'Image export failed.')); return; }
      var zip = core.buildZip(entries);
      downloadBlob(new Blob([zip], { type: 'application/zip' }), safeFileName(wp.title) + tr('_候选贴图_', '_images_') + entries.length + tr('个.zip', '.zip'));
      toast('success', tr('已导出 ', 'Exported ') + entries.length + tr(' 个候选（ZIP ', ' images (ZIP ') + fmtBytes(zip.length) + tr('）', ')') + (fail ? tr('，', ', ') + fail + tr(' 个失败', ' failed') : ''));
    });
  }

  // ---- 批量导出 ----
  function batchLog(cls, text) {
    var log = $('#batchLog');
    if (!log) return;
    var line = document.createElement('div');
    line.className = cls;
    line.textContent = text;
    log.appendChild(line);
    log.scrollTop = log.scrollHeight;
  }
  function batchSetProgress(frac) {
    var bar = $('#batchBar'); if (bar) bar.style.width = Math.round(clamp(frac, 0, 1) * 100) + '%';
  }
  function batchSetNow(text) {
    var el = $('#batchNow'); if (el) el.textContent = text;
  }

  function startBatchExport() {
    if (state.batchRunning) return;
    var items = state.wallpapers.filter(function (w) { return w.type !== 'preset' && !w.excluded; });
    if (!items.length) { toast('info', tr('没有可导出的壁纸', 'No wallpapers to export.')); return; }
    var fmt = state.batchFormat;
    state.batchRunning = true;
    state.batchCancelled = false;
    updateStats();

    var modal = $('#batchModal');
    modal.classList.remove('hidden');
    $('#batchTitle').querySelector('span').textContent = tr('批量导出中', 'Batch export');
    $('#batchDesc').textContent = tr('共 ', 'Total: ') + items.length + tr(' 张 · ', ' · ') + fmt.toUpperCase() + tr(' · 完成后打包为 ZIP', ' · ZIP archive');
    $('#batchLog').innerHTML = '';
    batchSetProgress(0);
    $('#batchSpin').classList.remove('hidden');
    $('#batchCancel').classList.remove('hidden');
    $('#batchCancel').disabled = false;
    $('#batchCancel').textContent = tr('取消', 'Cancel');
    $('#batchClose').classList.add('hidden');

    var entries = [], usedNames = new Set(), ok = 0, fail = 0, cancelled = false;

    var chain = Promise.resolve();
    items.forEach(function (wp, i) {
      chain = chain.then(function () {
        if (state.batchCancelled) { cancelled = true; return; }
        batchSetNow('(' + (i + 1) + '/' + items.length + ') ' + wp.title);
        return ensureAnalyzed(wp).catch(function () {}).then(function () {
          if (wp.status !== 'ready') throw new Error(wp.error || tr('解析失败', 'Analysis failed'));
          var cand = currentCand(wp);
          if (!cand) throw new Error(tr('没有可导出的图像', 'No images to export.'));
          return ensureView(wp, cand).then(function (view) {
            return convertView(view, fmt).then(function (out) {
              return out.blob.arrayBuffer().then(function (ab) {
                var bytes = new Uint8Array(ab);
                var prefix = wp.type === 'scene' || wp.type === 'video' ? wp.filePrefix : wp.folderName;
                var nm = safeFileName(prefix, 40) + '_' + safeFileName(wp.title, 50) + '_' + view.width + 'x' + view.height + '.' + out.ext;
                var finalName = nm, n = 2;
                while (usedNames.has(finalName.toLowerCase())) { finalName = nm.replace(/(\.[a-z0-9]+)$/i, '_' + n + '$1'); n++; }
                usedNames.add(finalName.toLowerCase());
                entries.push({ name: finalName, bytes: bytes });
                ok++;
                batchLog('ok', '✓ ' + wp.title + ' · ' + view.width + '×' + view.height + ' · ' + fmtBytes(bytes.length));
              });
            });
          });
        }).catch(function (err) {
          fail++;
          batchLog('err', '✗ ' + wp.title + tr('：', ': ') + ((err && err.message) || err));
        }).then(function () {
          batchSetProgress((i + 1) / items.length);
          return sleep(0);
        });
      });
    });

    chain.then(function () {
      batchSetNow(tr('正在打包 ZIP…', 'Creating ZIP…'));
      var zip = null;
      if (entries.length) {
        zip = core.buildZip(entries);
        var ts = timestamp();
        downloadBlob(new Blob([zip], { type: 'application/zip' }), tr('WE静态图_', 'WE_images_') + entries.length + tr('张_', '_') + ts + '.zip');
        batchLog('ok', tr('ZIP：', 'ZIP: ') + entries.length + tr(' 张 · ', ' · ') + fmtBytes(zip.length));
      } else {
        batchLog('skip', tr('没有成功导出的图像', 'No images exported.'));
      }
      batchSetProgress(1);
      batchSetNow(cancelled ? tr('已取消，已打包完成的部分', 'Cancelled. Completed images retained.') : (entries.length ? tr('ZIP 已开始下载', 'ZIP download started') : tr('没有可导出的图像', 'No images to export.')));
      $('#batchSpin').classList.add('hidden');
      $('#batchCancel').classList.add('hidden');
      $('#batchClose').classList.remove('hidden');
      $('#batchTitle').querySelector('span').textContent = cancelled ? tr('已取消', 'Cancelled') : tr('导出完成', 'Export complete');
      $('#batchDesc').textContent = tr('成功 ', 'Exported: ') + ok + tr(' 张', '') + (fail ? tr('，失败 ', ', failed: ') + fail + tr(' 张', '') : '') + (zip ? tr('，ZIP ', ', ZIP ') + fmtBytes(zip.length) : '') + tr('。', '. ') + (cancelled ? tr('其余已跳过。', 'Remaining items skipped.') : '');
      state.batchRunning = false;
      updateStats();
      if (ok) toast('success', tr('已导出 ', 'Exported ') + ok + tr(' 张，ZIP 已开始下载', ' images. ZIP download started.'));
    });
  }

  // =========================================================================
  // 演示
  // =========================================================================
  function loadDemo() {
    var btn = $('#btnDemo'), btn2 = $('#btnDemo2');
    var orig = Array.from(btn.childNodes);
    btn.disabled = true; btn2.disabled = true;
    $('#language').disabled = true;
    btn.innerHTML = '<span class="mini-spinner"></span>' + tr(' 生成中…', 'Generating…');
    demo.buildDemoFiles().then(function (files) {
      return ingestFiles(files, true);
    }).catch(function (err) {
      toast('error', tr('演示壁纸生成失败：', 'Demo generation failed: ') + ((err && err.message) || err));
    }).then(function () {
      btn.disabled = false; btn2.disabled = false;
      btn.replaceChildren(...orig);
      $('#language').disabled = false;
    });
  }

  // =========================================================================
  // 事件绑定
  // =========================================================================
  function bind() {
    $('#btnAbout').addEventListener('click', () => $('#about').showModal());
    const language = $('#language');
    language.value = document.documentElement.lang;
    language.addEventListener('change', () => {
      window.setLanguage(language.value);
      renderList();
      renderDetail();
    });
    var folderInput = $('#folderInput'), fileInput = $('#fileInput');
    function pickFolder() { folderInput.value = ''; folderInput.click(); }
    function pickFiles() { fileInput.value = ''; fileInput.click(); }
    $('#btnPickFolder').addEventListener('click', pickFolder);
    $('#btnPickFolder2').addEventListener('click', function (e) { e.stopPropagation(); pickFolder(); });
    $('#btnPickFiles').addEventListener('click', pickFiles);
    $('#btnDemo').addEventListener('click', loadDemo);
    $('#btnDemo2').addEventListener('click', function (e) { e.stopPropagation(); loadDemo(); });
    $('#heroDrop').addEventListener('click', function (e) { if (!e.target.closest('button')) pickFolder(); });

    folderInput.addEventListener('change', function () {
      var items = Array.prototype.map.call(folderInput.files || [], function (f) {
        return { file: f, relPath: f.webkitRelativePath || f.name };
      });
      if (items.length) ingestFiles(items);
    });
    fileInput.addEventListener('change', function () {
      var items = Array.prototype.map.call(fileInput.files || [], function (f) { return { file: f, relPath: f.name }; });
      if (items.length) ingestFiles(items);
    });

    // 拖放
    var dragDepth = 0;
    window.addEventListener('dragenter', function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth++;
      $('#dropOverlay').classList.add('show');
    });
    window.addEventListener('dragover', function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    });
    window.addEventListener('dragleave', function (e) {
      if (!hasFiles(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) $('#dropOverlay').classList.remove('show');
    });
    window.addEventListener('drop', function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth = 0;
      $('#dropOverlay').classList.remove('show');
      collectDrop(e.dataTransfer).then(function (items) {
        if (items.length) ingestFiles(items); else toast('info', tr('没有读取到文件', 'No files read.'));
      });
    });

    // 列表
    $('#wpList').addEventListener('click', function (e) {
      var chk = e.target.closest('.wp-check');
      if (chk) {
        e.stopPropagation();
        var wp = state.wallpapers.find(function (w) { return w.id === chk.dataset.check; });
        if (wp) { wp.excluded = !wp.excluded; updateRow(wp); updateStats(); }
        return;
      }
      var row = e.target.closest('.wp-item');
      if (row) selectWallpaper(row.dataset.id);
    });

    // 过滤
    $('#filterChips').addEventListener('click', function (e) {
      var chip = e.target.closest('.chip');
      if (!chip) return;
      state.filter = chip.dataset.filter;
      $$('#filterChips .chip').forEach(function (c) { c.classList.toggle('active', c === chip); });
      renderList();
    });

    $('#batchFormat').addEventListener('change', function () { state.batchFormat = this.value; });
    $('#btnBatch').addEventListener('click', startBatchExport);
    $('#batchCancel').addEventListener('click', function () {
      state.batchCancelled = true;
      this.disabled = true;
      this.textContent = tr('正在停止…', 'Stopping…');
    });
    $('#batchClose').addEventListener('click', function () { $('#batchModal').classList.add('hidden'); });

    // 详情区事件委托
    $('#detail').addEventListener('click', function (e) {
      var wp = selectedWp(); if (!wp) return;
      if (e.target.closest('#btnExportPng')) { exportCurrent('png'); return; }
      if (e.target.closest('#btnExportJpg')) { exportCurrent('jpg'); return; }
      if (e.target.closest('#btnExportAllCands')) { exportAllCandidates(wp); return; }
      var tile = e.target.closest('.cand');
      if (tile) { selectCandidateByIndex(wp, Number(tile.dataset.candIdx)); return; }
      var qb = e.target.closest('.quick button');
      if (qb) {
        var rt = wp.videoRuntime; if (!rt || !rt.duration) return;
        wp.frameTime = clamp(Number(qb.dataset.pct) * rt.duration, 0, Math.max(0, rt.duration - 0.03));
        var range = $('#frameRange'); if (range) range.value = wp.frameTime.toFixed(2);
        updateVideoBarLabelsOnly(wp);
        clearTimeout(frameDebounce);
        frameDebounce = setTimeout(function () { captureAtTime(wp); }, 30);
        return;
      }
    });
    $('#detail').addEventListener('change', function (e) {
      if (e.target && e.target.id === 'chkShowAll') {
        state.showAll = e.target.checked;
        var wp = selectedWp(); if (wp) renderDetail();
      }
    });
    $('#detail').addEventListener('input', function (e) {
      if (e.target && e.target.id === 'frameRange') {
        var wp = selectedWp(); if (!wp) return;
        wp.frameTime = Number(e.target.value);
        updateVideoBarLabelsOnly(wp);
        clearTimeout(frameDebounce);
        frameDebounce = setTimeout(function () { captureAtTime(wp); }, 240);
      }
    });
    $('#detail').addEventListener('change', function (e) {
      if (e.target && e.target.id === 'frameRange') {
        var wp = selectedWp(); if (!wp) return;
        wp.frameTime = Number(e.target.value);
        clearTimeout(frameDebounce);
        captureAtTime(wp);
      }
    });

    // 键盘：左右方向键切换壁纸
    window.addEventListener('keydown', function (e) {
      if ($('#about').open) return;
      if (e.target && /input|select|textarea/i.test(e.target.tagName)) return;
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      var list = filteredWallpapers(); if (list.length < 2) return;
      var idx = list.findIndex(function (w) { return w.id === state.selectedId; });
      if (idx < 0) return;
      var next = list[clamp(idx + (e.key === 'ArrowDown' ? 1 : -1), 0, list.length - 1)];
      if (next && next.id !== state.selectedId) { e.preventDefault(); selectWallpaper(next.id); }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();

  // 暴露给自动化测试
  window.__WE = {
    state: state,
    ingestFiles: ingestFiles,
    loadDemo: loadDemo,
    selectWallpaper: selectWallpaper,
    selectCandidateByIndex: selectCandidateByIndex,
    exportCurrent: exportCurrent,
    startBatchExport: startBatchExport,
    ensureAnalyzed: ensureAnalyzed,
    currentCand: currentCand,
    convertView: convertView,
    ensureView: ensureView
  };
})();
