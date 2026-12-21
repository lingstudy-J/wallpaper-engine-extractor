/*
 * WE 静态图提取器 · Windows 桌面版（Electron 主进程）
 * 渲染进程只加载打包进来的单文件 HTML（app/WE静态图提取器.html），无 Node 权限、无网络请求。
 */
const { app, BrowserWindow, Menu, dialog, shell, session } = require('electron');
const path = require('path');
const fs = require('fs');

const APP_TITLE = 'WE 静态图提取器';
const APP_VERSION = '1.0.0';
const APP_ID = 'com.westatic.extractor';

app.setAppUserModelId(APP_ID);
app.setName(APP_TITLE);

// 单实例：再次双击 exe 时激活已有窗口
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  let win = null;

  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });

  function buildMenu() {
    const template = [
      {
        label: '文件',
        submenu: [
          {
            label: '打开壁纸目录（431960）…',
            accelerator: 'CmdOrCtrl+O',
            click: () => { if (win) win.webContents.executeJavaScript("(function(){var b=document.querySelector('#btnPickFolder'); if(b) b.click();})()").catch(() => {}); }
          },
          { type: 'separator' },
          { label: '退出', accelerator: 'Alt+F4', role: 'quit' }
        ]
      },
      {
        label: '编辑',
        submenu: [
          { label: '撤销', role: 'undo' }, { label: '重做', role: 'redo' }, { type: 'separator' },
          { label: '剪切', role: 'cut' }, { label: '复制', role: 'copy' }, { label: '粘贴', role: 'paste' },
          { label: '全选', role: 'selectAll' }
        ]
      },
      {
        label: '视图',
        submenu: [
          { label: '重新加载', accelerator: 'CmdOrCtrl+R', role: 'reload' },
          { type: 'separator' },
          { label: '放大', accelerator: 'CmdOrCtrl+=', role: 'zoomIn' },
          { label: '缩小', accelerator: 'CmdOrCtrl+-', role: 'zoomOut' },
          { label: '实际大小', accelerator: 'CmdOrCtrl+0', role: 'resetZoom' },
          { type: 'separator' },
          { label: '全屏', accelerator: 'F11', role: 'togglefullscreen' },
          { label: '开发者工具', accelerator: 'F12', role: 'toggleDevTools' }
        ]
      },
      {
        label: '帮助',
        submenu: [
          {
            label: '使用说明',
            click: () => {
              const p = path.join(__dirname, '使用说明.txt');
              if (fs.existsSync(p)) shell.openPath(p);
              else dialog.showMessageBox(win, { type: 'info', title: '使用说明', message: '点击右上角「选择壁纸文件夹」，选择 Steam 的壁纸目录：\n...\\Steam\\steamapps\\workshop\\content\\431960' });
            }
          },
          {
            label: '关于 ' + APP_TITLE,
            click: () => {
              dialog.showMessageBox(win, {
                type: 'info', title: '关于 ' + APP_TITLE, message: APP_TITLE + ' ' + APP_VERSION,
                detail: '把 Wallpaper Engine 动态壁纸提取为原始分辨率的静态图片。\n场景壁纸按 scene.json 合成完整画面 / 提取原始贴图，视频壁纸抽帧，网页壁纸取主图。\n\n全程本地处理，不联网、不上传。'
              });
            }
          }
        ]
      }
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  }

  function createWindow() {
    const iconPath = path.join(__dirname, 'assets', 'icon.ico');
    win = new BrowserWindow({
      width: 1480,
      height: 940,
      minWidth: 1120,
      minHeight: 700,
      title: APP_TITLE,
      backgroundColor: '#f5f6f7',
      icon: fs.existsSync(iconPath) ? iconPath : undefined,
      show: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        backgroundThrottling: false
      }
    });
    win.once('ready-to-show', () => { win.show(); });
    win.on('closed', () => { win = null; });

    const pageFile = path.join(__dirname, 'app', 'WE静态图提取器.html');
    win.loadFile(pageFile);

    // 外链一律用系统浏览器打开，窗口本身不跳转
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    win.webContents.on('will-navigate', (e, url) => {
      if (!url.startsWith('file://')) { e.preventDefault(); if (/^https?:\/\//i.test(url)) shell.openExternal(url); }
    });

    // 导出：默认弹出系统「另存为」对话框；设置环境变量 WE_DL_DIR 时直接保存到该目录（自动化测试用）
    session.defaultSession.on('will-download', (e, item) => {
      const name = item.getFilename() || '导出文件';
      const dir = process.env.WE_DL_DIR;
      if (dir) {
        try {
          fs.mkdirSync(dir, { recursive: true });
          const ext = path.extname(name), base = path.basename(name, ext);
          let target = path.join(dir, name), n = 1;
          while (fs.existsSync(target)) { target = path.join(dir, base + '_' + (++n) + ext); }
          item.setSavePath(target);
        } catch (err) { /* 交给默认行为 */ }
        return;
      }
      // 页面用 blob: 下载，Electron 默认会把 blob URL 当成对话框标题，这里改成友好的标题与类型
      const ext = path.extname(name).toLowerCase();
      const filters = ext === '.zip' ? [{ name: 'ZIP 压缩包', extensions: ['zip'] }]
        : (ext === '.jpg' || ext === '.jpeg') ? [{ name: 'JPEG 图片', extensions: ['jpg', 'jpeg'] }]
          : [{ name: 'PNG 图片', extensions: ['png'] }];
      try {
        item.setSaveDialogOptions({ title: '保存导出文件', buttonLabel: '保存', filters });
      } catch (err) { /* 保持默认对话框 */ }
    });

    // 禁止页面内直接弹窗 / 权限请求
    session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(false));
  }

  app.whenReady().then(() => {
    buildMenu();
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });

  app.on('window-all-closed', () => { app.quit(); });
}
