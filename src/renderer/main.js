import { renderHwp } from './viewers/hwpViewer.js';
import { renderPdf } from './viewers/pdfViewer.js';
import { renderDocx } from './viewers/docxViewer.js';
import { renderPptx } from './viewers/pptxViewer.js';
import { renderSpreadsheet } from './viewers/xlsxViewer.js';
import { renderLegacy } from './viewers/legacyViewer.js';
import { renderText } from './viewers/textViewer.js';

const api = window.chuAPI;

const SUPPORTED_EXTS = new Set([
  'hwp', 'hwpx',
  'pdf',
  'pptx', 'ppt',
  'docx', 'doc',
  'xlsx', 'xls', 'csv',
  'md', 'txt'
]);

const state = {
  appInfo: { version: '1.0.0', platform: '', arch: '', libreOfficePath: null, settings: {} },
  tabs: [],
  activeTabId: null,
  nextTabId: 1,
  latestUpdate: null
};

const els = {
  tabsContainer: document.getElementById('tabs-container'),
  btnOpenTab: document.getElementById('btn-open-tab'),
  btnWelcomeOpen: document.getElementById('btn-welcome-open'),
  welcomeView: document.getElementById('welcome-view'),
  welcomeMeta: document.getElementById('welcome-meta'),
  viewersHost: document.getElementById('viewers-host'),
  docStatus: document.getElementById('doc-status'),

  btnZoomOut: document.getElementById('btn-zoom-out'),
  btnZoomReset: document.getElementById('btn-zoom-reset'),
  btnZoomIn: document.getElementById('btn-zoom-in'),
  modeDivider: document.getElementById('mode-divider'),
  modeGroup: document.getElementById('mode-group'),
  extraDivider: document.getElementById('extra-divider'),
  extraGroup: document.getElementById('extra-group'),

  btnCopyAll: document.getElementById('btn-copy-all'),
  btnFind: document.getElementById('btn-find'),
  btnCheckUpdate: document.getElementById('btn-check-update'),
  btnSettings: document.getElementById('btn-settings'),

  updateBanner: document.getElementById('update-banner'),
  updateBannerText: document.getElementById('update-banner-text'),
  btnToggleNotes: document.getElementById('btn-toggle-notes'),
  updateNotes: document.getElementById('update-notes'),
  updateProgressWrap: document.getElementById('update-progress-wrap'),
  updateProgressFill: document.getElementById('update-progress-fill'),
  updateProgressText: document.getElementById('update-progress-text'),
  btnInstallDmg: document.getElementById('btn-install-dmg'),
  btnInstallUpdate: document.getElementById('btn-install-update'),
  btnOpenRelease: document.getElementById('btn-open-release'),
  btnDismissUpdate: document.getElementById('btn-dismiss-update'),

  findBar: document.getElementById('find-bar'),
  findInput: document.getElementById('find-input'),
  findCount: document.getElementById('find-count'),
  btnFindPrev: document.getElementById('btn-find-prev'),
  btnFindNext: document.getElementById('btn-find-next'),
  btnFindClose: document.getElementById('btn-find-close'),

  dropOverlay: document.getElementById('drop-overlay'),

  settingsModal: document.getElementById('settings-modal'),
  btnSettingsClose: document.getElementById('btn-settings-close'),
  btnSettingsCancel: document.getElementById('btn-settings-cancel'),
  btnSettingsSave: document.getElementById('btn-settings-save'),
  btnSettingsTestUpdate: document.getElementById('btn-settings-test-update'),
  inputGithubRepo: document.getElementById('input-github-repo'),
  inputAutoUpdate: document.getElementById('input-auto-update'),
  settingsInfoBox: document.getElementById('settings-info-box'),

  toast: document.getElementById('toast')
};

let toastTimer = null;
function showToast(message, duration = 2400) {
  els.toast.textContent = message;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, duration);
}

function getActiveTab() {
  return state.tabs.find((t) => t.id === state.activeTabId) || null;
}

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

