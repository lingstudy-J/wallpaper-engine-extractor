/*
 * WE 静态图提取器 · Windows 桌面版（Electron 主进程）
 * 渲染进程只加载打包进来的单文件 HTML（app/WE静态图提取器.html），无 Node 权限、无网络请求。
 */
const { app, BrowserWindow, Menu, dialog, shell, session } = require('electron');
const path = require('path');
const fs = require('fs');

let english = false;
const tr = (zh, en) => english ? en : zh;
const APP_TITLE = 'WE 静态图提取器';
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
    const title = tr(APP_TITLE, 'WE Static Extractor');
    const template = [
      {
        label: tr('文件', 'File'),
        submenu: [
          {
            label: tr('打开壁纸目录（431960）…', 'Open wallpaper folder (431960)…'),
            accelerator: 'CmdOrCtrl+O',
            click: () => { if (win) win.webContents.executeJavaScript("(function(){var b=document.querySelector('#btnPickFolder'); if(b) b.click();})()").catch(() => {}); }
          },
          { type: 'separator' },
          { label: tr('退出', 'Quit'), accelerator: 'Alt+F4', role: 'quit' }
        ]
      },
      {
        label: tr('编辑', 'Edit'),
        submenu: [
          { label: tr('撤销', 'Undo'), role: 'undo' }, { label: tr('重做', 'Redo'), role: 'redo' }, { type: 'separator' },
          { label: tr('剪切', 'Cut'), role: 'cut' }, { label: tr('复制', 'Copy'), role: 'copy' }, { label: tr('粘贴', 'Paste'), role: 'paste' },
          { label: tr('全选', 'Select all'), role: 'selectAll' }
        ]
      },
      {
        label: tr('视图', 'View'),
        submenu: [
          { label: tr('重新加载', 'Reload'), accelerator: 'CmdOrCtrl+R', role: 'reload' },
          { type: 'separator' },
          { label: tr('放大', 'Zoom in'), accelerator: 'CmdOrCtrl+=', role: 'zoomIn' },
          { label: tr('缩小', 'Zoom out'), accelerator: 'CmdOrCtrl+-', role: 'zoomOut' },
          { label: tr('实际大小', 'Actual size'), accelerator: 'CmdOrCtrl+0', role: 'resetZoom' },
          { type: 'separator' },
          { label: tr('全屏', 'Full screen'), accelerator: 'F11', role: 'togglefullscreen' },
          { label: tr('开发者工具', 'Developer tools'), accelerator: 'F12', role: 'toggleDevTools' }
        ]
      },
      {
        label: tr('帮助', 'Help'),
        submenu: [
          {
            label: tr('使用说明', 'User guide'),
            click: () => {
              const p = path.join(__dirname, '使用说明.txt');
              if (!english && fs.existsSync(p)) shell.openPath(p);
              else dialog.showMessageBox(win, { type: 'info', title: tr('使用说明', 'User guide'), message: tr('点击右上角「选择壁纸文件夹」，选择 Steam 的壁纸目录：\n...\\Steam\\steamapps\\workshop\\content\\431960', 'Choose Open folder and select steamapps/workshop/content/431960. Select a wallpaper, then export PNG or JPG.') });
            }
          },
          {
            label: tr('关于 ', 'About ') + title,
            click: () => {
              win.webContents.executeJavaScript("document.getElementById('btnAbout').click()")
                .catch(error => console.error('Cannot open About', error));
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
    // The packaged page sets its title on startup and on each language change.
    win.on('page-title-updated', (_, title) => {
      if (title !== APP_TITLE && title !== 'WE Static Extractor') return;
      english = title === 'WE Static Extractor';
      buildMenu();
    });
    win.loadFile(pageFile);

    // 外链一律用系统浏览器打开，窗口本身不跳转
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    win.webContents.on('will-navigate', (e, url) => {
      if (!url.startsWith('file://')) {
        e.preventDefault();
        if (/^https?:\/\//i.test(url) || url === 'mailto:sir.lingstudy@gmail.com') {
          shell.openExternal(url).catch(error => console.error('Cannot open link', error));
        }
      }
    });

    // 导出：默认弹出系统「另存为」对话框；设置环境变量 WE_DL_DIR 时直接保存到该目录（自动化测试用）
    session.defaultSession.on('will-download', (e, item) => {
      const name = item.getFilename() || tr('导出文件', 'Export');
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
      const filters = ext === '.zip' ? [{ name: tr('ZIP 压缩包', 'ZIP archive'), extensions: ['zip'] }]
        : (ext === '.jpg' || ext === '.jpeg') ? [{ name: tr('JPEG 图片', 'JPEG image'), extensions: ['jpg', 'jpeg'] }]
          : [{ name: tr('PNG 图片', 'PNG image'), extensions: ['png'] }];
      try {
        item.setSaveDialogOptions({ title: tr('保存导出文件', 'Save export'), buttonLabel: tr('保存', 'Save'), filters });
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
