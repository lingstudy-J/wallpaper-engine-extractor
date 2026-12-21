/*
 * WERender — 按 scene.json 把场景壁纸的可见图层合成为一张完整静态图
 *
 * 复刻 Wallpaper Engine 场景渲染中「静态默认视图」的部分：
 *   - 正交投影（general.orthogonalprojection 决定输出分辨率；世界坐标原点在视图左下角，x 向右、y 向上）
 *   - 对象层级：origin / angles(z, 弧度) / scale 沿 parent 链逐级合成
 *   - 可见性：visible 为 false 的对象及其子对象不绘制
 *   - 图层顺序：scene.json objects 数组顺序即从后到前
 *   - 对齐方式 alignment（center/top/bottom/left/right/topleft/...）
 *   - 对象 alpha / color（RGB 乘色，含 brightness）与材质 blending（translucent/normal/additive）
 *   - 图像图层：材质 pass[0] 贴图按四边形绘制
 *   - 文本图层：font 着色器语义，内嵌字体（FontFace）或系统/内置字体回退；支持脚本（update() 生成时钟/日期/自定义文本）
 *   - 纯色图层：models/util/solidlayer*.json（flat 着色器，无贴图）
 *   - 骨骼网格图层（puppet/.mdl）：解析 MDLV 模型，按网格块 flags 查属性表得出顶点 stride 与 UV 偏移（常见 48/80/84 字节）与 u16 索引，按静止姿态三角网格采样贴图
 *   - 跳过粒子、后处理/分组工具层、精灵图集（SPRITESHEET）、提示/公告层与着色器特效（着色器效果）
 *
 * 依赖 WECore（Node 下通过 require('./core.js') 注入）
 */