function renderTabsBar() {
  els.tabsContainer.replaceChildren();
  for (const tab of state.tabs) {
    const item = document.createElement('div');
    item.className = `tab-item${tab.id === state.activeTabId ? ' active' : ''}`;
    item.setAttribute('role', 'tab');
    item.title = tab.filePath || tab.fileName;

    const badge = document.createElement('span');
    badge.className = `tab-badge badge-${tab.ext}`;
    badge.textContent = tab.ext.toUpperCase();

    const title = document.createElement('span');
    title.className = 'tab-title';
    title.textContent = tab.fileName;

    const closeBtn = document.createElement('button');
    closeBtn.className = 'tab-close';
    closeBtn.textContent = '×';
    closeBtn.title = '탭 닫기 (Cmd+W)';
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeTab(tab.id);
    });

    item.addEventListener('click', () => activateTab(tab.id));
    item.append(badge, title, closeBtn);
    els.tabsContainer.appendChild(item);
  }
}

function syncToolbarForActiveTab() {
  const tab = getActiveTab();
  const hasTab = Boolean(tab);

  els.welcomeView.hidden = hasTab;
  els.viewersHost.hidden = !hasTab;
  els.btnCopyAll.disabled = !hasTab || !tab?.handle;

  if (!tab) {
    els.docStatus.textContent = '';
    els.btnZoomReset.textContent = '100%';
    els.modeDivider.hidden = true;
    els.modeGroup.hidden = true;
    els.modeGroup.replaceChildren();
    els.extraDivider.hidden = true;
    els.extraGroup.hidden = true;
    els.extraGroup.replaceChildren();
    return;
  }

  els.docStatus.textContent = tab.statusText || '';
  els.btnZoomReset.textContent = `${Math.round(tab.zoom * 100)}%`;

  // View modes (e.g., Original / Text)
  const modes = tab.handle?.viewModes;
  if (Array.isArray(modes) && modes.length > 0) {
    els.modeDivider.hidden = false;
    els.modeGroup.hidden = false;
    els.modeGroup.replaceChildren();
    for (const m of modes) {
      const btn = document.createElement('button');
      btn.className = `seg-btn${tab.activeMode === m.id ? ' active' : ''}`;
      btn.textContent = m.label;
      btn.addEventListener('click', () => {
        tab.activeMode = m.id;
        tab.handle?.setViewMode?.(m.id);
        syncToolbarForActiveTab();
      });
      els.modeGroup.appendChild(btn);
    }
  } else {
    els.modeDivider.hidden = true;
    els.modeGroup.hidden = true;
    els.modeGroup.replaceChildren();
  }

  // Extra per-viewer actions (e.g., TSV copy, LibreOffice toggle)
  const extras = tab.handle?.extraActions;
  if (Array.isArray(extras) && extras.length > 0) {
    els.extraDivider.hidden = false;
    els.extraGroup.hidden = false;
    els.extraGroup.replaceChildren();
    for (const ex of extras) {
      const btn = document.createElement('button');
      btn.className = 'tool-btn';
      btn.textContent = ex.label;
      btn.addEventListener('click', () => {
        Promise.resolve(ex.onClick(api)).catch((err) => {
          showToast(`실패: ${err.message}`);
        });
      });
      els.extraGroup.appendChild(btn);
    }
  } else {
    els.extraDivider.hidden = true;
    els.extraGroup.hidden = true;
    els.extraGroup.replaceChildren();
  }
}

function activateTab(tabId) {
  state.activeTabId = tabId;
  for (const tab of state.tabs) {
    tab.pane.classList.toggle('hidden', tab.id !== tabId);
  }
  renderTabsBar();
  syncToolbarForActiveTab();
}

function closeTab(tabId) {
  const idx = state.tabs.findIndex((t) => t.id === tabId);
  if (idx === -1) return;
  const [removed] = state.tabs.splice(idx, 1);
  try {
    removed.handle?.destroy?.();
  } catch (err) {
    console.warn('Error destroying viewer:', err);
  }
  removed.pane.remove();

  if (state.activeTabId === tabId) {
    const nextTab = state.tabs[Math.min(idx, state.tabs.length - 1)] || null;
    state.activeTabId = nextTab ? nextTab.id : null;
  }
  if (state.activeTabId) {
    activateTab(state.activeTabId);
  } else {
    renderTabsBar();
    syncToolbarForActiveTab();
  }
}

