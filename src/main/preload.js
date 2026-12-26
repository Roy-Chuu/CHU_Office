'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('chuAPI', {
  rendererReady: () => ipcRenderer.invoke('app:renderer-ready'),
  getInfo: () => ipcRenderer.invoke('app:get-info'),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),

  openFilesDialog: () => ipcRenderer.invoke('dialog:open-files'),
  readFile: (filePath) => ipcRenderer.invoke('file:read', filePath),
  parseLegacyDoc: (filePath) => ipcRenderer.invoke('file:parse-legacy-doc', filePath),
  parseLegacyPpt: (filePath) => ipcRenderer.invoke('file:parse-legacy-ppt', filePath),
  convertLibreOffice: (filePath) => ipcRenderer.invoke('file:convert-libreoffice', filePath),

  findInPage: (text, options) => ipcRenderer.invoke('find:start', text, options),
  stopFindInPage: (action) => ipcRenderer.invoke('find:stop', action),

  checkForUpdates: (repoOverride) => ipcRenderer.invoke('updater:check', repoOverride),
  installUpdate: (asset) => ipcRenderer.invoke('updater:install', asset),
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
  writeClipboardText: (text) => ipcRenderer.invoke('clipboard:write-text', text),
  getDefaultAppsStatus: () => ipcRenderer.invoke('default-apps:status'),
  applyDefaultApps: (exts) => ipcRenderer.invoke('default-apps:apply', exts),
  showContextMenu: (payload) => ipcRenderer.invoke('context-menu:show', payload),

  pro6xPickFiles: () => ipcRenderer.invoke('pro6x:pick-files'),
  pro6xPickFolder: () => ipcRenderer.invoke('pro6x:pick-folder'),
  pro6xScanPaths: (paths) => ipcRenderer.invoke('pro6x:scan-paths', paths),
  pro6xChooseExportDir: () => ipcRenderer.invoke('pro6x:choose-export-dir'),
  pro6xWriteInDir: (payload) => ipcRenderer.invoke('pro6x:write-in-dir', payload),
  pro6xSaveFile: (payload) => ipcRenderer.invoke('pro6x:save-file', payload),
  pro6xOpenFolder: (folderPath) => ipcRenderer.invoke('pro6x:open-folder', folderPath),

  onOpenExternalFile: (cb) => subscribe('file:open-external', cb),
  onMenuAction: (cb) => subscribe('menu:action', cb),
  onFoundInPage: (cb) => subscribe('find:result', cb),
  onUpdateStatus: (cb) => subscribe('updater:status', cb),
  onUpdateProgress: (cb) => subscribe('updater:progress', cb)
});
