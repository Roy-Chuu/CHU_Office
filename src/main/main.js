'use strict';

const fs = require('fs');
const path = require('path');
const {
  app,
  BrowserWindow,
  Menu,
  dialog,
  ipcMain,
  clipboard,
  shell
} = require('electron');

const {
  detectLibreOffice,
  convertWithLibreOfficeToPdf,
  parseLegacyDoc,
  parseLegacyPpt
} = require('./legacyParsers');

const {
  loadSettings,
  saveSettings,
  checkForUpdates,
  downloadAndInstallUpdate
} = require('./updater');

const { runVisualTest, runManifestVisualTest, runPro6xVisualTest } = require('./visualTest');
const { getDefaultAppStatus, setDefaultApps } = require('./defaultApps');

const SUPPORTED_EXTS = [
  'hwp', 'hwpx',
  'pdf',
  'pptx', 'ppt',
  'docx', 'doc',
  'xlsx', 'xls', 'csv',
  'md', 'txt'
];

let mainWindow = null;
let rendererReady = false;
const pendingFiles = [];
const isSmokeTest = process.env.CHU_SMOKE_TEST === '1';
const visualTestDir = process.env.CHU_VISUAL_TEST_DIR || '';
const visualTestFixtures = process.env.CHU_VISUAL_TEST_FIXTURES || '';
const visualTestManifest = process.env.CHU_VISUAL_TEST_MANIFEST || '';
const pro6xTestDir = process.env.CHU_PRO6X_TEST_DIR || '';
const pro6xTestFixtures = process.env.CHU_PRO6X_TEST_FIXTURES || '';
const isVisualTest = Boolean(
  (visualTestDir && (visualTestFixtures || visualTestManifest)) ||
  (pro6xTestDir && pro6xTestFixtures)
);

function isSupportedFile(filePath) {
  if (!filePath || typeof filePath !== 'string') return false;
  const ext = path.extname(filePath).toLowerCase().replace(/^\./, '');
  return SUPPORTED_EXTS.includes(ext) && fs.existsSync(filePath);
}

function extractFilesFromArgv(argv) {
  const result = [];
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg || arg.startsWith('-')) continue;
    if (isSupportedFile(arg)) result.push(path.resolve(arg));
  }
  return result;
}

function enqueueOrSendFile(filePath) {
  if (!isSupportedFile(filePath)) return;
  const resolved = path.resolve(filePath);
  if (mainWindow && rendererReady && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('file:open-external', resolved);
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  } else {
    if (!pendingFiles.includes(resolved)) {
      pendingFiles.push(resolved);
    }
  }
}

// CRITICAL for macOS Finder "Open With" / double-click file association:
// Register open-file listener BEFORE app.whenReady()
app.on('open-file', (event, filePath) => {
  event.preventDefault();
  enqueueOrSendFile(filePath);
});

// Single-instance lock so opening additional files reuses the existing window
const gotLock = (isSmokeTest || isVisualTest) ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    const files = extractFilesFromArgv(argv);
    for (const f of files) enqueueOrSendFile(f);
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

// Queue any files passed via CLI args on launch
for (const f of extractFilesFromArgv(process.argv)) {
  if (!pendingFiles.includes(f)) pendingFiles.push(f);
}