async function renderByExt(tab, bytes) {
  const ctx = {
    bytes,
    filePath: tab.filePath,
    fileName: tab.fileName,
    ext: tab.ext,
    container: tab.pane,
    api,
    libreOfficePath: state.appInfo.libreOfficePath,
    onToast: showToast,
    onStatus: (text) => {
      tab.statusText = text;
      if (state.activeTabId === tab.id) {
        els.docStatus.textContent = text;
      }
    }
  };

  switch (tab.ext) {
    case 'hwp':
    case 'hwpx':
      return renderHwp(ctx);
    case 'pdf':
      return renderPdf(ctx);
    case 'docx':
      return renderDocx(ctx);
    case 'pptx':
      return renderPptx(ctx);
    case 'xlsx':
    case 'xls':
    case 'csv':
      return renderSpreadsheet(ctx);
    case 'doc':
    case 'ppt':
      return renderLegacy(ctx);
    case 'md':
    case 'txt':
    default:
      return renderText(ctx);
  }
}

async function openTabFromData({ filePath, fileName, ext, bytes }) {
  const cleanExt = String(ext || '').toLowerCase().replace(/^\./, '');
  if (!SUPPORTED_EXTS.has(cleanExt)) {
    showToast(`지원하지 않는 파일 형식입니다: .${cleanExt || 'unknown'}`);
    return;
  }

  // Reuse existing tab if same file path is already open
  if (filePath) {
    const existing = state.tabs.find((t) => t.filePath === filePath);
    if (existing) {
      activateTab(existing.id);
      return;
    }
  }

  const pane = document.createElement('div');
  pane.className = 'viewer-pane';
  pane.innerHTML = `<div class="viewer-loading"><div class="spinner"></div><div>${escapeHtml(fileName)} 여는 중...</div></div>`;
  els.viewersHost.appendChild(pane);

  const tab = {
    id: state.nextTabId++,
    filePath: filePath || '',
    fileName,
    ext: cleanExt,
    pane,
    handle: null,
    zoom: 1,
    activeMode: null,
    statusText: '불러오는 중...'
  };

  state.tabs.push(tab);
  activateTab(tab.id);

  try {
    const handle = await renderByExt(tab, bytes);
    tab.handle = handle;
    if (handle?.viewModes?.length) {
      tab.activeMode = handle.viewModes[0].id;
    }
    if (state.activeTabId === tab.id) {
      syncToolbarForActiveTab();
    }
  } catch (err) {
    console.error('Failed to open document:', err);
    tab.statusText = '열기 실패';
    pane.innerHTML = `
      <div class="viewer-error">
        <h3>문서를 열지 못했습니다 (${escapeHtml(fileName)})</h3>
        <div>파일이 손상되었거나 암호가 걸려 있거나 지원되지 않는 내부 서식일 수 있습니다.</div>
        <pre>${escapeHtml(err && (err.stack || err.message || String(err)))}</pre>
      </div>
    `;
    if (state.activeTabId === tab.id) {
      syncToolbarForActiveTab();
    }
  }
}

async function openFilePath(filePath) {
  try {
    const data = await api.readFile(filePath);
    await openTabFromData({
      filePath: data.path,
      fileName: data.name,
      ext: data.ext,
      bytes: data.bytes
    });
  } catch (err) {
    showToast(`파일 읽기 실패: ${err.message}`);
  }
}

async function openFileDialog() {
  const paths = await api.openFilesDialog();
  for (const p of paths) {
    await openFilePath(p);
  }
}

function setZoom(nextZoom) {
  const tab = getActiveTab();
  if (!tab || !tab.handle) return;
  const clamped = Math.max(0.5, Math.min(2.5, Math.round(nextZoom * 10) / 10));
  tab.zoom = clamped;
  tab.handle.setZoom?.(clamped);
  els.btnZoomReset.textContent = `${Math.round(clamped * 100)}%`;
}

