// Capture only the original template. Imported titles, paths and artwork are user content.
(function () {
  'use strict';
  const labels = {
    '关于': 'About', '关闭': 'Close', '联系作者': 'Contact the author',
    '壁纸使用须知': 'Wallpaper usage',
    '从场景、视频和网页壁纸提取静态图片，文件在本地处理。': 'Extract still images from scenes, videos and web wallpapers. Files are processed locally.',
    '提取的壁纸仅限个人自用。请尊重原作者版权，禁止盗用 Wallpaper Engine 壁纸。未经壁纸原作者授权，禁止将提取的图片用于商业用途。': 'Extracted wallpapers are for personal use only. Respect the original creators and do not misappropriate Wallpaper Engine artwork. Commercial use of extracted images is prohibited without permission from the original wallpaper creator.',
    'MIT 许可仅适用于软件源码，不授予任何壁纸使用权。': 'The MIT license covers the source code only. It grants no rights to the artwork.',
    'WE 静态图提取器': 'WE Static Extractor',
    '选择 Wallpaper Engine 的壁纸文件夹（可一次识别其中全部壁纸）': 'Scan a Wallpaper Engine folder',
    '选择壁纸文件夹': 'Open folder',
    '选择一个或多个文件：scene.pkg / .tex / 视频 / 壁纸目录内文件': 'Open packages, textures, videos or images',
    '选择文件': 'Open files',
    '用内置生成的演示壁纸体验完整流程': 'Try the built-in samples',
    '演示': 'Demo',
    '张壁纸 ·': 'total ·',
    '张可导出 · 共': 'ready ·',
    '全部': 'All', '场景': 'Scene', '视频': 'Video', '网页': 'Web', '其他': 'Other',
    '尚未载入壁纸': 'No wallpapers loaded',
    '批量导出的图片格式': 'Batch image format',
    'PNG · 无损': 'PNG · Lossless', 'JPG · 高质量': 'JPG · High quality',
    '全部导出 ZIP（': 'Export ZIP (', '）': ')',
    '把 Wallpaper Engine 壁纸拖到这里': 'Drop your wallpapers here',
    '选择 Steam 的 431960 文件夹，或任意壁纸文件夹。': 'Choose the Steam 431960 folder or a single wallpaper folder.',
    '试用演示壁纸': 'Try demo', '通常在': 'Steam path',
    '松开即可导入': 'Drop to import',
    '壁纸文件夹、scene.pkg、.tex、视频、图片': 'Folders, scene.pkg, .tex, videos and images',
    '批量导出中': 'Batch export', '正在导出…': 'Exporting…', '准备中…': 'Preparing…',
    '取消': 'Cancel', '完成': 'Done'
  };
  const key = 'we.language';
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const bindings = [];
  function bind(node, property) {
    const original = node[property];
    const label = original.trim();
    if (Object.hasOwn(labels, label)) {
      bindings.push(() => { node[property] = window.WEText(original, original.replace(label, labels[label])); });
    }
  }
  while (walker.nextNode()) bind(walker.currentNode, 'nodeValue');
  document.querySelectorAll('[title]').forEach(el => bind(el, 'title'));
  window.WEText = (zh, en) => document.documentElement.lang === 'en' ? en : zh;
  function apply(lang) {
    document.documentElement.lang = lang;
    document.title = window.WEText('WE 静态图提取器', labels['WE 静态图提取器']);
    bindings.forEach(update => update());
  }
  window.setLanguage = lang => {
    apply(lang);
    try { localStorage.setItem(key, lang); }
    catch (error) { console.warn('Language preference could not be saved', error); }
  };
  let saved;
  try { saved = localStorage.getItem(key); }
  catch (error) { console.warn('Language preference unavailable', error); }
  apply(['en', 'zh-CN'].includes(saved) ? saved : (/^zh/i.test(navigator.language) ? 'zh-CN' : 'en'));
})();