function sendMenuAction(action) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('menu:action', action);
  }
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [];

  if (isMac) {
    template.push({
      label: app.name || 'CHU_Office',
      submenu: [
        { role: 'about', label: 'CHU_Office 정보' },
        { type: 'separator' },
        {
          label: '업데이트 확인...',
          click: () => sendMenuAction('check-updates')
        },
        {
          label: '기본 프로그램 설정...',
          click: () => sendMenuAction('open-default-apps')
        },
        {
          label: '설정...',
          accelerator: 'CmdOrCtrl+,',
          click: () => sendMenuAction('open-settings')
        },
        { type: 'separator' },
        { role: 'services', label: '서비스' },
        { type: 'separator' },
        { role: 'hide', label: 'CHU_Office 가리기' },
        { role: 'hideOthers', label: '기타 가리기' },
        { role: 'unhide', label: '모두 보기' },
        { type: 'separator' },
        { role: 'quit', label: 'CHU_Office 종료' }
      ]
    });
  }

  template.push({
    label: '파일',
    submenu: [
      {
        label: '파일 열기...',
        accelerator: 'CmdOrCtrl+O',
        click: () => sendMenuAction('open-file')
      },
      {
        label: 'Pro6x 투명 악보 변환기...',
        accelerator: 'CmdOrCtrl+Shift+P',
        click: () => sendMenuAction('open-pro6x')
      },
      {
        label: '현재 탭 닫기',
        accelerator: 'CmdOrCtrl+W',
        click: () => sendMenuAction('close-tab')
      },
      { type: 'separator' },
      {
        label: '전체 텍스트 복사',
        accelerator: 'CmdOrCtrl+Shift+C',
        click: () => sendMenuAction('copy-all')
      },
      ...(!isMac
        ? [
            { type: 'separator' },
            {
              label: '업데이트 확인...',
              click: () => sendMenuAction('check-updates')
            },
            {
              label: '기본 프로그램 설정...',
              click: () => sendMenuAction('open-default-apps')
            },
            {
              label: '설정...',
              accelerator: 'CmdOrCtrl+,',
              click: () => sendMenuAction('open-settings')
            },
            { type: 'separator' },
            { role: 'quit', label: '종료' }
          ]
        : [])
    ]
  });

  // Essential on macOS so Cmd+C / Cmd+A work in Electron renderers
  template.push({
    label: '편집',
    submenu: [
      { role: 'copy', label: '복사' },
      { role: 'paste', label: '붙여넣기' },
      { role: 'cut', label: '오려두기' },
      { role: 'selectAll', label: '모두 선택' }
    ]
  });

  template.push({
    label: '보기',
    submenu: [
      {
        label: '문서 내 찾기',
        accelerator: 'CmdOrCtrl+F',
        click: () => sendMenuAction('find')
      },
      { type: 'separator' },
      {
        label: '확대',
        accelerator: 'CmdOrCtrl+=',
        click: () => sendMenuAction('zoom-in')
      },
      {
        label: '축소',
        accelerator: 'CmdOrCtrl+-',
        click: () => sendMenuAction('zoom-out')
      },
      {
        label: '실제 크기',
        accelerator: 'CmdOrCtrl+0',
        click: () => sendMenuAction('zoom-reset')
      },
      { type: 'separator' },
      { role: 'togglefullscreen', label: '전체 화면 전환' },
      { role: 'toggleDevTools', label: '개발자 도구' }
    ]
  });

  template.push({
    label: '윈도우',
    submenu: [
      { role: 'minimize', label: '최소화' },
      { role: 'zoom', label: '확대/축소' }
    ]
  });

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

function scanPptFilesFromPaths(inputPaths, maxDepth = 3) {
  const found = [];
  const seen = new Set();

  function walk(targetPath, depth) {
    if (!targetPath || typeof targetPath !== 'string' || !fs.existsSync(targetPath)) return;
    let stat;
    try {
      stat = fs.statSync(targetPath);
    } catch (_e) {
      return;
    }

    if (stat.isFile()) {
      const base = path.basename(targetPath);
      if (base.startsWith('~$') || base.startsWith('._')) return;
      const ext = path.extname(base).toLowerCase();
      if (ext === '.pptx' || ext === '.ppt') {
        const resolved = path.resolve(targetPath);
        if (!seen.has(resolved)) {
          seen.add(resolved);
          found.push(resolved);
        }
      }
      return;
    }

    if (stat.isDirectory() && depth <= maxDepth) {
      let entries = [];
      try {
        entries = fs.readdirSync(targetPath);
      } catch (_e) {
        return;
      }
      for (const name of entries) {
        if (name.startsWith('.')) continue;
        walk(path.join(targetPath, name), depth + 1);
      }
    }
  }

  for (const p of Array.isArray(inputPaths) ? inputPaths : []) {
    walk(p, 0);
  }
  found.sort((a, b) => path.basename(a).localeCompare(path.basename(b), 'ko', { numeric: true }));
  return found;
}