async function copyAllText() {
  const tab = getActiveTab();
  if (!tab || !tab.handle) return;
  els.btnCopyAll.disabled = true;
  try {
    const text = (await tab.handle.getAllText?.()) || '';
    if (!text.trim()) {
      showToast('복사할 텍스트가 없습니다.');
      return;
    }
    await api.writeClipboardText(text);
    showToast(`전체 텍스트(${text.length.toLocaleString()}자)를 복사했습니다.`);
  } catch (err) {
    showToast(`복사 실패: ${err.message}`);
  } finally {
    const active = getActiveTab();
    els.btnCopyAll.disabled = !active || !active.handle;
  }
}

let findReqSeq = 0;

// Find bar
function openFindBar() {
  els.findBar.hidden = false;
  els.findInput.focus();
  els.findInput.select();
}

function closeFindBar() {
  findReqSeq++;
  els.findBar.hidden = true;
  els.findCount.textContent = '0 / 0';
  getActiveTab()?.handle?.clearSearch?.();
  api.stopFindInPage('clearSelection');
}

function triggerFind(forward = true, isNewSearch = true) {
  const query = els.findInput.value;
  if (!query) {
    findReqSeq++;
    els.findCount.textContent = '0 / 0';
    getActiveTab()?.handle?.clearSearch?.();
    api.stopFindInPage('clearSelection');
    return;
  }

  const tab = getActiveTab();
  if (tab && typeof tab.handle?.search === 'function') {
    const seq = ++findReqSeq;
    Promise.resolve(tab.handle.search(query, { forward, isNewSearch }))
      .then((res) => {
        if (seq !== findReqSeq || !res) return;
        const total = res.matches || 0;
        const active = res.activeMatchOrdinal || 0;
        els.findCount.textContent = total > 0 ? `${active} / ${total}` : '0 / 0';
      })
      .catch((err) => {
        console.warn('Viewer search failed:', err);
      });
    return;
  }

  // In Electron, findNext: true starts a new search session; false jumps to next/prev match.
  api.findInPage(query, { forward, findNext: Boolean(isNewSearch) });
}

// Updater UI
function showUpdateBanner(info) {
  state.latestUpdate = info;
  els.updateBanner.hidden = false;
  els.updateProgressWrap.hidden = true;
  els.updateProgressFill.style.width = '0%';
  els.updateProgressText.textContent = '0%';
  els.btnInstallUpdate.disabled = false;

  const hasDmg = Boolean(info.dmgAsset);
  const hasZip = Boolean(info.zipAsset);
  els.btnInstallDmg.hidden = !hasDmg;
  els.btnInstallDmg.disabled = false;
  els.btnInstallDmg.classList.toggle('primary', hasDmg);

  els.btnInstallUpdate.hidden = !hasZip;
  els.btnInstallUpdate.disabled = false;
  els.btnInstallUpdate.classList.toggle('primary', !hasDmg && hasZip);

  els.btnOpenRelease.hidden = !info.htmlUrl;
  els.btnToggleNotes.hidden = !info.releaseNotes;
  els.updateNotes.textContent = info.releaseNotes || '';
  els.updateNotes.hidden = true;

  els.updateBannerText.textContent =
    `CHU_Office v${info.latestVersion} 버전이 있습니다. (현재 v${info.currentVersion})`;
}

async function runUpdateCheck(manual = false, repoOverride) {
  if (manual) {
    els.btnCheckUpdate.disabled = true;
    els.btnCheckUpdate.textContent = '확인 중...';
  }
  try {
    const res = await api.checkForUpdates(repoOverride);
    if (res.status === 'update-available') {
      showUpdateBanner(res);
    } else if (res.status === 'not-configured') {
      if (manual) {
        showToast('설정에서 GitHub 저장소(owner/repo)를 먼저 입력해 주세요.', 3200);
        openSettingsModal();
      }
    } else if (res.status === 'up-to-date') {
      if (manual) {
        showToast(res.message || `최신 버전(v${res.currentVersion})을 사용 중입니다.`);
      }
    } else if (res.status === 'error') {
      if (manual) {
        showToast(res.message || '업데이트 확인에 실패했습니다.', 3500);
      }
    }
  } finally {
    if (manual) {
      els.btnCheckUpdate.disabled = false;
      els.btnCheckUpdate.textContent = '업데이트';
    }
  }
}