(function (root, factory) {
  if (typeof module === 'object' && typeof module.exports === 'object') {
    module.exports = factory(require('./core.js'));
  } else {
    root.WERender = factory(root.WECore);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (core) {
  'use strict';
  const tr = globalThis.WEText || ((zh) => zh);

  // ---------------------------------------------------------------------------
  // 字段解析：scene.json 里很多字段可能是 { value: ... } / { user:..., value:... } / { script:..., value:... }
  // ---------------------------------------------------------------------------
  function unwrap(v, def) {
    if (v === undefined || v === null) return def;
    if (typeof v === 'object') {
      if (Array.isArray(v)) return v;
      if (Object.prototype.hasOwnProperty.call(v, 'value')) return unwrap(v.value, def);
      return def;
    }
    return v;
  }

  function parseNums(v, n, def) {
    v = unwrap(v, null);
    if (v === null || v === undefined) return def;
    var arr;
    if (Array.isArray(v)) arr = v.map(Number);
    else if (typeof v === 'number') arr = [v];
    else if (typeof v === 'string') {
      var s = v.trim();
      if (!s) return def;
      arr = s.split(/\s+/).map(Number);
    } else return def;
    if (!arr.length) return def;
    for (var i = 0; i < arr.length; i++) if (!isFinite(arr[i])) return def;
    var out = [];
    for (var j = 0; j < n; j++) out.push(j < arr.length ? arr[j] : (def[j] !== undefined ? def[j] : 0));
    return out;
  }

  function parseColor(v, def) {
    var a = parseNums(v, 3, null);
    if (!a) return def || [1, 1, 1];
    return a;
  }

  function clamp01(x) { return x < 0 ? 0 : (x > 1 ? 1 : x); }

  // 提示框 / 公告 / 赞助类叠加层：WE 里通常几秒后自动消失，不属于画面本体
  var RE_NOTICE = /提示框|提示|公告|弹窗|notice|prompt|warning|popup|sponsor|赞助|二维码/i;

  function baseName(p) { return String(p || '').replace(/\\/g, '/').split('/').pop(); }
  function dirName(p) {
    var s = String(p || '').replace(/\\/g, '/');
    var i = s.lastIndexOf('/');
    return i < 0 ? '' : s.slice(0, i);
  }
  function normalizePath(p) { return String(p || '').replace(/\\/g, '/').replace(/^\.?\//, ''); }

  // 对齐方式 → 图层中心相对 origin 的偏移（局部屏幕方向：x 向右、y 向下；origin 语义按 y 向上的世界坐标理解）
  function alignOffset(align, w, h) {
    var a = String(align || 'center').toLowerCase().replace(/[\s_-]/g, '');
    switch (a) {
      case 'top': return [0, h / 2];
      case 'bottom': return [0, -h / 2];
      case 'left': return [w / 2, 0];
      case 'right': return [-w / 2, 0];
      case 'topleft': return [w / 2, h / 2];
      case 'topright': return [-w / 2, h / 2];
      case 'bottomleft': return [w / 2, -h / 2];
      case 'bottomright': return [-w / 2, -h / 2];
      default: return [0, 0];
    }
  }

  // ---------------------------------------------------------------------------
  // 骨骼网格（puppet）MDLV 解析
  //   文件头（REA 反编译 wallpaper64.exe 的模型加载函数确认）：9 字节标记 "MDLV00xx\0"
  //     → u32×3 → 材质路径(0 结尾) → 28 字节 → 网格块
  //   网格块：[flags u32][vertexBytes u32][顶点...][indexBytes u32][u16 索引...]
  //   顶点 stride 不固定：由 flags 位掩码决定启用了哪些顶点属性，各属性字节数见
  //   MDLV_ATTR_SIZES / MDLV_ATTR_MASKS（取自 wallpaper64.exe 的 DAT_1405d4e20 / DAT_1405d4f70）。
  //   常见组合：flags 0x0180000f → 80 字节（uv@72）、0x0181000e → 84（uv@76）、0x0000000f → 48（uv@40）。
  //   位置为相对图层中心的图层坐标（x 右、y 上）。
  // ---------------------------------------------------------------------------
  // 28 个顶点属性槽位：[字节数], [启用标志位]
  var MDLV_ATTR_SIZES = [12, 16, 12, 12, 16, 16, 16, 8, 8, 12, 16, 8, 12, 16, 8, 12, 16, 8, 12, 16, 8, 12, 16, 8, 12, 16, 16, 4];
  var MDLV_ATTR_MASKS = [0x1, 0x10000, 0x2000000, 0x2, 0x4, 0x800000, 0x1000000, 0x4000000, 0x8, 0x10, 0x20, 0x40, 0x80, 0x100, 0x200, 0x400, 0x800, 0x1000, 0x2000, 0x4000, 0x20000, 0x40000, 0x80000, 0x100000, 0x200000, 0x400000, 0x8000, 0x8000000];
  var MDLV_ATTR_UV = 8; // 槽位 8（标志 0x8）为 UV
  // 由网格块 flags 推出顶点布局；没有 UV 或布局不合理时返回 null
  function mdlvLayout(flags) {
    if (!flags) return null;
    var off = 0, uvOff = -1;
    for (var i = 0; i < MDLV_ATTR_SIZES.length; i++) {
      if (MDLV_ATTR_MASKS[i] & flags) {
        if (i === MDLV_ATTR_UV) uvOff = off;
        off += MDLV_ATTR_SIZES[i];
      }
    }
    if (uvOff < 0 || off < 12 || off > 256) return null;
    return { stride: off, uvOff: uvOff };
  }

  function parsePuppetMdl(u8) {
    if (!u8) return null;
    var b = core.toU8 ? core.toU8(u8) : u8;
    if (!b || b.length < 64) return null;
    var marker = '';
    for (var m = 0; m < 9 && m < b.length; m++) marker += String.fromCharCode(b[m]);
    // 任意 MDLV 版本（已知 0021 / 0023 / 0026）；网格块靠 flags + 校验定位，不依赖版本布局
    if (!/^MDLV\d{4}/.test(marker)) return null;
    var dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    function f32(o) { return dv.getFloat32(o, true); }

    // MDLS 块起点（骨骼/蒙皮信息），网格块一定在其之前
    var mdls = b.length;
    for (var o = 9; o + 4 <= b.length; o++) {
      if (b[o] === 0x4D && b[o + 1] === 0x44 && b[o + 2] === 0x4C && b[o + 3] === 0x53) { mdls = o; break; }
    }

    function validate(hdr, stride, uvOff) {
      if (hdr < 9 || hdr + 12 > mdls) return null;
      var vb = dv.getUint32(hdr + 4, true);
      if (!vb || vb % stride !== 0) return null;
      var vOff = hdr + 8;
      if (vOff + vb + 4 > mdls) return null;
      var vc = vb / stride;
      if (vc < 3 || vc > 300000) return null;
      var ib = dv.getUint32(vOff + vb, true);
      if (!ib || ib % 6 !== 0) return null;
      var iOff = vOff + vb + 4;
      if (iOff + ib > mdls) return null;
      // 采样校验顶点
      var step = vc > 4000 ? Math.floor(vc / 2000) : 1;
      var checked = 0;
      for (var i = 0; i < vc; i += step) {
        var vo = vOff + i * stride;
        var x = f32(vo), y = f32(vo + 4), u = f32(vo + uvOff), v = f32(vo + uvOff + 4);
        if (!isFinite(x) || !isFinite(y) || !isFinite(u) || !isFinite(v)) return null;
        if (Math.abs(x) > 1e6 || Math.abs(y) > 1e6) return null;
        if (u < -0.5 || u > 1.5 || v < -0.5 || v > 1.5) return null;
        checked++;
      }
      if (!checked) return null;
      // 校验索引
      var ic = ib / 2;
      for (var k = 0; k < ic; k++) {
        if (dv.getUint16(iOff + k * 2, true) >= vc) return null;
      }
      return { hdr: hdr, stride: stride, uvOff: uvOff, vb: vb, vOff: vOff, ib: ib, iOff: iOff, vc: vc, ic: ic };
    }

    // 候选布局：先按 flags 查属性表，再退回三种已知固定 stride
    function tryHeader(hdr) {
      if (hdr < 9 || hdr + 12 > mdls) return null;
      var lay = mdlvLayout(dv.getUint32(hdr, true));
      if (lay) {
        var r = validate(hdr, lay.stride, lay.uvOff);
        if (r) return r;
      }
      var fixed = [[80, 72], [84, 76], [48, 40]];
      for (var i = 0; i < fixed.length; i++) {
        r = validate(hdr, fixed[i][0], fixed[i][1]);
        if (r) return r;
      }
      return null;
    }

    var found = null;
    // 1) 首选推算位置：材质路径 0 结尾之后 28 字节（路径位于 9 字节标记 + u32×3 之后）
    var strStart = 21, z = strStart;
    while (z < b.length && z < strStart + 512 && b[z] !== 0) z++;
    var guess = z + 1 + 28;
    found = tryHeader(guess);
    // 2) 回退：从 40 开始逐个字节扫描（带校验，避免误命中）
    if (!found) {
      for (var off = 40; off + 12 < mdls && !found; off++) {
        var vb2 = dv.getUint32(off + 4, true);
        if (!vb2 || vb2 > mdls - off - 12) continue;
        found = tryHeader(off);
      }
    }
    if (!found) return null;

    var vc = found.vc, ic = found.ic, stride = found.stride, uvOff = found.uvOff;
    var pos = new Float32Array(vc * 2);
    var uv = new Float32Array(vc * 2);
    for (var vi = 0; vi < vc; vi++) {
      var vo2 = found.vOff + vi * stride;
      pos[vi * 2] = f32(vo2); pos[vi * 2 + 1] = f32(vo2 + 4);
      uv[vi * 2] = f32(vo2 + uvOff); uv[vi * 2 + 1] = f32(vo2 + uvOff + 4);
    }
    var idx = new Uint16Array(ic);
    for (var ii = 0; ii < ic; ii++) idx[ii] = dv.getUint16(found.iOff + ii * 2, true);
    return { positions: pos, uvs: uv, indices: idx, vertexCount: vc, indexCount: ic, triangleCount: ic / 3, stride: stride, version: marker.slice(0, 8) };
  }

  // ---------------------------------------------------------------------------
  // 文本脚本：受限沙箱里执行 update(value)
  //   scene.json 的 text.script 是 ES module 风格（export var scriptProperties = createScriptProperties()...）
  // ---------------------------------------------------------------------------
  function makeVec(x, y, z) {
    var v = {
      x: x || 0, y: y || 0, z: z || 0,
      add: function (o) { return makeVec(v.x + (o && o.x || 0), v.y + (o && o.y || 0), v.z + (o && o.z || 0)); },
      subtract: function (o) { return makeVec(v.x - (o && o.x || 0), v.y - (o && o.y || 0), v.z - (o && o.z || 0)); },
      multiply: function (s) { var k = (typeof s === 'number') ? s : (s && s.x || 0); return makeVec(v.x * k, v.y * k, v.z * k); },
      copy: function () { return makeVec(v.x, v.y, v.z); },
      toString: function () { return v.x + ' ' + v.y + ' ' + v.z; }
    };
    return v;
  }

  function makeScriptProps(sceneProps) {
    var defaults = {};
    var builder = {};
    ['addCheckbox', 'addText', 'addSlider', 'addColor', 'addCombo', 'addFile', 'addDirectory', 'addImage', 'addVec2', 'addVec3', 'addVec4', 'addAlignment', 'addSound', 'addTexture', 'addProperty', 'addTimer'].forEach(function (fn) {
      builder[fn] = function (cfg) {
        cfg = cfg || {};
        if (cfg.name && !Object.prototype.hasOwnProperty.call(defaults, cfg.name)) {
          if (Object.prototype.hasOwnProperty.call(cfg, 'value')) defaults[cfg.name] = cfg.value;
          else if (Array.isArray(cfg.options) && cfg.options.length) defaults[cfg.name] = cfg.options[0].value;
          else defaults[cfg.name] = undefined;
        }
        return builder;
      };
    });
    builder.finish = function () {
      var out = {};
      Object.keys(defaults).forEach(function (k) { out[k] = defaults[k]; });
      var sp = sceneProps || {};
      Object.keys(sp).forEach(function (k) {
        var v = sp[k];
        if (v && typeof v === 'object' && Object.prototype.hasOwnProperty.call(v, 'value')) out[k] = v.value;
        else out[k] = v;
      });
      return out;
    };
    return builder;
  }

  function runTextScript(spec, L, nowMs) {
    if (!spec || typeof spec.script !== 'string' || !spec.script) return null;
    var code = spec.script.replace(/\bexport\s+(?=(var|let|const|function|class)\b)/g, '');
    var props = spec.scriptproperties || spec.props || {};
    var now = (typeof nowMs === 'number') ? nowMs : Date.now();

    function SDate() {
      if (!(this instanceof SDate)) return new Date(now).toString();
      if (arguments.length === 0) return new Date(now);
      if (arguments.length === 1) return new Date(arguments[0]);
      return new Date(arguments[0], arguments[1], arguments[2] || 1, arguments[3] || 0, arguments[4] || 0, arguments[5] || 0, arguments[6] || 0);
    }
    SDate.now = function () { return now; };
    SDate.parse = Date.parse;
    SDate.UTC = Date.UTC;
    SDate.prototype = Date.prototype;

    var initial = (spec.value === undefined || spec.value === null) ? '' : String(spec.value);
    var tl = {
      text: initial,
      origin: makeVec(L.x, L.y, 0),
      originalOrigin: makeVec(L.x, L.y, 0),
      scale: makeVec(L.sx, L.sy, 1),
      angles: makeVec(0, 0, L.rot || 0),
      color: makeVec(L.color ? L.color[0] : 1, L.color ? L.color[1] : 1, L.color ? L.color[2] : 1),
      alpha: L.alpha === undefined ? 1 : L.alpha,
      visible: true,
      brightness: L.brightness === undefined ? 1 : L.brightness
    };
    var shared = {};
    var cursor = { x: 0, y: 0, leftDown: false, rightDown: false, worldPosition: makeVec(0, 0, 0) };
    var storage = { get: function () { return null; }, set: function () {}, remove: function () {} };
    var engine = {
      userProperties: {},
      runtime: 0, frametime: 1 / 60, fps: 60,
      registerAudioBuffers: function () {}, registerMediaStatus: function () {},
      registerMediaPropertiesListener: function () {}, registerMediaThumbnailListener: function () {},
      registerMediaPlaybackListener: function () {}, registerAudioListener: function () {}
    };
    function createScriptProperties() { return makeScriptProps(props); }

    try {
      var factory = new Function(
        'createScriptProperties', 'shared', 'thisLayer', 'engine', 'localStorage', 'thisScene', 'cursor', 'Date',
        'window', 'document', 'self', 'top', 'parent', 'frames', 'fetch', 'XMLHttpRequest', 'WebSocket', 'Worker',
        'EventSource', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'requestAnimationFrame',
        'location', 'navigator', 'postMessage', 'alert', 'confirm', 'prompt', 'open', 'indexedDB', 'caches',
        'importScripts', 'BroadcastChannel',
        '"use strict";' + code + '\n;return { update: (typeof update === "function") ? update : null };'
      );
      var api = factory(createScriptProperties, shared, tl, engine, storage, {}, cursor, SDate,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined);
      if (!api || !api.update) return null;
      var before = tl.text;
      var ret = api.update.call(tl, before);
      if (typeof ret === 'string') return ret;
      if (typeof tl.text === 'string' && tl.text !== before) return tl.text;
      return null;
    } catch (err) {
      return null;
    }
  }

  function resolveText(L, nowMs) {
    var spec = L.text || {};
    var initial = (spec.value === undefined || spec.value === null) ? '' : String(spec.value);
    if (spec.script) {
      var r = runTextScript(spec, L, nowMs);
      if (typeof r === 'string') return r;
    }
    return initial;
  }

  // ---------------------------------------------------------------------------
  // 字体：内嵌字体（pkg 内 fonts/...）→ FontFace；systemfont_* / WE 内置字体 → 系统字体回退栈
  // ---------------------------------------------------------------------------
  var TEXT_EM_PER_PT = 4.5;   // 场景像素 / 磅（WE 文本 pointsize 到字号的换算，实测约 4.4~4.7，随字体略有差异）
  var TEXT_FALLBACK = '"Segoe UI", "Microsoft YaHei", "PingFang SC", "Helvetica Neue", Arial, sans-serif';

  function systemFontFamily(fontPath) {
    var key = String(fontPath || '').replace(/^systemfont_/i, '').toLowerCase();
    var map = {
      arial: 'Arial', consolas: 'Consolas', comicsans: '"Comic Sans MS"', couriernew: '"Courier New"',
      timesnewroman: '"Times New Roman"', verdana: 'Verdana', tahoma: 'Tahoma', georgia: 'Georgia',
      impact: 'Impact', segoeui: '"Segoe UI"', calibri: 'Calibri', trebuchet: '"Trebuchet MS"',
      lucidaconsole: '"Lucida Console"', microsoftyahei: '"Microsoft YaHei"', simhei: 'SimHei', simsun: 'SimSun',
      kaiti: 'KaiTi', fangsong: 'FangSong', system: 'system-ui', palatinolinotype: '"Palatino Linotype"'
    };
    if (map[key]) return map[key] + ', ' + TEXT_FALLBACK;
    return '"' + key + '", ' + TEXT_FALLBACK;
  }

  function builtinFontFamily(fontPath) {
    var base = baseName(fontPath).toLowerCase();
    if (/robotomono|8bit|monofur|segment7|cursedtimer|kust|opensticks|vcr|mono|console|courier|fixedsys/.test(base)) {
      return '"Consolas", "Courier New", monospace';
    }
    if (/atami|quicksand|notosans|comicsans|segoe/.test(base)) {
      return '"Trebuchet MS", "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif';
    }
    if (/alcubierre|anurati|blackout|lazer|summer85|spincycle/.test(base)) {
      return '"Segoe UI", "Arial", sans-serif';
    }
    if (/[^\x00-\x7f]/.test(base)) {
      return '"Microsoft YaHei", "PingFang SC", "SimHei", sans-serif';
    }
    return TEXT_FALLBACK;
  }

  // ---------------------------------------------------------------------------
  // 生成渲染计划（纯数据，可在 Node 中测试）
  //   jsonMap:        { 路径 → 已解析 JSON }（scene.json / models/* / materials/*）
  //   entryByLower:   { 小写路径 → pkg 条目 }（用于确认贴图/模型/字体存在）
  //   opts.mdlBytes:  { 小写路径 → Uint8Array }（puppet 网格数据；缺省时骨骼网格层退回小面积四边形/跳过）
  // 返回 plan 或 null
  // ---------------------------------------------------------------------------
  // Only inspect script-backed text. Static dates, layer names and elapsed-time
  // counters (e.g. FPS using getTime) are not evidence of a calendar widget.
  function isClockText(layer) {
    if (layer.kind !== 'text' || !layer.text.script) return false;
    const code = layer.text.script.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
    return /\bnew\s+Date\s*\(\s*(?:Date\.now\(\s*\)\s*)?\)/.test(code) &&
      /\.(?:get(?:UTC)?(?:Hours|Minutes|Seconds|Day|Date|Month|FullYear)|toLocale(?:Date|Time)?String|toTimeString|toDateString)\s*\(/.test(code);
  }

  // Some widgets expose their dial and emoticon as independent controls.
  // Require both an explicit binding and a shared dial with multiple clock
  // labels. A ring texture or nearby ordinary text alone must never qualify.
  function clockOverlays(layers, byId) {
    const clocks = layers.filter(isClockText);
    const excluded = new Set(clocks);
    if (clocks.length < 2) return excluded;
    function boundTo(layer, key) {
      const seen = new Set();
      for (let o = byId[layer.objId]; o && !seen.has(o); o = byId[o.parent]) {
        seen.add(o);
        const user = o.visible && o.visible.user;
        if (user === key || (user && user.name === key)) return true;
        if (o.parent == null) break;
      }
      return false;
    }
    for (const ring of layers) {
      if (ring.kind !== 'image' || ring.align !== 'center' || !/^ring$/i.test(ring.name) ||
          !boundTo(ring, 'ring')) continue;
      const rx = Math.abs(ring.w * ring.sx) / 2, ry = Math.abs(ring.h * ring.sy) / 2;
      if (!rx || !ry) continue;
      const inside = l => ((l.x - ring.x) / rx) ** 2 + ((l.y - ring.y) / ry) ** 2 <= 1;
      if (clocks.filter(inside).length < 2) continue;
      excluded.add(ring);
      for (const l of layers) {
        if (l.kind === 'text' && inside(l) && boundTo(l, 'emoticons')) excluded.add(l);
      }
    }
    return excluded;
  }

  function buildScenePlan(jsonMap, entryByLower, opts) {
    if (!jsonMap) return null;
    opts = opts || {};
    var mdlBytes = opts.mdlBytes || {};
    // 骨骼网格（puppet）图层缺少 MDL 数据时的回退：小面积部件（手、眼睛等）按四边形近似；阈值 = 图层显示面积 / 视图面积
    var puppetMaxRatio = opts.puppetMaxRatio === undefined ? 0.12 : opts.puppetMaxRatio;
    var jm = {};
    Object.keys(jsonMap).forEach(function (k) { jm[k.toLowerCase()] = jsonMap[k]; });
    var scene = jm['scene.json'] || null;
    if (!scene || typeof scene !== 'object' || !Array.isArray(scene.objects)) return null;

    var general = scene.general || {};
    var ortho = general.orthogonalprojection || {};
    var W = Math.round(Number(ortho.width) || 0);
    var H = Math.round(Number(ortho.height) || 0);
    if (!(W > 0 && H > 0)) { W = 1920; H = 1080; }
    var zoom = Number(unwrap(general.zoom, 1));
    if (!(zoom > 0) || !isFinite(zoom)) zoom = 1;
    var cam = parseNums(unwrap(scene.camera && scene.camera.center, ''), 3, [0, 0, 0]);
    var clearColor = parseColor(unwrap(general.clearcolor, '0 0 0'), [0, 0, 0]);
    var clearEnabled = unwrap(general.clearenabled, true) !== false;

    var objects = scene.objects;
    var byId = {};
    objects.forEach(function (o) { if (o && o.id !== undefined) byId[o.id] = o; });

    var worldMemo = {};
    function worldOf(o, stack) {
      if (worldMemo[o.id]) return worldMemo[o.id];
      var selfVis = unwrap(o.visible, true) !== false;
      var org = parseNums(unwrap(o.origin, ''), 3, [0, 0, 0]);
      var scl = parseNums(unwrap(o.scale, ''), 3, [1, 1, 1]);
      var ang = parseNums(unwrap(o.angles, ''), 3, [0, 0, 0]);
      if (scl[0] === 0 && scl[1] === 0) scl = [1, 1, 1];
      // angles 为弧度（z 轴旋转）
      var res = { x: org[0], y: org[1], rot: ang[2] || 0, sx: scl[0], sy: scl[1], vis: selfVis };
      var p = (o.parent !== undefined && o.parent !== null) ? byId[o.parent] : null;
      if (p && p !== o && stack.indexOf(p.id) < 0) {
        var pw = worldOf(p, stack.concat([o.id]));
        var c = Math.cos(pw.rot), s = Math.sin(pw.rot);
        var lx = pw.sx * org[0], ly = pw.sy * org[1];
        res.x = pw.x + lx * c - ly * s;
        res.y = pw.y + lx * s + ly * c;
        res.rot = pw.rot + (ang[2] || 0);
        res.sx = pw.sx * scl[0];
        res.sy = pw.sy * scl[1];
        res.vis = selfVis && pw.vis;
      }
      worldMemo[o.id] = res;
      return res;
    }

    function collectFx(o, stats) {
      var fx = [];
      if (Array.isArray(o.effects)) {
        o.effects.forEach(function (e) {
          if (!e || !e.file) return;
          if (unwrap(e.visible, true) === false) return;
          var nm = baseName(dirName(e.file)) || baseName(e.file);
          if (fx.indexOf(nm) === -1) fx.push(nm);
        });
      }
      if (fx.length) stats.fxLayers++;
      return fx;
    }

    function layerAlpha(o) {
      var a = Number(unwrap(o.alpha, 1));
      if (!isFinite(a)) a = 1;
      return clamp01(a);
    }
    function layerColor(o, brightness) {
      var c = parseColor(unwrap(o.color, '1 1 1'), [1, 1, 1]);
      var b = Number(brightness);
      if (!isFinite(b) || b === 1) return c;
      return [clamp01(c[0] * b), clamp01(c[1] * b), clamp01(c[2] * b)];
    }

    var layers = [];
    var stats = {
      images: 0, hidden: 0, sprites: 0, puppets: 0, puppetQuads: 0, puppetFailed: 0, notice: 0,
      util: 0, solid: 0, solidFx: 0, text: 0, textScripted: 0, particle: 0, effect: 0, skipped: 0, missingTex: 0, fxLayers: 0
    };

    for (var i = 0; i < objects.length; i++) {
      var o = objects[i];
      if (!o || typeof o !== 'object') continue;
      if (o.particle) { stats.particle++; continue; }

      // ---------------- 文本图层 ----------------
      if (o.text !== undefined) {
        var tw = worldOf(o, []);
        if (!tw.vis) { stats.hidden++; continue; }
        if (RE_NOTICE.test(String(o.name || ''))) { stats.notice++; continue; }
        var tAlpha = layerAlpha(o);
        var tBright = Number(unwrap(o.brightness, 1));
        if (!isFinite(tBright) || tBright <= 0) tBright = 1;
        var tColor = layerColor(o, tBright);
        var tSize = parseNums(unwrap(o.size, ''), 2, [0, 0]);
        var tPad = Number(unwrap(o.padding, 0)); if (!isFinite(tPad)) tPad = 0;
        var tSpec;
        if (typeof o.text === 'string') tSpec = { value: o.text };
        else if (o.text && typeof o.text === 'object') {
          tSpec = {
            value: unwrap(o.text.value, ''),
            script: (typeof o.text.script === 'string') ? o.text.script : null,
            scriptproperties: o.text.scriptproperties || null
          };
        } else tSpec = { value: String(o.text) };
        if (tSpec.script) stats.textScripted++;
        var tFx = collectFx(o, stats);
        layers.push({
          kind: 'text',
          objId: o.id,
          name: String(o.name || '') || tr('文本', 'Text'),
          x: tw.x, y: tw.y, rot: tw.rot, sx: tw.sx, sy: tw.sy,
          alpha: tAlpha,
          color: tColor,
          brightness: tBright,
          blending: 'translucent',
          fx: tFx,
          font: String(unwrap(o.font, '') || ''),
          pointsize: Number(unwrap(o.pointsize, 16)) || 16,
          bw: tSize[0], bh: tSize[1],
          padding: tPad,
          halign: String(o.horizontalalign || 'center').toLowerCase(),
          valign: String(o.verticalalign || 'center').toLowerCase(),
          anchor: String(o.anchor || 'none').toLowerCase(),
          limitwidth: unwrap(o.limitwidth, false) === true,
          limitrows: unwrap(o.limitrows, false) === true,
          maxwidth: Number(unwrap(o.maxwidth, 0)) || 0,
          maxrows: Number(unwrap(o.maxrows, 0)) || 0,
          text: tSpec
        });
        stats.text++;
        continue;
      }

      if (!o.image || typeof o.image !== 'string') continue;
      var imgPath = normalizePath(o.image);
      var imgLower = imgPath.toLowerCase();

      // ---------------- 工具模型：纯色层可绘制，其余（分组/后处理/投影）跳过 ----------------
      // Instanced solid layers also back custom images and media thumbnails.
      // Only a plain white texture without a user override is a flat tint.
      const solidModel = jm[imgLower];
      const instance = o.instance;
      const flatInstance = solidModel && solidModel.solidlayer === true && solidModel.instanced === true &&
        instance && Array.isArray(instance.textures) && instance.textures.length === 1 &&
        instance.textures[0] === 'util/white' && !instance.usertextures?.length;
      if (flatInstance || imgLower.indexOf('models/util/') === 0) {
        var isSolid = flatInstance || /^models\/util\/solidlayer(_depthtest)?\.json$/.test(imgLower);
        if (!isSolid) { stats.util++; continue; }
        var sw = worldOf(o, []);
        if (!sw.vis) { stats.hidden++; continue; }
        if (RE_NOTICE.test(String(o.name || ''))) { stats.notice++; continue; }
        var sAlpha = layerAlpha(o);
        var sBright = Number(unwrap(o.brightness, 1));
        if (!isFinite(sBright) || sBright <= 0) sBright = 1;
        var sSize = parseNums(unwrap(o.size, ''), 2, [0, 0]);
        var slw = sSize[0] > 0 ? sSize[0] : W;
        var slh = sSize[1] > 0 ? sSize[1] : H;
        var soff = alignOffset(o.alignment, slw, slh);
        var sFx = collectFx(o, stats);
        // 带特效的纯色层（音频条、渐变滚动等）静态基色是整块纯色，直接绘制会遮住画面，跳过
        if (sFx.length) { stats.solidFx++; continue; }
        layers.push({
          kind: 'solid',
          objId: o.id,
          name: String(o.name || '') || tr('纯色层', 'Solid layer'),
          modelPath: imgPath,
          x: sw.x, y: sw.y, rot: sw.rot, sx: sw.sx, sy: sw.sy,
          w: slw, h: slh, offX: soff[0], offY: soff[1],
          align: o.alignment || 'center',
          alpha: sAlpha,
          color: layerColor(o, sBright),
          brightness: sBright,
          blending: 'translucent',
          fx: sFx
        });
        stats.solid++;
        continue;
      }
      if (imgLower.indexOf('models/') !== 0) { stats.skipped++; continue; }

      var w = worldOf(o, []);
      if (!w.vis) { stats.hidden++; continue; }

      var model = jm[imgLower] || null;
      if (!model || !model.material) { stats.skipped++; continue; }

      // 骨骼网格（puppet）图层：优先解析 MDLV 网格；解析不到时小面积按四边形近似、大面积跳过并记为失败
      var isPuppet = !!model.puppet;
      var mesh = null;
      var mdlPath = '';
      if (isPuppet) {
        mdlPath = typeof model.puppet === 'string' ? normalizePath(model.puppet) : '';
        var mdlEntry = mdlPath ? entryByLower[mdlPath.toLowerCase()] : null;
        var mdlData = mdlPath ? mdlBytes[mdlPath.toLowerCase()] : null;
        if (mdlData && mdlEntry) {
          try { mesh = parsePuppetMdl(mdlData); } catch (e) { mesh = null; }
        }
        if (!mesh) {
          var psz = parseNums(unwrap(o.size, ''), 2, [Number(model.width) || 0, Number(model.height) || 0]);
          var pw = psz[0] > 0 ? psz[0] : (Number(model.width) || 0), ph = psz[1] > 0 ? psz[1] : (Number(model.height) || 0);
          var pdisp = Math.abs(w.sx * pw * w.sy * ph);
          if (pdisp > 0 && pdisp <= W * H * puppetMaxRatio) { stats.puppetQuads++; }
          else { stats.puppetFailed++; continue; }
        }
      }
      var matPath = normalizePath(model.material);
      if (!/\.json$/i.test(matPath)) matPath += '.json';
      var mat = jm[matPath.toLowerCase()] || null;
      var pass = mat && mat.passes && mat.passes[0];
      if (!pass) { stats.skipped++; continue; }
      var shader = String(pass.shader || '');
      if (shader.indexOf('effects/') === 0) { stats.effect++; continue; }
      if (pass.combos && (pass.combos.SPRITESHEET || pass.combos.spritesheet)) { stats.sprites++; continue; }
      var texRef = pass.textures && pass.textures[0];
      if (!texRef || typeof texRef !== 'string') { stats.skipped++; continue; }
      var name = normalizePath(texRef).replace(/\.tex$/i, '');
      var entry = entryByLower[('materials/' + name + '.tex').toLowerCase()] || entryByLower[(name + '.tex').toLowerCase()] || null;
      if (!entry) { stats.missingTex++; continue; }

      if (RE_NOTICE.test(String(o.name || '') + ' ' + entry.path)) { stats.notice++; continue; }

      var sz = parseNums(unwrap(o.size, ''), 2, [0, 0]);
      var lw = sz[0] > 0 ? sz[0] : (Number(model.width) || 0);
      var lh = sz[1] > 0 ? sz[1] : (Number(model.height) || 0);
      if (isPuppet && mesh) {
        // 网格坐标以图层中心为原点、单位为图层 size 的像素；缺少 size 时用网格包围盒推断
        if (!(lw > 0 && lh > 0)) {
          var minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9;
          for (var pi = 0; pi < mesh.vertexCount; pi++) {
            var px = mesh.positions[pi * 2], py = mesh.positions[pi * 2 + 1];
            if (px < minx) minx = px; if (px > maxx) maxx = px;
            if (py < miny) miny = py; if (py > maxy) maxy = py;
          }
          lw = Math.max(Math.abs(minx), Math.abs(maxx)) * 2;
          lh = Math.max(Math.abs(miny), Math.abs(maxy)) * 2;
        }
      }
      var off = alignOffset(o.alignment, lw, lh);
      var alpha = layerAlpha(o);
      var bright = Number(unwrap(o.brightness, 1));
      if (!isFinite(bright) || bright <= 0) bright = 1;
      var color = layerColor(o, bright);
      var fx = collectFx(o, stats);

      var layer = {
        kind: mesh ? 'puppet' : 'image',
        objId: o.id,
        name: String(o.name || '') || baseName(imgPath),
        texPath: entry.path,
        modelPath: imgPath,
        materialPath: matPath,
        x: w.x, y: w.y, rot: w.rot, sx: w.sx, sy: w.sy,
        w: lw, h: lh,
        offX: off[0], offY: off[1],
        align: o.alignment || 'center',
        alpha: alpha,
        color: color,
        brightness: bright,
        blending: String(pass.blending || 'translucent'),
        shader: shader,
        fx: fx
      };
      if (mesh) {
        layer.mdlPath = mdlPath;
        layer.mesh = { positions: mesh.positions, uvs: mesh.uvs, indices: mesh.indices, vertexCount: mesh.vertexCount, triangleCount: mesh.triangleCount };
        stats.puppets++;
      }
      layers.push(layer);
    }

    stats.images = layers.length;
    // 过滤掉 alpha 为 0 或尺寸为 0 的图层
    var visibleLayers = layers.filter(function (L) {
      if (L.kind === 'text') return L.alpha > 0.002 && Math.abs(L.sx) > 1e-6 && Math.abs(L.sy) > 1e-6;
      if (L.kind === 'solid') return L.alpha > 0.002 && Math.abs(L.sx) > 1e-6 && Math.abs(L.sy) > 1e-6;
      return L.alpha > 0.002 && Math.abs(L.sx) > 1e-6 && Math.abs(L.sy) > 1e-6;
    });
    const excluded = clockOverlays(visibleLayers, byId);
    const drawable = visibleLayers.filter(layer => !excluded.has(layer));
    stats.clockOverlays = excluded.size;
    stats.drawable = drawable.length;
    // Keep scene transforms and projection when removing a clock leaves only the artwork.
    const singleArtwork = excluded.size > 0 && drawable.length === 1 &&
      ['image', 'puppet'].includes(drawable[0].kind);
    // 存在无法解析的骨骼网格大图层时合成会缺件，不提供合成图
    var available = (drawable.length >= 2 || singleArtwork) && stats.puppetFailed === 0 && W >= 64 && H >= 64;

    return {
      ok: true,
      available: available,
      width: W,
      height: H,
      zoom: zoom,
      camX: cam[0],
      camY: cam[1],
      clear: { enabled: clearEnabled, color: clearColor },
      layers: drawable,
      allLayerCount: layers.length,
      stats: stats
    };
  }

  // ---------------------------------------------------------------------------
  // 浏览器端合成渲染
  //   plan: buildScenePlan 的结果
  //   readFile(path) → Promise<Uint8Array>（贴图 .tex / 骨骼网格 .mdl / 字体 ttf|otf）
  //   opts.onProgress(done, total, layerName)
  //   opts.now: 脚本里 new Date() 使用的固定时间戳（缺省取当前时间）
  // ---------------------------------------------------------------------------
  function cssRgb(c, a) {
    var r = Math.round(clamp01(c[0]) * 255), g = Math.round(clamp01(c[1]) * 255), b = Math.round(clamp01(c[2]) * 255);
    return 'rgba(' + r + ',' + g + ',' + b + ',' + (a === undefined ? 1 : a) + ')';
  }
  function isWhite(c) { return c[0] > 0.998 && c[1] > 0.998 && c[2] > 0.998; }
  function sleep0() { return new Promise(function (r) { setTimeout(r, 0); }); }

  function decodeTexSource(bytes) {
    var tex = core.parseTex(bytes);
    var dec = core.decodeTexPrimary(tex);
    if (dec.kind === 'rgba') {
      var w = dec.width, h = dec.height;
      if (dec.rgba.length !== w * h * 4) throw new Error(tr('解码后的像素长度异常', 'Invalid decoded pixel count'));
      var cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      var c2 = cv.getContext('2d');
      var u8c = dec.rgba instanceof Uint8ClampedArray ? dec.rgba : new Uint8ClampedArray(dec.rgba.buffer, dec.rgba.byteOffset, dec.rgba.byteLength);
      c2.putImageData(new ImageData(u8c, w, h), 0, 0);
      return Promise.resolve({ el: cv, w: w, h: h, release: null });
    }
    if (dec.kind === 'imagefile') {
      var blob = new Blob([dec.bytes], { type: dec.mime || 'image/png' });
      return createImageBitmap(blob).then(function (bmp) {
        return { el: bmp, w: dec.width || bmp.width, h: dec.height || bmp.height, release: function () { try { bmp.close(); } catch (e) {} } };
      });
    }
    if (dec.kind === 'mp4') {
      // 视频贴图（场景里的动态图层）：取视频起始处的一帧作为静态画面
      var vurl = URL.createObjectURL(new Blob([dec.bytes], { type: dec.mime || 'video/mp4' }));
      return new Promise(function (resolve, reject) {
        var v = document.createElement('video');
        v.muted = true; v.preload = 'auto'; v.playsInline = true;
        var done = false;
        var timer = setTimeout(function () { finish(new Error(tr('视频贴图帧解码超时', 'Video texture timed out'))); }, 20000);
        function finish(err) {
          if (done) return; done = true;
          clearTimeout(timer);
          if (err) { try { URL.revokeObjectURL(vurl); } catch (e) {} reject(err); return; }
          try {
            var w = v.videoWidth || dec.width, h = v.videoHeight || dec.height;
            var cv = document.createElement('canvas');
            cv.width = w; cv.height = h;
            cv.getContext('2d').drawImage(v, 0, 0, w, h);
            try { URL.revokeObjectURL(vurl); } catch (e) {}
            resolve({ el: cv, w: w, h: h, release: null });
          } catch (e) { try { URL.revokeObjectURL(vurl); } catch (e2) {} reject(e); }
        }
        v.onloadeddata = function () {
          try {
            var d = v.duration;
            var t = (d && isFinite(d) && d > 0.2) ? Math.min(0.04, d * 0.1) : 0;
            if (t > 0) v.currentTime = t; else finish();
          } catch (e) { finish(); }
        };
        v.onseeked = function () { finish(); };
        v.onerror = function () { finish(new Error(tr('视频贴图帧解码失败', 'Video texture decoding failed'))); };
        v.src = vurl;
      });
    }
    return Promise.reject(new Error(tr('该图层贴图类型不支持合成：', 'Unsupported layer texture: ') + (dec.kind || 'unknown')));
  }

  function tintSource(src, color) {
    var cv = document.createElement('canvas');
    cv.width = src.w; cv.height = src.h;
    var c = cv.getContext('2d');
    c.drawImage(src.el, 0, 0, src.w, src.h);
    c.globalCompositeOperation = 'multiply';
    c.fillStyle = cssRgb(color, 1);
    c.fillRect(0, 0, src.w, src.h);
    c.globalCompositeOperation = 'destination-in';
    c.drawImage(src.el, 0, 0, src.w, src.h);
    return cv;
  }

  // 图层局部变换：平移到屏幕位置 → 旋转（世界角度为弧度、逆时针为正，屏幕 y 向下需取反）→ 缩放
  function withLayerTransform(ctx, L, plan, fn) {
    var zoom = plan.zoom || 1;
    // WE 场景世界坐标：原点在正交视图左下角，x 向右、y 向上；屏幕 y 向下需翻转
    var scrX = plan.width / 2 + (L.x - plan.width / 2) * zoom;
    var scrY = plan.height / 2 - (L.y - plan.height / 2) * zoom;
    ctx.save();
    ctx.globalAlpha = L.alpha;
    ctx.globalCompositeOperation = L.blending === 'additive' ? 'lighter' : 'source-over';
    ctx.translate(scrX, scrY);
    ctx.rotate(-L.rot);
    ctx.scale(L.sx * zoom, L.sy * zoom);
    fn();
    ctx.restore();
  }

  function drawImageLayer(ctx, L, src, plan) {
    var w = L.w > 0 ? L.w : src.w;
    var h = L.h > 0 ? L.h : src.h;
    var offX = L.offX, offY = L.offY;
    if (!(L.w > 0 && L.h > 0)) {
      var a = alignOffset(L.align, w, h);
      offX = a[0]; offY = a[1];
    }
    var img = src.el;
    if (!isWhite(L.color)) img = tintSource(src, L.color);
    withLayerTransform(ctx, L, plan, function () {
      ctx.drawImage(img, offX - w / 2, offY - h / 2, w, h);
    });
  }

  function drawSolidLayer(ctx, L, plan) {
    var w = L.w > 0 ? L.w : plan.width;
    var h = L.h > 0 ? L.h : plan.height;
    withLayerTransform(ctx, L, plan, function () {
      ctx.fillStyle = cssRgb(L.color, 1);
      ctx.fillRect(L.offX - w / 2, L.offY - h / 2, w, h);
    });
  }

  // ---- 文本布局与绘制 ----
  function wrapTextLines(str, L, ctx) {
    var raw = String(str).replace(/\r\n?/g, '\n').split('\n');
    var maxW = 0;
    if (L.limitwidth) {
      var mw = Number(L.maxwidth) || 0;
      var bw = (L.bw > 0) ? Math.max(0, L.bw - 2 * (L.padding || 0)) : 0;
      maxW = (mw > 0 && bw > 0) ? Math.min(mw, bw) : (mw > 0 ? mw : bw);
    }
    var out = [];
    if (!(maxW > 0)) out = raw.slice();
    else {
      raw.forEach(function (line) {
        if (!line || ctx.measureText(line).width <= maxW) { out.push(line); return; }
        var tokens = line.split(/(\s+)/).filter(function (t) { return t !== ''; });
        var cur = '';
        function pushChars(tok) {
          for (var i = 0; i < tok.length; i++) {
            var ch = tok.charAt(i);
            if (cur && ctx.measureText(cur + ch).width > maxW) { out.push(cur); cur = ch; }
            else cur += ch;
          }
        }
        tokens.forEach(function (tok) {
          if (/^\s+$/.test(tok)) { if (cur) cur += tok; return; }
          if (cur && ctx.measureText(cur + tok).width > maxW) { out.push(cur.replace(/\s+$/, '')); cur = ''; }
          if (ctx.measureText(tok).width > maxW) pushChars(tok); else cur += tok;
        });
        out.push(cur.replace(/\s+$/, ''));
      });
    }
    if (L.limitrows && L.maxrows > 0 && out.length > L.maxrows) out = out.slice(0, L.maxrows);
    return out;
  }

  function drawTextLayer(ctx, L, plan, family, nowMs) {
    var str = resolveText(L, nowMs);
    if (str === null || str === undefined) return;
    str = String(str);
    if (!str.length) return;
    var em = Math.max(1, (Number(L.pointsize) || 16) * TEXT_EM_PER_PT);
    var offX = 0, offY = 0;
    // 文本以 origin 为锚点：水平对齐决定文本块左/中/右贴 origin，垂直对齐决定上/中/下贴 origin
    withLayerTransform(ctx, L, plan, function () {
      ctx.font = em + 'px ' + family;
      ctx.fillStyle = cssRgb(L.color, 1);
      ctx.textBaseline = 'alphabetic';
      var lines = wrapTextLines(str, L, ctx);
      if (!lines.length) return;
      var m = ctx.measureText('Hg');
      var asc = m.fontBoundingBoxAscent, desc = m.fontBoundingBoxDescent;
      if (!(asc > 0)) asc = em * 0.82;
      if (!(desc >= 0)) desc = em * 0.24;
      var lineH = asc + desc;
      var blockH = lines.length * lineH;
      var top = 0;
      if (L.valign === 'bottom') top = -blockH;
      else if (L.valign === 'center') top = -blockH / 2;
      ctx.textAlign = (L.halign === 'left' || L.halign === 'right') ? L.halign : 'center';
      for (var i = 0; i < lines.length; i++) {
        ctx.fillText(lines[i], offX, top + i * lineH + asc + offY);
      }
    });
  }

  // ---- 骨骼网格渲染：WebGL 离屏画布（三角网格 + UV 采样），失败时退回 Canvas2D 逐三角形仿射 ----
  var MESH_VS = 'attribute vec2 aPos; attribute vec2 aUV; varying vec2 vUV; uniform vec2 uHalf; void main(){ vUV = aUV; gl_Position = vec4(aPos / uHalf, 0.0, 1.0); }';
  var MESH_FS = 'precision mediump float; varying vec2 vUV; uniform sampler2D uTex; uniform vec3 uTint; void main(){ vec4 c = texture2D(uTex, vUV); gl_FragColor = vec4(c.rgb * uTint, c.a); }';

  function compileShader(gl, type, src) {
    var sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) { gl.deleteShader(sh); return null; }
    return sh;
  }

  function renderMeshCanvasWebGL(mesh, src, L, cw, ch) {
    var cv = document.createElement('canvas');
    cv.width = cw; cv.height = ch;
    var gl = null;
    try {
      gl = cv.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: true, depth: false, stencil: false, preserveDrawingBuffer: false })
        || cv.getContext('experimental-webgl', { alpha: true, premultipliedAlpha: true });
    } catch (e) { gl = null; }
    if (!gl) return null;
    try {
      var vs = compileShader(gl, gl.VERTEX_SHADER, MESH_VS);
      var fs = compileShader(gl, gl.FRAGMENT_SHADER, MESH_FS);
      if (!vs || !fs) return null;
      var prog = gl.createProgram();
      gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
      gl.useProgram(prog);

      // 顶点交错缓冲：[x, y, u, v] × n
      var vc = mesh.vertexCount;
      var inter = new Float32Array(vc * 4);
      for (var i = 0; i < vc; i++) {
        inter[i * 4] = mesh.positions[i * 2];
        inter[i * 4 + 1] = mesh.positions[i * 2 + 1];
        inter[i * 4 + 2] = mesh.uvs[i * 2];
        inter[i * 4 + 3] = mesh.uvs[i * 2 + 1];
      }
      var vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, inter, gl.STATIC_DRAW);
      var aPos = gl.getAttribLocation(prog, 'aPos');
      var aUV = gl.getAttribLocation(prog, 'aUV');
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 16, 0);
      gl.enableVertexAttribArray(aUV);
      gl.vertexAttribPointer(aUV, 2, gl.FLOAT, false, 16, 8);
      var ibo = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);

      var tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src.el);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

      gl.viewport(0, 0, cw, ch);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform2f(gl.getUniformLocation(prog, 'uHalf'), L.w / 2, L.h / 2);
      gl.uniform3f(gl.getUniformLocation(prog, 'uTint'), L.color[0], L.color[1], L.color[2]);
      gl.uniform1i(gl.getUniformLocation(prog, 'uTex'), 0);
      gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_SHORT, 0);
      gl.flush();
      gl.finish();
      // 立即拷贝到 2D 画布，避免 WebGL 上下文数量上限与缓冲区回收问题
      var out = document.createElement('canvas');
      out.width = cw; out.height = ch;
      out.getContext('2d').drawImage(cv, 0, 0);
      var lose = gl.getExtension('WEBGL_lose_context');
      if (lose) { try { lose.loseContext(); } catch (e) {} }
      return out;
    } catch (e) {
      return null;
    }
  }

  function renderMeshCanvas2D(mesh, src, L, cw, ch) {
    var out = document.createElement('canvas');
    out.width = cw; out.height = ch;
    var c = out.getContext('2d');
    var sx = cw / L.w, sy = ch / L.h;
    var pos = mesh.positions, uvs = mesh.uvs, idx = mesh.indices;
    var texW = src.w, texH = src.h;
    // 贴图预乘颜色
    var tinted = null;
    if (!isWhite(L.color)) tinted = tintSource(src, L.color);
    var texEl = tinted || src.el;
    for (var t = 0; t < idx.length; t += 3) {
      var i0 = idx[t], i1 = idx[t + 1], i2 = idx[t + 2];
      var x0 = (pos[i0 * 2] + L.w / 2) * sx, y0 = (L.h / 2 - pos[i0 * 2 + 1]) * sy;
      var x1 = (pos[i1 * 2] + L.w / 2) * sx, y1 = (L.h / 2 - pos[i1 * 2 + 1]) * sy;
      var x2 = (pos[i2 * 2] + L.w / 2) * sx, y2 = (L.h / 2 - pos[i2 * 2 + 1]) * sy;
      var u0 = uvs[i0 * 2] * texW, v0 = uvs[i0 * 2 + 1] * texH;
      var u1 = uvs[i1 * 2] * texW, v1 = uvs[i1 * 2 + 1] * texH;
      var u2 = uvs[i2 * 2] * texW, v2 = uvs[i2 * 2 + 1] * texH;
      var den = (u1 - u0) * (v2 - v0) - (u2 - u0) * (v1 - v0);
      if (Math.abs(den) < 1e-9) continue;
      // 仿射：纹理像素 (u,v) → 画布 (x,y)
      var a = ((x1 - x0) * (v2 - v0) - (x2 - x0) * (v1 - v0)) / den;
      var b = ((x2 - x0) * (u1 - u0) - (x1 - x0) * (u2 - u0)) / den;
      var cc = ((y1 - y0) * (v2 - v0) - (y2 - y0) * (v1 - v0)) / den;
      var d = ((y2 - y0) * (u1 - u0) - (y1 - y0) * (u2 - u0)) / den;
      var e = x0 - a * u0 - b * v0;
      var f = y0 - cc * u0 - d * v0;
      // 轻微外扩避免三角形间缝隙
      var mx = (x0 + x1 + x2) / 3, my = (y0 + y1 + y2) / 3, ex = 1.02;
      var px0 = mx + (x0 - mx) * ex, py0 = my + (y0 - my) * ex;
      var px1 = mx + (x1 - mx) * ex, py1 = my + (y1 - my) * ex;
      var px2 = mx + (x2 - mx) * ex, py2 = my + (y2 - my) * ex;
      c.save();
      c.beginPath(); c.moveTo(px0, py0); c.lineTo(px1, py1); c.lineTo(px2, py2); c.closePath(); c.clip();
      c.setTransform(a, cc, b, d, e, f);
      c.drawImage(texEl, 0, 0);
      c.restore();
    }
    return out;
  }

  function renderMeshCanvas(mesh, src, L) {
    var lw = L.w > 0 ? L.w : src.w;
    var lh = L.h > 0 ? L.h : src.h;
    var maxSide = 4096;
    var scale = Math.min(1, maxSide / Math.max(lw, lh));
    var cw = Math.max(1, Math.round(lw * scale));
    var ch = Math.max(1, Math.round(lh * scale));
    var out = renderMeshCanvasWebGL(mesh, src, L, cw, ch);
    if (!out) out = renderMeshCanvas2D(mesh, src, L, cw, ch);
    return out;
  }

  function renderPlan(plan, readFile, opts) {
    opts = opts || {};
    if (typeof document === 'undefined') return Promise.reject(new Error(tr('当前环境不支持 Canvas 渲染', 'Canvas unavailable')));
    if (!plan || !plan.layers || !plan.layers.length) return Promise.reject(new Error(tr('没有可合成的图层', 'No layers to combine')));
    if (typeof readFile !== 'function') return Promise.reject(new Error(tr('缺少文件读取函数', 'Missing file reader')));
    var W = plan.width, H = plan.height;
    var canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    var ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (plan.clear && plan.clear.enabled) {
      ctx.fillStyle = cssRgb(plan.clear.color, 1);
      ctx.fillRect(0, 0, W, H);
    }
    var layers = plan.layers, total = layers.length, done = 0, failed = 0;
    var failedLayers = [];
    var t0 = Date.now();
    var nowMs = (typeof opts.now === 'number') ? opts.now : Date.now();
    var fontCache = {};
    var fontSeq = 0;

    function resolveFontFamily(fontPath) {
      var key = String(fontPath || '');
      if (!key) return Promise.resolve(TEXT_FALLBACK);
      if (fontCache[key]) return fontCache[key];
      var p;
      if (/^systemfont_/i.test(key)) p = Promise.resolve(systemFontFamily(key));
      else {
        p = Promise.resolve().then(function () { return readFile(key); }).then(function (bytes) {
          if (!bytes || bytes.length < 256) return builtinFontFamily(key);
          var fam = 'WE_Font_' + (fontSeq++);
          var ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
          try {
            var ff = new FontFace(fam, ab);
            return ff.load().then(function (loaded) {
              document.fonts.add(loaded);
              return '"' + fam + '", ' + TEXT_FALLBACK;
            }, function () { return builtinFontFamily(key); });
          } catch (e) { return builtinFontFamily(key); }
        }, function () { return builtinFontFamily(key); });
      }
      fontCache[key] = p;
      return p;
    }

    function renderPuppetLayer(L) {
      return Promise.all([
        readFile(L.mdlPath),
        readFile(L.texPath).then(decodeTexSource)
      ]).then(function (res) {
        var mesh = parsePuppetMdl(res[0]);
        if (!mesh) throw new Error(tr('骨骼网格解析失败', 'Could not parse skeletal mesh'));
        var src = res[1];
        try {
          var mc = renderMeshCanvas(mesh, src, L);
          withLayerTransform(ctx, L, plan, function () {
            ctx.drawImage(mc, L.offX - L.w / 2, L.offY - L.h / 2, L.w, L.h);
          });
        } finally {
          if (src.release) src.release();
        }
      });
    }

    if (opts.onProgress) opts.onProgress(0, total, layers[0].name);
    var chain = Promise.resolve();
    layers.forEach(function (L, idx) {
      chain = chain.then(function () {
        var job;
        if (L.kind === 'solid') {
          job = Promise.resolve().then(function () { drawSolidLayer(ctx, L, plan); });
        } else if (L.kind === 'text') {
          job = resolveFontFamily(L.font).then(function (family) { drawTextLayer(ctx, L, plan, family, nowMs); });
        } else if (L.kind === 'puppet') {
          job = renderPuppetLayer(L);
        } else {
          job = readFile(L.texPath).then(decodeTexSource).then(function (src) {
            try { drawImageLayer(ctx, L, src, plan); }
            finally { if (src.release) src.release(); }
          });
        }
        return job.catch(function (err) {
          failed++;
          failedLayers.push({ name: L.name, texPath: L.texPath || L.mdlPath || L.font || '', error: (err && err.message) || String(err) });
        }).then(function () {
          done++;
          if (opts.onProgress) opts.onProgress(done, total, (layers[idx + 1] || L).name);
          return sleep0();
        });
      });
    });
    return chain.then(function () {
      return new Promise(function (resolve, reject) {
        canvas.toBlob(function (b) {
          if (!b) { reject(new Error(tr('合成图编码失败', 'Composite encoding failed'))); return; }
          resolve({ blob: b, width: W, height: H, layers: total, drawn: total - failed, failed: failed, failedLayers: failedLayers, ms: Date.now() - t0 });
        }, 'image/png');
      });
    });
  }

  function describePlan(plan) {
    if (!plan) return '';
    var s = plan.stats || {};
    var parts = [];
    parts.push(tr('按 scene.json 合成 ', 'Combined ') + (s.drawable || plan.layers.length) + tr(' 个可见图层', ' visible layers'));
    var skip = [];
    if (s.particle) skip.push(tr('粒子 ', 'particles: ') + s.particle);
    if (s.util) skip.push(tr('后处理/分组层 ', 'post-processing/groups: ') + s.util);
    if (s.sprites) skip.push(tr('精灵图 ', 'sprites: ') + s.sprites);
    if (s.puppetFailed) skip.push(tr('骨骼网格图层 ', 'meshes: ') + s.puppetFailed);
    if (s.clockOverlays) skip.push(tr('时钟及配套图层 ', 'clock overlays: ') + s.clockOverlays);
    if (s.notice) skip.push(tr('提示/公告层 ', 'notices: ') + s.notice);
    if (s.fxLayers) skip.push(tr('着色器特效 ', 'shader effects: ') + s.fxLayers + tr(' 层', ' layers'));
    return parts.join('') + tr('（', ' (') + plan.width + '×' + plan.height + tr(' 场景原始分辨率', ' native size') + (skip.length ? tr('；未渲染：', '; skipped: ') + skip.join(tr('、', ', ')) : '') + tr('）', ')');
  }

  return {
    buildScenePlan: buildScenePlan,
    renderPlan: renderPlan,
    describePlan: describePlan,
    alignOffset: alignOffset,
    unwrap: unwrap,
    parsePuppetMdl: parsePuppetMdl,
    runTextScript: runTextScript,
    resolveText: resolveText,
    TEXT_EM_PER_PT: TEXT_EM_PER_PT
  };
});