function registerIpc() {
  ipcMain.handle('app:renderer-ready', () => {
    rendererReady = true;
    while (pendingFiles.length > 0) {
      const next = pendingFiles.shift();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('file:open-external', next);
      }
    }
    return true;
  });

  ipcMain.handle('app:get-info', async () => {
    const libreOfficePath = await detectLibreOffice();
    return {
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      libreOfficePath,
      settings: loadSettings(app),
      supportedExts: SUPPORTED_EXTS
    };
  });

  ipcMain.handle('settings:save', (_event, partial) => {
    return saveSettings(app, partial || {});
  });

  ipcMain.handle('dialog:open-files', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '문서 파일 열기',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '모든 지원 문서', extensions: SUPPORTED_EXTS },
        { name: '한글 문서 (HWP/HWPX)', extensions: ['hwp', 'hwpx'] },
        { name: 'PDF 문서', extensions: ['pdf'] },
        { name: '파워포인트 (PPTX/PPT)', extensions: ['pptx', 'ppt'] },
        { name: '워드 (DOCX/DOC)', extensions: ['docx', 'doc'] },
        { name: '엑셀/표 (XLSX/XLS/CSV)', extensions: ['xlsx', 'xls', 'csv'] },
        { name: '텍스트/마크다운 (MD/TXT)', extensions: ['md', 'txt'] },
        { name: '모든 파일', extensions: ['*'] }
      ]
    });
    if (res.canceled) return [];
    return res.filePaths;
  });

  ipcMain.handle('file:read', async (_event, filePath) => {
    if (!filePath || typeof filePath !== 'string') {
      throw new Error('유효하지 않은 파일 경로입니다.');
    }
    const stat = fs.statSync(filePath);
    const buf = fs.readFileSync(filePath);
    const ext = path.extname(filePath).toLowerCase().replace(/^\./, '');
    return {
      path: filePath,
      name: path.basename(filePath),
      ext,
      size: stat.size,
      bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength).slice()
    };
  });

  ipcMain.handle('file:parse-legacy-doc', async (_event, filePath) => {
    return parseLegacyDoc(filePath);
  });

  ipcMain.handle('file:parse-legacy-ppt', async (_event, filePath) => {
    return parseLegacyPpt(filePath);
  });

  ipcMain.handle('file:convert-libreoffice', async (_event, filePath) => {
    return convertWithLibreOfficeToPdf(filePath);
  });

  ipcMain.handle('find:start', (_event, query, options = {}) => {
    if (!mainWindow || mainWindow.isDestroyed()) return null;
    if (!query) {
      mainWindow.webContents.stopFindInPage('clearSelection');
      return null;
    }
    return mainWindow.webContents.findInPage(String(query), {
      forward: options.forward !== false,
      findNext: Boolean(options.findNext),
      matchCase: Boolean(options.matchCase)
    });
  });

  ipcMain.handle('find:stop', (_event, action = 'clearSelection') => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.stopFindInPage(action);
  });

  ipcMain.handle('updater:check', async (_event, repoOverride) => {
    return checkForUpdates(app, repoOverride);
  });

  ipcMain.handle('updater:install', async (event, asset) => {
    return downloadAndInstallUpdate(app, shell, asset, event.sender);
  });

  ipcMain.handle('shell:open-external', async (_event, url) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      await shell.openExternal(url);
    }
  });

  ipcMain.handle('clipboard:write-text', (_event, text) => {
    clipboard.writeText(String(text || ''));
    return true;
  });

  ipcMain.handle('default-apps:status', async () => {
    return getDefaultAppStatus();
  });

  ipcMain.handle('default-apps:apply', async (_event, exts) => {
    return setDefaultApps(exts);
  });

  ipcMain.handle('context-menu:show', (_event, payload = {}) => {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    const selectedText = typeof payload.selectedText === 'string' ? payload.selectedText : '';
    const hasSelection = Boolean(payload.hasSelection && selectedText);
    const menu = Menu.buildFromTemplate([
      {
        label: hasSelection ? `선택 영역 복사 (${selectedText.length.toLocaleString()}자)` : '복사',
        enabled: hasSelection,
        click: () => {
          if (selectedText) {
            clipboard.writeText(selectedText);
            sendMenuAction('notify-copied-selection');
          }
        }
      },
      {
        label: '전체 텍스트 복사',
        click: () => sendMenuAction('copy-all')
      }
    ]);
    menu.popup({ window: mainWindow });
    return true;
  });

  // Pro6x transparent sheet-music batch converter native file/folder IPC
  ipcMain.handle('pro6x:pick-files', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '변환할 PPT / PPTX 파일 선택 (여러 개 가능)',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'PowerPoint 파일 (PPTX/PPT)', extensions: ['pptx', 'ppt'] },
        { name: '모든 파일', extensions: ['*'] }
      ]
    });
    if (res.canceled) return [];
    return scanPptFilesFromPaths(res.filePaths);
  });

  ipcMain.handle('pro6x:pick-folder', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'PPT / PPTX 파일이 들어 있는 폴더 선택',
      properties: ['openDirectory']
    });
    if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
      return { canceled: true, folderPath: '', filePaths: [] };
    }
    const folderPath = res.filePaths[0];
    return {
      canceled: false,
      folderPath,
      filePaths: scanPptFilesFromPaths([folderPath])
    };
  });

  ipcMain.handle('pro6x:scan-paths', (_event, paths) => {
    return scanPptFilesFromPaths(paths);
  });

  ipcMain.handle('pro6x:choose-export-dir', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '변환된 .pro6x 파일을 저장할 폴더 선택',
      properties: ['openDirectory', 'createDirectory']
    });
    if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
      return { canceled: true, folderPath: '' };
    }
    return { canceled: false, folderPath: res.filePaths[0] };
  });

  ipcMain.handle('pro6x:write-in-dir', (_event, { folderPath, fileName, bytes }) => {
    if (!folderPath || !fileName || !bytes) {
      throw new Error('저장 경로 또는 파일 데이터가 올바르지 않습니다.');
    }
    const baseDir = path.resolve(folderPath);
    const safeName = path.basename(String(fileName));
    const dest = path.resolve(baseDir, safeName);
    if (!dest.startsWith(baseDir + path.sep) && dest !== baseDir) {
      throw new Error('허용되지 않은 저장 경로입니다.');
    }
    fs.mkdirSync(baseDir, { recursive: true });
    fs.writeFileSync(dest, Buffer.from(bytes));
    return { ok: true, savedPath: dest };
  });

  ipcMain.handle('pro6x:save-file', async (_event, { defaultName, bytes, ext }) => {
    const extension = String(ext || 'pro6x').replace(/^\./, '');
    const res = await dialog.showSaveDialog(mainWindow, {
      title: '파일 저장',
      defaultPath: defaultName || `output.${extension}`,
      filters: [{ name: `${extension.toUpperCase()} 파일`, extensions: [extension] }]
    });
    if (res.canceled || !res.filePath) {
      return { canceled: true, savedPath: '' };
    }
    fs.writeFileSync(res.filePath, Buffer.from(bytes));
    return { canceled: false, savedPath: res.filePath };
  });

  ipcMain.handle('pro6x:open-folder', async (_event, folderPath) => {
    if (folderPath && fs.existsSync(folderPath)) {
      await shell.openPath(folderPath);
      return true;
    }
    return false;
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    title: 'CHU_Office',
    backgroundColor: '#f3f4f6',
    show: !isSmokeTest,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: !isVisualTest
    }
  });

  mainWindow.webContents.on('found-in-page', (_event, result) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('find:result', result);
    }
  });

  // Prevent navigation away from app bundle when user drops/clicks links
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env.VITE_DEV_SERVER_URL;
    if (devUrl && url.startsWith(devUrl)) return;
    if (url.startsWith('file://') && url.includes('dist/renderer/index.html')) return;
    event.preventDefault();
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
  });

  if (isSmokeTest) {
    const errors = [];
    mainWindow.webContents.on('console-message', (_event, level, message) => {
      if (level >= 3) errors.push(`console.error: ${message}`);
    });
    mainWindow.webContents.on('render-process-gone', (_event, details) => {
      errors.push(`render-process-gone: ${details.reason}`);
    });
    mainWindow.webContents.on('did-fail-load', (_event, code, desc) => {
      errors.push(`did-fail-load: ${code} ${desc}`);
    });
    mainWindow.webContents.on('did-finish-load', () => {
      setTimeout(() => {
        if (errors.length > 0) {
          console.error('SMOKE_TEST_FAILED');
          for (const e of errors) console.error(e);
          app.exit(1);
        } else {
          console.log('SMOKE_TEST_PASSED');
          app.exit(0);
        }
      }, 1500);
    });
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
    rendererReady = false;
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    const indexPath = path.join(__dirname, '..', '..', 'dist', 'renderer', 'index.html');
    mainWindow.loadFile(indexPath);
  }

  if (isVisualTest) {
    mainWindow.webContents.once('did-finish-load', () => {
      if (pro6xTestDir && pro6xTestFixtures) {
        runPro6xVisualTest(mainWindow, pro6xTestDir, pro6xTestFixtures);
      } else if (visualTestManifest) {
        runManifestVisualTest(mainWindow, visualTestDir, visualTestManifest);
      } else {
        runVisualTest(mainWindow, visualTestDir, visualTestFixtures);
      }
    });
  } else if (!isSmokeTest) {
    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        const settings = loadSettings(app);
        if (settings.autoCheckUpdates !== false && settings.githubRepo) {
          const result = await checkForUpdates(app);
          if (result && result.status === 'update-available' && mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('updater:status', result);
          }
        }
      }, 3000);
    });
  }
}

app.whenReady().then(() => {
  buildMenu();
  registerIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