async function installAvailableUpdate(preferKind = 'dmg') {
  const info = state.latestUpdate;
  if (!info) return;
  const asset =
    preferKind === 'dmg'
      ? (info.dmgAsset || info.zipAsset)
      : (info.zipAsset || info.dmgAsset);
  if (!asset) {
    if (info.htmlUrl) api.openExternal(info.htmlUrl);
    return;
  }

  els.btnInstallDmg.disabled = true;
  els.btnInstallUpdate.disabled = true;
  els.updateProgressWrap.hidden = false;
  els.updateBannerText.textContent = `${asset.name} 다운로드 중...`;

  try {
    const res = await api.installUpdate(asset);
    if (res.status === 'relaunching') {
      els.updateBannerText.textContent = '새 버전으로 교체 후 앱을 재실행합니다...';
    } else if (res.status === 'dmg-opened') {
      els.updateBannerText.textContent = res.message || 'DMG 설치 창이 열렸습니다. Applications 폴더로 드래그해 설치해 주세요.';
      showToast('DMG 설치 창이 열렸습니다. Applications 폴더로 드래그해 설치하세요.', 4000);
      els.btnInstallDmg.disabled = false;
      els.btnInstallUpdate.disabled = false;
    } else {
      els.updateBannerText.textContent = res.message || '다운로드가 완료되었습니다.';
      showToast('업데이트 파일을 폴더에 표시했습니다.', 3500);
      els.btnInstallDmg.disabled = false;
      els.btnInstallUpdate.disabled = false;
    }
  } catch (err) {
    els.updateBannerText.textContent = `업데이트 실패: ${err.message}`;
    els.btnInstallDmg.disabled = false;
    els.btnInstallUpdate.disabled = false;
    showToast(`업데이트 실패: ${err.message}`, 3500);
  }
}

// Settings modal
function openSettingsModal() {
  const s = state.appInfo.settings || {};
  els.inputGithubRepo.value = s.githubRepo || '';
  els.inputAutoUpdate.checked = s.autoCheckUpdates !== false;
  const loStatus = state.appInfo.libreOfficePath
    ? `감지됨 (${state.appInfo.libreOfficePath})`
    : '미설치 (구형 .doc/.ppt는 내장 텍스트 추출로 열림)';
  els.settingsInfoBox.innerHTML =
    `현재 버전: <strong>v${escapeHtml(state.appInfo.version)}</strong> (${escapeHtml(state.appInfo.platform)} / ${escapeHtml(state.appInfo.arch)})<br/>` +
    `LibreOffice 연동: ${escapeHtml(loStatus)}`;
  els.settingsModal.hidden = false;
}

function closeSettingsModal() {
  els.settingsModal.hidden = true;
}

async function saveSettingsFromModal() {
  const saved = await api.saveSettings({
    githubRepo: els.inputGithubRepo.value.trim(),
    autoCheckUpdates: els.inputAutoUpdate.checked
  });
  state.appInfo.settings = saved;
  closeSettingsModal();
  showToast('설정을 저장했습니다.');
}

// Event bindings
els.btnOpenTab.addEventListener('click', openFileDialog);
els.btnWelcomeOpen.addEventListener('click', openFileDialog);
els.btnZoomOut.addEventListener('click', () => setZoom((getActiveTab()?.zoom || 1) - 0.1));
els.btnZoomIn.addEventListener('click', () => setZoom((getActiveTab()?.zoom || 1) + 0.1));
els.btnZoomReset.addEventListener('click', () => setZoom(1));
els.btnCopyAll.addEventListener('click', copyAllText);
els.btnFind.addEventListener('click', openFindBar);
els.btnCheckUpdate.addEventListener('click', () => runUpdateCheck(true));
els.btnSettings.addEventListener('click', openSettingsModal);

els.btnToggleNotes.addEventListener('click', () => {
  const isHidden = els.updateNotes.hidden;
  els.updateNotes.hidden = !isHidden;
  els.btnToggleNotes.textContent = isHidden ? '변경사항 숨기기' : '변경사항 보기';
});
els.btnInstallDmg.addEventListener('click', () => installAvailableUpdate('dmg'));
els.btnInstallUpdate.addEventListener('click', () => installAvailableUpdate('zip'));
els.btnOpenRelease.addEventListener('click', () => {
  if (state.latestUpdate?.htmlUrl) api.openExternal(state.latestUpdate.htmlUrl);
});
els.btnDismissUpdate.addEventListener('click', () => {
  els.updateBanner.hidden = true;
});

els.findInput.addEventListener('input', () => triggerFind(true, true));
els.findInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    triggerFind(!e.shiftKey, false);
  } else if (e.key === 'Escape') {
    closeFindBar();
  }
});
els.btnFindNext.addEventListener('click', () => triggerFind(true, false));
els.btnFindPrev.addEventListener('click', () => triggerFind(false, false));
els.btnFindClose.addEventListener('click', closeFindBar);

els.btnSettingsClose.addEventListener('click', closeSettingsModal);
els.btnSettingsCancel.addEventListener('click', closeSettingsModal);
els.btnSettingsSave.addEventListener('click', saveSettingsFromModal);
els.btnSettingsTestUpdate.addEventListener('click', () => {
  runUpdateCheck(true, els.inputGithubRepo.value.trim());
});
els.settingsModal.addEventListener('click', (e) => {
  if (e.target === els.settingsModal) closeSettingsModal();
});

// Drag & Drop anywhere on window
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth++;
  els.dropOverlay.hidden = false;
});
window.addEventListener('dragover', (e) => {
  e.preventDefault();
});
window.addEventListener('dragleave', (e) => {
  e.preventDefault();
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) els.dropOverlay.hidden = true;
});
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  els.dropOverlay.hidden = true;
  const files = Array.from(e.dataTransfer?.files || []);
  for (const file of files) {
    if (file.path) {
      await openFilePath(file.path);
    } else {
      const ext = file.name.includes('.') ? file.name.split('.').pop().toLowerCase() : '';
      const ab = await file.arrayBuffer();
      await openTabFromData({
        filePath: '',
        fileName: file.name,
        ext,
        bytes: new Uint8Array(ab)
      });
    }
  }
});

// Menu & Main Process IPC listeners
api.onOpenExternalFile((filePath) => {
  openFilePath(filePath);
});

api.onMenuAction((action) => {
  switch (action) {
    case 'open-file':
      openFileDialog();
      break;
    case 'close-tab':
      if (state.activeTabId !== null) closeTab(state.activeTabId);
      break;
    case 'copy-all':
      copyAllText();
      break;
    case 'find':
      openFindBar();
      break;
    case 'zoom-in':
      setZoom((getActiveTab()?.zoom || 1) + 0.1);
      break;
    case 'zoom-out':
      setZoom((getActiveTab()?.zoom || 1) - 0.1);
      break;
    case 'zoom-reset':
      setZoom(1);
      break;
    case 'check-updates':
      runUpdateCheck(true);
      break;
    case 'open-settings':
      openSettingsModal();
      break;
    default:
      break;
  }
});

api.onFoundInPage((result) => {
  if (!result) return;
  const total = result.matches || 0;
  const active = result.activeMatchOrdinal || 0;
  els.findCount.textContent = total > 0 ? `${active} / ${total}` : '0 / 0';
});

api.onUpdateStatus((info) => {
  if (info && info.status === 'update-available') {
    showUpdateBanner(info);
  }
});

api.onUpdateProgress((p) => {
  if (!p) return;
  els.updateProgressWrap.hidden = false;
  if (p.percent >= 0) {
    els.updateProgressFill.style.width = `${p.percent}%`;
    els.updateProgressText.textContent = `${p.percent}%`;
  } else {
    els.updateProgressText.textContent = `${Math.round((p.transferred || 0) / 1024)}KB`;
  }
});

// Keyboard Escape closes modal/find bar
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!els.settingsModal.hidden) closeSettingsModal();
    else if (!els.findBar.hidden) closeFindBar();
  }
});

async function boot() {
  try {
    state.appInfo = await api.getInfo();
    const loNote = state.appInfo.libreOfficePath
      ? ' · LibreOffice 연동 가능'
      : '';
    els.welcomeMeta.textContent = `v${state.appInfo.version} · Electron 26 (macOS 10.13 High Sierra 호환)${loNote}`;
  } catch (err) {
    console.warn('getInfo failed:', err);
  }
  await api.rendererReady();
}

boot();
