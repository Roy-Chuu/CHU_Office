import {
  CANVAS_W,
  CANVAS_H,
  LAYOUT_PRESETS,
  computeOutputName,
  computeSongScaleCap,
  computeLayoutRect,
  renderSlideCanvas,
  parseSongFile,
  exportSongToPro6xBytes,
  writeZip,
  nfc
} from './pro6xEngine.js';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function makeEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

export function renderPro6xConverter({ container, api, onToast, onStatus }) {
  const opts = {
    suffix: 'PPT투명',
    filterMode: 'smart-transparent',
    bgRemoveMode: 'auto',
    invert: false,
    cloudBacking: true,
    cloudOpacity: 0.84, // 0.0 ~ 1.0
    fitMode: 'bottom-pip',
    pipWidth: 600,
    pipHeight: 338,
    pipMargin: 25,
    bottomMargin: 35,
    scaleMul: 1.0,
    offsetX: 0,
    offsetY: 0
  };

  let previewBg = 'dark-pip'; // 'dark-pip' | 'checker'
  let songs = [];
  let activeSongIdx = -1;
  let activeSlideIdx = 0;
  let lastSavedDir = '';
  let busy = false;
  let destroyed = false;
  let stageRenderTimer = null;
  let thumbRenderSeq = 0;

  // ── DOM Skeleton ──────────────────────────────────────────────────────────
  const root = makeEl('div', 'pro6x-root');

  // Guide Card
  const guide = document.createElement('details');
  guide.className = 'pro6x-guide';
  guide.open = true;
  const guideSum = makeEl('summary', 'pro6x-guide-summary');
  guideSum.append(
    makeEl('span', 'pro6x-guide-badge', 'PRO6X 변환기'),
    makeEl('span', 'pro6x-guide-title', '투명 악보 PPT / PPTX → ProPresenter 6 투명 슬라이드 일괄 변환 안내')
  );
  const guideGrid = makeEl('div', 'pro6x-guide-grid');
  const gItems = [
    [
      '1. 뒷배경 없는 순수 투명 악보',
      '투명한 악보 이미지가 들어 있는 PPT/PPTX를 넣으면 뒷배경 없이 투명 악보만 .pro6x로 올라갑니다. ProPresenter 6에서 뒤에 원하는 영상·사진 배경을 자유롭게 깔고, 상단에 PIP 화면도 함께 올릴 수 있습니다.'
    ],
    [
      '2. 여러 곡 일괄 변환 & 폴더 저장',
      '여러 파일을 한꺼번에 끌어다 놓거나 폴더째 불러와, 지정한 폴더에 개별 .pro6x 파일로 한 번에 저장합니다. (ZIP 압축 해제 필요 없음)'
    ],
    [
      '3. 프리셋 + 직접 드래그·확대·블러 조절',
      'PIP 회피·하단·상단·중앙·원래 PPT 그대로 프리셋을 고른 뒤, 16:9 미리보기에서 악보를 직접 드래그하거나 모서리를 잡아 크기를 조절하고 하얀 블러 투명도(0%~100%)도 맞출 수 있습니다.'
    ]
  ];
  for (const [title, desc] of gItems) {
    const box = makeEl('div', 'pro6x-guide-box');
    box.append(makeEl('strong', '', title), makeEl('p', '', desc));
    guideGrid.appendChild(box);
  }
  guide.append(guideSum, guideGrid);

  // Two-column layout
  const layout = makeEl('div', 'pro6x-layout');

  // ── Left Options Panel ────────────────────────────────────────────────────
  const panel = makeEl('aside', 'pro6x-panel');
  panel.appendChild(makeEl('h3', 'pro6x-panel-title', '변환 · 배치 옵션'));

  // Suffix
  const suffixField = makeEl('div', 'pro6x-field');
  suffixField.appendChild(makeEl('label', '', '파일명 접미사'));
  const suffixInput = document.createElement('input');
  suffixInput.type = 'text';
  suffixInput.value = opts.suffix;
  const suffixHint = makeEl('div', 'pro6x-hint', `예: 내찬송.pptx → ${computeOutputName('내찬송.pptx', opts.suffix)}.pro6x`);
  suffixField.append(suffixInput, suffixHint);
  panel.appendChild(suffixField);

  // Layout Presets (5)
  const presetField = makeEl('div', 'pro6x-field');
  presetField.appendChild(makeEl('label', '', '위치 · 크기 프리셋'));
  const presetGrid = makeEl('div', 'pro6x-preset-grid');
  const presetButtons = new Map();
  for (const p of LAYOUT_PRESETS) {
    const btn = makeEl('button', `pro6x-preset-btn${p.id === opts.fitMode ? ' active' : ''}`, p.label);
    btn.type = 'button';
    btn.dataset.preset = p.id;
    btn.title = p.desc;
    btn.addEventListener('click', () => {
      opts.fitMode = p.id;
      if (p.id === 'bottom-pip' || p.id === 'slide') {
        opts.scaleMul = 1.0;
      }
      opts.offsetX = 0;
      opts.offsetY = 0;
      syncTransformInputs();
      syncPresetButtons();
      renderStage(false);
      scheduleThumbsRefresh();
    });
    presetButtons.set(p.id, btn);
    presetGrid.appendChild(btn);
  }
  presetField.appendChild(presetGrid);
  panel.appendChild(presetField);

  // Manual Scale & Offset
  const transformField = makeEl('div', 'pro6x-field pro6x-subcard');
  const scaleLabelRow = makeEl('div', 'pro6x-label-row');
  scaleLabelRow.appendChild(makeEl('label', '', '악보 크기 배율'));
  const scaleValEl = makeEl('span', 'pro6x-val-chip', '100%');
  scaleLabelRow.appendChild(scaleValEl);
  const scaleRange = document.createElement('input');
  scaleRange.type = 'range';
  scaleRange.min = '30';
  scaleRange.max = '180';
  scaleRange.step = '1';
  scaleRange.value = '100';
  scaleRange.className = 'pro6x-range';
  scaleRange.id = 'pro6x-scale-range';

  const offsetRow = makeEl('div', 'pro6x-offset-row');
  const offsetText = makeEl('span', 'pro6x-offset-text', '이동: X 0px · Y 0px');
  const btnResetTransform = makeEl('button', 'tool-btn compact', '위치·크기 초기화');
  btnResetTransform.type = 'button';
  offsetRow.append(offsetText, btnResetTransform);
  transformField.append(scaleLabelRow, scaleRange, offsetRow);
  panel.appendChild(transformField);

  // White Blur Backing (0% ~ 100%)
  const blurField = makeEl('div', 'pro6x-field pro6x-subcard');
  const blurCheckRow = makeEl('label', 'pro6x-check-row');
  const cloudCheck = document.createElement('input');
  cloudCheck.type = 'checkbox';
  cloudCheck.checked = opts.cloudBacking;
  blurCheckRow.append(cloudCheck, makeEl('span', '', '악보 뒤 하얀 블러 바탕 추가'));

  const blurOpacityRow = makeEl('div', 'pro6x-label-row');
  blurOpacityRow.appendChild(makeEl('label', '', '하얀 블러 투명도 (진하기)'));
  const blurValEl = makeEl('span', 'pro6x-val-chip', '84%');
  blurOpacityRow.appendChild(blurValEl);
  const blurRange = document.createElement('input');
  blurRange.type = 'range';
  blurRange.min = '0';
  blurRange.max = '100';
  blurRange.step = '1';
  blurRange.value = '84';
  blurRange.className = 'pro6x-range';
  blurRange.id = 'pro6x-blur-range';
  const blurHint = makeEl('div', 'pro6x-hint', '0%는 완전 투명, 100%에 가까울수록 배경 위에서 악보가 더 선명해집니다.');
  blurField.append(blurCheckRow, blurOpacityRow, blurRange, blurHint);
  panel.appendChild(blurField);

  // PIP & Margins
  const pipDetails = document.createElement('details');
  pipDetails.className = 'pro6x-details';
  pipDetails.appendChild(makeEl('summary', '', 'PIP 영역 · 여백 설정'));
  const pipGrid = makeEl('div', 'pro6x-field-grid');
  const mkNumField = (labelText, value, min, max, onChange) => {
    const f = makeEl('div', 'pro6x-field');
    f.appendChild(makeEl('label', '', labelText));
    const inp = document.createElement('input');
    inp.type = 'number';
    inp.min = String(min);
    inp.max = String(max);
    inp.value = String(value);
    inp.addEventListener('change', () => onChange(clamp(parseInt(inp.value || '0', 10) || 0, min, max)));
    f.appendChild(inp);
    return f;
  };
  pipGrid.append(
    mkNumField('PIP 가로 (px)', opts.pipWidth, 100, 1500, (v) => { opts.pipWidth = v; renderStage(false); scheduleThumbsRefresh(); }),
    mkNumField('PIP 세로 (px)', opts.pipHeight, 100, 900, (v) => { opts.pipHeight = v; renderStage(false); scheduleThumbsRefresh(); }),
    mkNumField('PIP 여백 (px)', opts.pipMargin, 0, 200, (v) => { opts.pipMargin = v; renderStage(false); scheduleThumbsRefresh(); }),
    mkNumField('상/하 여백 (px)', opts.bottomMargin, 0, 250, (v) => { opts.bottomMargin = v; renderStage(false); scheduleThumbsRefresh(); })
  );
  pipDetails.appendChild(pipGrid);
  panel.appendChild(pipDetails);

  // Advanced Extraction Options
  const advDetails = document.createElement('details');
  advDetails.className = 'pro6x-details';
  advDetails.appendChild(makeEl('summary', '', '이미지 추출 · 투명화 고급 옵션'));

  const filterField = makeEl('div', 'pro6x-field');
  filterField.appendChild(makeEl('label', '', '이미지 추출 방식'));
  const filterSel = document.createElement('select');
  filterSel.innerHTML =
    '<option value="smart-transparent">투명 악보 자동 추출 (권장)</option>' +
    '<option value="main">메인 이미지 추출 (면적 15% 이상)</option>' +
    '<option value="all">슬라이드 내 모든 이미지 추출</option>';
  filterSel.value = opts.filterMode;
  filterField.appendChild(filterSel);

  const bgRemField = makeEl('div', 'pro6x-field');
  bgRemField.appendChild(makeEl('label', '', '배경 투명화 처리'));
  const bgRemSel = document.createElement('select');
  bgRemSel.innerHTML =
    '<option value="auto">자동 (투명 PNG 유지 / 흰 배경 제거)</option>' +
    '<option value="keep">원본 알파 그대로 유지</option>' +
    '<option value="remove">항상 흰 배경 제거</option>';
  bgRemSel.value = opts.bgRemoveMode;
  bgRemField.appendChild(bgRemSel);

  const invRow = makeEl('label', 'pro6x-check-row');
  const invCheck = document.createElement('input');
  invCheck.type = 'checkbox';
  invCheck.checked = opts.invert;
  invRow.append(invCheck, makeEl('span', '', '검은 단색 악보 흰색 반전'));

  const btnReanalyze = makeEl('button', 'tool-btn', '추출 옵션으로 다시 분석');
  btnReanalyze.type = 'button';
  btnReanalyze.style.width = '100%';
  btnReanalyze.disabled = true;

  advDetails.append(filterField, bgRemField, invRow, btnReanalyze);
  panel.appendChild(advDetails);

  // ── Right Main Workspace ──────────────────────────────────────────────────
  const mainCol = makeEl('div', 'pro6x-main');

  // Batch Action Toolbar
  const actionBar = makeEl('div', 'pro6x-action-bar');
  const btnAddFiles = makeEl('button', 'tool-btn', '+ PPT/PPTX 추가');
  const btnAddFolder = makeEl('button', 'tool-btn', '폴더째 불러오기');
  const btnExportDir = makeEl('button', 'pro6x-btn-success', '폴더에 .pro6x 일괄 저장');
  btnExportDir.disabled = true;
  const btnExportZip = makeEl('button', 'tool-btn', '전체 ZIP 저장');
  btnExportZip.disabled = true;
  const btnOpenSaved = makeEl('button', 'tool-btn', '저장 폴더 열기');
  btnOpenSaved.hidden = true;
  const btnClear = makeEl('button', 'tool-btn', '목록 비우기');
  btnClear.disabled = true;
  actionBar.append(btnAddFiles, btnAddFolder, btnExportDir, btnExportZip, btnOpenSaved, btnClear);
  mainCol.appendChild(actionBar);

  // Status + Progress Bar
  const statusWrap = makeEl('div', 'pro6x-status-wrap');
  const statusText = makeEl('div', 'pro6x-status-text', '대기 중 — .pptx 또는 .ppt 파일을 추가하거나 끌어다 놓으세요.');
  const progressBar = makeEl('div', 'pro6x-progress-bar');
  progressBar.hidden = true;
  const progressFill = makeEl('div', 'pro6x-progress-fill');
  progressBar.appendChild(progressFill);
  statusWrap.append(statusText, progressBar);
  mainCol.appendChild(statusWrap);

  // Interactive 16:9 Stage Card
  const stageCard = makeEl('section', 'pro6x-stage-card');
  const stageHeader = makeEl('div', 'pro6x-stage-header');

  const stageNav = makeEl('div', 'pro6x-stage-nav');
  const btnPrevSlide = makeEl('button', 'tool-btn icon-only', '◀');
  btnPrevSlide.title = '이전 슬라이드';
  btnPrevSlide.disabled = true;
  const stageTitle = makeEl('span', 'pro6x-stage-title', '16:9 실시간 위치·크기 미리보기 (파일을 추가하면 여기에 표시됩니다)');
  const btnNextSlide = makeEl('button', 'tool-btn icon-only', '▶');
  btnNextSlide.title = '다음 슬라이드';
  btnNextSlide.disabled = true;
  stageNav.append(btnPrevSlide, stageTitle, btnNextSlide);

  const previewSeg = makeEl('div', 'toolbar-group segmented');
  const btnBgDarkPip = makeEl('button', 'seg-btn active', '어두운 배경 + PIP');
  const btnBgChecker = makeEl('button', 'seg-btn', '투명 체크');
  previewSeg.append(btnBgDarkPip, btnBgChecker);
  stageHeader.append(stageNav, previewSeg);

  const stageViewport = makeEl('div', 'pro6x-stage-viewport dark-pip');
  const stageCanvas = document.createElement('canvas');
  stageCanvas.width = 960;
  stageCanvas.height = 540;
  stageCanvas.className = 'pro6x-stage-canvas';

  // Center guide line (visible when snapped horizontally)
  const centerGuide = makeEl('div', 'pro6x-center-guide');
  centerGuide.hidden = true;

  // PIP Guide overlay (shown in dark-pip preview mode)
  const pipOverlay = makeEl('div', 'pro6x-pip-guide');
  pipOverlay.textContent = 'PIP 영역';

  // Interactive drag + 4-corner resize box
  const dragBox = makeEl('div', 'pro6x-drag-box');
  dragBox.hidden = true;
  dragBox.title = '드래그하여 위치 이동 · 모서리를 끌어 크기 조절 · 마우스 휠 확대/축소';
  for (const dir of ['nw', 'ne', 'sw', 'se']) {
    const h = makeEl('div', `pro6x-handle pro6x-handle-${dir}`);
    h.dataset.dir = dir;
    dragBox.appendChild(h);
  }

  const stageHint = makeEl('div', 'pro6x-stage-hint', '여기에 .pptx / .ppt 파일 또는 폴더를 끌어다 놓아 일괄 변환을 시작하세요.');
  stageViewport.append(stageCanvas, centerGuide, pipOverlay, dragBox, stageHint);
  stageCard.append(stageHeader, stageViewport);
  mainCol.appendChild(stageCard);

  // Dropzone strip
  const dropzone = makeEl('div', 'pro6x-dropzone');
  dropzone.append(
    makeEl('strong', '', '파일 또는 폴더를 여기에 끌어다 놓으세요'),
    makeEl('span', '', ' (.pptx 권장 · 구형 .ppt 지원 · 여러 곡 동시 변환)')
  );
  mainCol.appendChild(dropzone);

  // Results list
  const resultsEl = makeEl('div', 'pro6x-results');
  mainCol.appendChild(resultsEl);

  layout.append(panel, mainCol);
  root.append(guide, layout);
  container.replaceChildren(root);

  // ── Helper Sync Functions ─────────────────────────────────────────────────
  function updateStatus(msg, percent = -1) {
    statusText.textContent = msg;
    onStatus?.(msg);
    if (percent >= 0) {
      progressBar.hidden = false;
      progressFill.style.width = `${clamp(percent, 0, 100)}%`;
    } else {
      progressBar.hidden = true;
    }
  }

  function syncPresetButtons() {
    for (const [id, btn] of presetButtons.entries()) {
      btn.classList.toggle('active', id === opts.fitMode);
    }
  }

  function syncTransformInputs() {
    const pct = Math.round(opts.scaleMul * 100);
    scaleRange.value = String(clamp(pct, 30, 180));
    scaleValEl.textContent = `${pct}%`;
    offsetText.textContent = `이동: X ${Math.round(opts.offsetX)}px · Y ${Math.round(opts.offsetY)}px`;
  }

  function syncBlurInputs() {
    const pct = Math.round(opts.cloudOpacity * 100);
    blurRange.value = String(clamp(pct, 0, 100));
    blurRange.disabled = !opts.cloudBacking;
    blurValEl.textContent = opts.cloudBacking ? `${pct}%` : '꺼짐';
  }

  function syncButtons() {
    const hasSongs = songs.length > 0;
    btnExportDir.disabled = busy || !hasSongs;
    btnExportZip.disabled = busy || !hasSongs;
    btnClear.disabled = busy || !hasSongs;
    btnReanalyze.disabled = busy || !hasSongs;
    btnAddFiles.disabled = busy;
    btnAddFolder.disabled = busy;
    btnOpenSaved.hidden = !lastSavedDir;
  }

  function syncPipOverlay() {
    const showPip = previewBg === 'dark-pip';
    pipOverlay.hidden = !showPip;
    if (!showPip) return;
    pipOverlay.style.right = `${(opts.pipMargin / CANVAS_W) * 100}%`;
    pipOverlay.style.top = `${(opts.pipMargin / CANVAS_H) * 100}%`;
    pipOverlay.style.width = `${(opts.pipWidth / CANVAS_W) * 100}%`;
    pipOverlay.style.height = `${(opts.pipHeight / CANVAS_H) * 100}%`;
    pipOverlay.textContent = `PIP ${opts.pipWidth}×${opts.pipHeight}`;
  }

  function getActiveSongAndSlide() {
    if (activeSongIdx < 0 || activeSongIdx >= songs.length) return null;
    const song = songs[activeSongIdx];
    if (!song || song.slides.length === 0) return null;
    activeSlideIdx = clamp(activeSlideIdx, 0, song.slides.length - 1);
    return { song, slide: song.slides[activeSlideIdx] };
  }

  function updateDragBoxFromRect(rect1080) {
    if (!rect1080 || rect1080.w <= 0 || rect1080.h <= 0) {
      dragBox.hidden = true;
      return;
    }
    dragBox.hidden = false;
    dragBox.style.left = `${(rect1080.x / CANVAS_W) * 100}%`;
    dragBox.style.top = `${(rect1080.y / CANVAS_H) * 100}%`;
    dragBox.style.width = `${(rect1080.w / CANVAS_W) * 100}%`;
    dragBox.style.height = `${(rect1080.h / CANVAS_H) * 100}%`;
  }

  let currentRect = null;
  let currentAnchor = 'bottom';

  function renderStage(fastPreview = false) {
    if (destroyed) return;
    syncPipOverlay();
    const active = getActiveSongAndSlide();
    const ctx = stageCanvas.getContext('2d');
    ctx.clearRect(0, 0, stageCanvas.width, stageCanvas.height);

    if (!active) {
      stageHint.hidden = false;
      dragBox.hidden = true;
      btnPrevSlide.disabled = true;
      btnNextSlide.disabled = true;
      stageTitle.textContent = '16:9 실시간 위치·크기 미리보기 (파일을 추가하면 여기에 표시됩니다)';
      return;
    }

    stageHint.hidden = true;
    const { song, slide } = active;
    stageTitle.textContent = `${song.songName} · Slide ${slide.index} / ${song.slides.length}`;
    btnPrevSlide.disabled = activeSongIdx === 0 && activeSlideIdx === 0;
    btnNextSlide.disabled =
      activeSongIdx === songs.length - 1 && activeSlideIdx === song.slides.length - 1;

    const includedDatas = song.slides.filter((s) => s.included).map((s) => s.data);
    const scaleCap = computeSongScaleCap(includedDatas.length > 0 ? includedDatas : song.slides.map((s) => s.data), opts);
    const { canvas, rect, anchor } = renderSlideCanvas(slide.data, opts, scaleCap, { fastPreview });
    ctx.drawImage(canvas, 0, 0, stageCanvas.width, stageCanvas.height);
    currentRect = rect;
    currentAnchor = anchor || 'center';
    updateDragBoxFromRect(rect);

    if (fastPreview) {
      clearTimeout(stageRenderTimer);
      stageRenderTimer = setTimeout(() => {
        if (!destroyed) renderStage(false);
      }, 120);
    }
  }

  function scheduleThumbsRefresh() {
    clearTimeout(scheduleThumbsRefresh._timer);
    scheduleThumbsRefresh._timer = setTimeout(() => {
      if (!destroyed) refreshThumbnails();
    }, 180);
  }

  async function refreshThumbnails() {
    const seq = ++thumbRenderSeq;
    for (let si = 0; si < songs.length; si++) {
      if (destroyed || seq !== thumbRenderSeq) return;
      const song = songs[si];
      const includedDatas = song.slides.filter((s) => s.included).map((s) => s.data);
      const scaleCap = computeSongScaleCap(includedDatas.length > 0 ? includedDatas : song.slides.map((s) => s.data), opts);

      for (let li = 0; li < song.slides.length; li++) {
        if (destroyed || seq !== thumbRenderSeq) return;
        const sl = song.slides[li];
        const imgEl = resultsEl.querySelector(`img[data-song="${song.id}"][data-slide="${sl.index}"]`);
        if (!imgEl) continue;
        // Render ultra-fast low-res thumb canvas
        const { canvas } = renderSlideCanvas(sl.data, opts, scaleCap, { fastPreview: true });
        const tc = document.createElement('canvas');
        tc.width = 320;
        tc.height = 180;
        tc.getContext('2d').drawImage(canvas, 0, 0, 320, 180);
        imgEl.src = tc.toDataURL('image/png');
      }
      await new Promise((r) => requestAnimationFrame(r));
    }
  }

  function renderSongCards() {
    resultsEl.replaceChildren();
    for (let si = 0; si < songs.length; si++) {
      const song = songs[si];
      song.songName = computeOutputName(song.sourceName, opts.suffix);

      const card = makeEl('section', 'pro6x-song-card');
      const header = makeEl('div', 'pro6x-song-header');
      const info = makeEl('div', 'pro6x-song-info');
      info.append(
        makeEl('div', 'pro6x-song-title', `${song.songName}.pro6x`),
        makeEl(
          'div',
          'pro6x-song-meta',
          `원본: ${song.sourceName} (${song.format.toUpperCase()}) · 슬라이드 ${song.slides.filter((x) => x.included).length}/${song.slides.length}장 · 배경 없는 투명 슬라이드`
        )
      );

      const btns = makeEl('div', 'pro6x-song-btns');
      const btnSaveOne = makeEl('button', 'tool-btn primary-subtle', '이 곡만 저장');
      btnSaveOne.addEventListener('click', () => exportSingleSong(song));
      const btnRemove = makeEl('button', 'tool-btn', '제거');
      btnRemove.addEventListener('click', () => {
        songs = songs.filter((x) => x.id !== song.id);
        if (songs.length === 0) {
          activeSongIdx = -1;
          activeSlideIdx = 0;
        } else {
          activeSongIdx = Math.min(activeSongIdx, songs.length - 1);
          activeSlideIdx = 0;
        }
        renderSongCards();
        renderStage(false);
        syncButtons();
        updateStatus(songs.length > 0 ? `총 ${songs.length}곡 대기 중` : '대기 중 — .pptx 또는 .ppt 파일을 추가하세요.');
      });
      btns.append(btnSaveOne, btnRemove);
      header.append(info, btns);
      card.appendChild(header);

      if (song.warning) {
        card.appendChild(makeEl('div', 'viewer-notice', song.warning));
      }

      const grid = makeEl('div', 'pro6x-thumb-grid');
      for (let li = 0; li < song.slides.length; li++) {
        const sl = song.slides[li];
        const isCurrent = si === activeSongIdx && li === activeSlideIdx;
        const item = makeEl(
          'div',
          `pro6x-thumb-item${sl.included ? '' : ' excluded'}${isCurrent ? ' active' : ''}`
        );
        const wrap = makeEl('div', `pro6x-thumb-wrap ${previewBg}`);
        const img = document.createElement('img');
        img.alt = `${song.songName} Slide ${sl.index}`;
        img.dataset.song = song.id;
        img.dataset.slide = String(sl.index);
        wrap.appendChild(img);
        wrap.addEventListener('click', () => {
          activeSongIdx = si;
          activeSlideIdx = li;
          resultsEl.querySelectorAll('.pro6x-thumb-item').forEach((n) => n.classList.remove('active'));
          item.classList.add('active');
          renderStage(false);
        });

        const foot = makeEl('div', 'pro6x-thumb-foot');
        const lbl = document.createElement('label');
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = sl.included;
        cb.addEventListener('change', () => {
          sl.included = cb.checked;
          item.classList.toggle('excluded', !sl.included);
          const cnt = song.slides.filter((x) => x.included).length;
          info.querySelector('.pro6x-song-meta').textContent =
            `원본: ${song.sourceName} (${song.format.toUpperCase()}) · 슬라이드 ${cnt}/${song.slides.length}장 · 배경 없는 투명 슬라이드`;
          btnSaveOne.disabled = cnt === 0;
          renderStage(false);
        });
        lbl.append(cb, document.createTextNode(`Slide ${sl.index}`));
        foot.append(lbl, makeEl('span', '', '투명'));
        item.append(wrap, foot);
        grid.appendChild(item);
      }

      card.appendChild(grid);
      resultsEl.appendChild(card);
    }

    refreshThumbnails();
  }

  // ── Interactive 16:9 Stage Drag & Corner-Resize ───────────────────────────
  let dragMode = null; // null | 'move' | 'resize'
  let dragStartClientX = 0;
  let dragStartClientY = 0;
  let startOffsetX = 0;
  let startOffsetY = 0;
  let startScaleMul = 1;
  let startMouseX1080 = 0;
  let startMouseY1080 = 0;
  let startAnchorX1080 = CANVAS_W / 2;
  let startAnchorY1080 = CANVAS_H / 2;

  function beginStagePointer(e, mode) {
    if (e.button !== 0 || !currentRect || currentRect.w <= 0) return;
    e.preventDefault();
    e.stopPropagation();
    dragMode = mode;
    dragStartClientX = e.clientX;
    dragStartClientY = e.clientY;
    startOffsetX = opts.offsetX;
    startOffsetY = opts.offsetY;
    startScaleMul = opts.scaleMul;

    const vr = stageViewport.getBoundingClientRect();
    if (vr.width > 0 && vr.height > 0) {
      startMouseX1080 = ((e.clientX - vr.left) / vr.width) * CANVAS_W;
      startMouseY1080 = ((e.clientY - vr.top) / vr.height) * CANVAS_H;
    }
    startAnchorX1080 = currentRect.x + currentRect.w / 2;
    startAnchorY1080 =
      currentAnchor === 'bottom'
        ? currentRect.y + currentRect.h
        : currentAnchor === 'top'
          ? currentRect.y
          : currentRect.y + currentRect.h / 2;
  }

  dragBox.addEventListener('mousedown', (e) => {
    const handle = e.target.closest('.pro6x-handle');
    if (handle) {
      beginStagePointer(e, 'resize');
    } else {
      beginStagePointer(e, 'move');
    }
  });

  function onStageMouseMove(e) {
    if (!dragMode || destroyed) return;
    const vr = stageViewport.getBoundingClientRect();
    if (vr.width <= 0 || vr.height <= 0) return;
    const dx1080 = ((e.clientX - dragStartClientX) / vr.width) * CANVAS_W;
    const dy1080 = ((e.clientY - dragStartClientY) / vr.height) * CANVAS_H;

    if (dragMode === 'move') {
      let nextX = Math.round(startOffsetX + dx1080);
      // Gentle magnetic snap to horizontal center
      if (Math.abs(nextX) <= 12) {
        nextX = 0;
        centerGuide.hidden = false;
      } else {
        centerGuide.hidden = true;
      }
      opts.offsetX = clamp(nextX, -1200, 1200);
      opts.offsetY = clamp(Math.round(startOffsetY + dy1080), -900, 900);
    } else if (dragMode === 'resize') {
      const curMouseX1080 = ((e.clientX - vr.left) / vr.width) * CANVAS_W;
      const curMouseY1080 = ((e.clientY - vr.top) / vr.height) * CANVAS_H;
      const d0 = Math.max(20, Math.hypot(startMouseX1080 - startAnchorX1080, startMouseY1080 - startAnchorY1080));
      const d1 = Math.max(10, Math.hypot(curMouseX1080 - startAnchorX1080, curMouseY1080 - startAnchorY1080));
      opts.scaleMul = clamp(Math.round(startScaleMul * (d1 / d0) * 100) / 100, 0.3, 1.8);
    }

    syncTransformInputs();
    renderStage(true);
  }

  function onStageMouseUp() {
    if (!dragMode) return;
    dragMode = null;
    centerGuide.hidden = true;
    renderStage(false);
    scheduleThumbsRefresh();
  }

  stageViewport.addEventListener('wheel', (e) => {
    if (!getActiveSongAndSlide()) return;
    e.preventDefault();
    const step = e.deltaY < 0 ? 0.04 : -0.04;
    opts.scaleMul = clamp(Math.round((opts.scaleMul + step) * 100) / 100, 0.3, 1.8);
    syncTransformInputs();
    renderStage(true);
    scheduleThumbsRefresh();
  }, { passive: false });

  window.addEventListener('mousemove', onStageMouseMove);
  window.addEventListener('mouseup', onStageMouseUp);

  // ── Batch File Loading & Export ───────────────────────────────────────────
  async function loadFileRecords(records) {
    if (!records || records.length === 0) return;
    busy = true;
    syncButtons();
    const errors = [];
    let addedCount = 0;

    for (let i = 0; i < records.length; i++) {
      const rec = records[i];
      updateStatus(`불러오는 중 (${i + 1}/${records.length}): ${rec.name}`, Math.round((i / records.length) * 100));
      try {
        const song = await parseSongFile(rec, opts);
        songs.push(song);
        addedCount++;
      } catch (err) {
        errors.push(`${rec.name}: ${err.message || err}`);
      }
      await new Promise((r) => requestAnimationFrame(r));
    }

    if (activeSongIdx < 0 && songs.length > 0) {
      activeSongIdx = 0;
      activeSlideIdx = 0;
    }

    busy = false;
    syncButtons();
    renderSongCards();
    renderStage(false);

    if (errors.length > 0) {
      updateStatus(`추가 완료 (${addedCount}곡 성공, ${errors.length}곡 실패): ${errors.join(' | ')}`);
      onToast?.(`${addedCount}곡 추가, ${errors.length}곡 실패`, 3600);
    } else {
      const totalSlides = songs.reduce((a, s) => a + s.slides.length, 0);
      updateStatus(`준비 완료: 총 ${songs.length}곡 (${totalSlides}개 슬라이드) — 위치·크기·블러 투명도를 맞춘 뒤 저장하세요.`);
      onToast?.(`${addedCount}곡을 불러왔습니다.`);
    }
  }

  async function addFilesFromPaths(paths) {
    const scanned = await api.pro6xScanPaths(paths);
    if (!scanned || scanned.length === 0) {
      onToast?.('선택한 위치에 .pptx 또는 .ppt 파일이 없습니다.');
      return;
    }
    const records = [];
    for (const p of scanned) {
      try {
        const data = await api.readFile(p);
        records.push({ name: nfc(data.name), path: data.path, buffer: new Uint8Array(data.bytes) });
      } catch (err) {
        console.warn('Failed to read PPT/PPTX:', p, err);
      }
    }
    await loadFileRecords(records);
  }

  async function addFileData({ filePath = '', fileName, bytes }) {
    if (!fileName || !bytes) return;
    await loadFileRecords([{ name: nfc(fileName), path: filePath, buffer: new Uint8Array(bytes) }]);
  }

  async function reanalyzeAllSongs() {
    if (songs.length === 0 || busy) return;
    const saved = songs.map((s) => ({ name: s.sourceName, path: s.sourcePath, buffer: s.sourceBuffer }));
    songs = [];
    activeSongIdx = -1;
    activeSlideIdx = 0;
    await loadFileRecords(saved);
  }

  async function exportSingleSong(song) {
    if (busy) return;
    busy = true;
    syncButtons();
    try {
      updateStatus(`${song.songName}.pro6x 생성 중...`, 50);
      const out = await exportSongToPro6xBytes(song, opts);
      const res = await api.pro6xSaveFile({
        defaultName: out.fileName,
        bytes: out.bytes,
        ext: 'pro6x'
      });
      if (!res.canceled) {
        updateStatus(`저장 완료: ${res.savedPath}`);
        onToast?.(`${out.fileName} 저장 완료!`);
      } else {
        updateStatus(`총 ${songs.length}곡 대기 중`);
      }
    } catch (err) {
      updateStatus(`저장 실패: ${err.message}`);
      onToast?.(`저장 실패: ${err.message}`, 3500);
    } finally {
      busy = false;
      syncButtons();
    }
  }

  async function exportAllToFolder() {
    if (songs.length === 0 || busy) return;
    const picked = await api.pro6xChooseExportDir();
    if (picked.canceled || !picked.folderPath) return;

    busy = true;
    syncButtons();
    const errors = [];
    let savedCount = 0;

    for (let i = 0; i < songs.length; i++) {
      const song = songs[i];
      if (!song.slides.some((s) => s.included)) continue;
      updateStatus(`일괄 저장 중 (${i + 1}/${songs.length}): ${song.songName}.pro6x`, Math.round((i / songs.length) * 100));
      try {
        const out = await exportSongToPro6xBytes(song, opts);
        await api.pro6xWriteInDir({
          folderPath: picked.folderPath,
          fileName: out.fileName,
          bytes: out.bytes
        });
        savedCount++;
      } catch (err) {
        errors.push(`${song.songName}: ${err.message}`);
      }
      await new Promise((r) => requestAnimationFrame(r));
    }

    busy = false;
    lastSavedDir = picked.folderPath;
    syncButtons();

    if (errors.length > 0) {
      updateStatus(`일괄 저장 완료 (${savedCount}곡 성공, ${errors.length}곡 실패): ${errors.join(' | ')}`);
      onToast?.(`${savedCount}곡 저장, ${errors.length}곡 실패`, 4000);
    } else {
      updateStatus(`${savedCount}곡 일괄 저장 완료! → ${picked.folderPath}`);
      onToast?.(`${savedCount}개의 .pro6x 파일을 폴더에 저장했습니다!`, 3600);
    }
  }

  async function exportAllAsZip() {
    if (songs.length === 0 || busy) return;
    busy = true;
    syncButtons();
    try {
      const entries = [];
      for (let i = 0; i < songs.length; i++) {
        const song = songs[i];
        if (!song.slides.some((s) => s.included)) continue;
        updateStatus(`ZIP 생성 중 (${i + 1}/${songs.length}): ${song.songName}`, Math.round((i / songs.length) * 100));
        const out = await exportSongToPro6xBytes(song, opts);
        entries.push({ name: `pro6x/${out.fileName}`, data: out.bytes });
      }
      if (entries.length === 0) throw new Error('저장할 슬라이드가 없습니다.');
      const zipBytes = writeZip(entries);
      const res = await api.pro6xSaveFile({
        defaultName: 'PPT투명_변환_모음_Pro6x.zip',
        bytes: zipBytes,
        ext: 'zip'
      });
      if (!res.canceled) {
        updateStatus(`ZIP 저장 완료 (${entries.length}곡): ${res.savedPath}`);
        onToast?.(`전체 ZIP(${entries.length}곡) 저장 완료!`);
      } else {
        updateStatus(`총 ${songs.length}곡 대기 중`);
      }
    } catch (err) {
      updateStatus(`ZIP 저장 실패: ${err.message}`);
      onToast?.(`ZIP 저장 실패: ${err.message}`, 3500);
    } finally {
      busy = false;
      syncButtons();
    }
  }

  // ── Event Wiring ──────────────────────────────────────────────────────────
  suffixInput.addEventListener('input', () => {
    opts.suffix = suffixInput.value;
    suffixHint.textContent = `예: 내찬송.pptx → ${computeOutputName('내찬송.pptx', opts.suffix)}.pro6x`;
    if (songs.length > 0) {
      renderSongCards();
      renderStage(false);
    }
  });

  scaleRange.addEventListener('input', () => {
    opts.scaleMul = clamp(parseInt(scaleRange.value, 10) / 100, 0.3, 1.8);
    syncTransformInputs();
    renderStage(true);
  });
  scaleRange.addEventListener('change', () => {
    renderStage(false);
    scheduleThumbsRefresh();
  });

  btnResetTransform.addEventListener('click', () => {
    opts.scaleMul = 1.0;
    opts.offsetX = 0;
    opts.offsetY = 0;
    syncTransformInputs();
    renderStage(false);
    scheduleThumbsRefresh();
  });

  cloudCheck.addEventListener('change', () => {
    opts.cloudBacking = cloudCheck.checked;
    syncBlurInputs();
    renderStage(false);
    scheduleThumbsRefresh();
  });

  blurRange.addEventListener('input', () => {
    opts.cloudOpacity = clamp(parseInt(blurRange.value, 10) / 100, 0, 1);
    syncBlurInputs();
    renderStage(true);
  });
  blurRange.addEventListener('change', () => {
    renderStage(false);
    scheduleThumbsRefresh();
  });

  filterSel.addEventListener('change', () => { opts.filterMode = filterSel.value; });
  bgRemSel.addEventListener('change', () => { opts.bgRemoveMode = bgRemSel.value; });
  invCheck.addEventListener('change', () => { opts.invert = invCheck.checked; });
  btnReanalyze.addEventListener('click', reanalyzeAllSongs);

  btnAddFiles.addEventListener('click', async () => {
    const paths = await api.pro6xPickFiles();
    if (paths && paths.length > 0) await addFilesFromPaths(paths);
  });

  btnAddFolder.addEventListener('click', async () => {
    const res = await api.pro6xPickFolder();
    if (!res.canceled && res.filePaths && res.filePaths.length > 0) {
      await addFilesFromPaths(res.filePaths);
    }
  });

  btnExportDir.addEventListener('click', exportAllToFolder);
  btnExportZip.addEventListener('click', exportAllAsZip);
  btnOpenSaved.addEventListener('click', () => {
    if (lastSavedDir) api.pro6xOpenFolder(lastSavedDir);
  });
  btnClear.addEventListener('click', () => {
    songs = [];
    activeSongIdx = -1;
    activeSlideIdx = 0;
    renderSongCards();
    renderStage(false);
    syncButtons();
    updateStatus('대기 중 — .pptx 또는 .ppt 파일을 추가하거나 끌어다 놓으세요.');
  });

  btnPrevSlide.addEventListener('click', () => {
    if (activeSongIdx < 0) return;
    if (activeSlideIdx > 0) activeSlideIdx--;
    else if (activeSongIdx > 0) {
      activeSongIdx--;
      activeSlideIdx = Math.max(0, songs[activeSongIdx].slides.length - 1);
    }
    renderStage(false);
  });
  btnNextSlide.addEventListener('click', () => {
    if (activeSongIdx < 0) return;
    if (activeSlideIdx < songs[activeSongIdx].slides.length - 1) activeSlideIdx++;
    else if (activeSongIdx < songs.length - 1) {
      activeSongIdx++;
      activeSlideIdx = 0;
    }
    renderStage(false);
  });

  const setPreviewMode = (mode) => {
    previewBg = mode;
    btnBgDarkPip.classList.toggle('active', mode === 'dark-pip');
    btnBgChecker.classList.toggle('active', mode === 'checker');
    stageViewport.className = `pro6x-stage-viewport ${mode}`;
    resultsEl.querySelectorAll('.pro6x-thumb-wrap').forEach((w) => {
      w.className = `pro6x-thumb-wrap ${mode}`;
    });
    renderStage(false);
  };
  btnBgDarkPip.addEventListener('click', () => setPreviewMode('dark-pip'));
  btnBgChecker.addEventListener('click', () => setPreviewMode('checker'));

  // Dropzone clicks trigger native picker
  dropzone.addEventListener('click', async () => {
    const paths = await api.pro6xPickFiles();
    if (paths && paths.length > 0) await addFilesFromPaths(paths);
  });

  syncTransformInputs();
  syncBlurInputs();
  syncButtons();
  renderStage(false);

  const handle = {
    addFilesFromPaths,
    addFileData,
    async exportBatchToDir(folderPath) {
      const saved = [];
      for (const song of songs) {
        if (!song.slides.some((s) => s.included)) continue;
        const out = await exportSongToPro6xBytes(song, opts);
        const res = await api.pro6xWriteInDir({ folderPath, fileName: out.fileName, bytes: out.bytes });
        saved.push(res.savedPath);
      }
      return saved;
    },
    getStateSummary() {
      return {
        songCount: songs.length,
        opts: { ...opts },
        activeRect: currentRect,
        activeAnchor: currentAnchor
      };
    },
    destroy() {
      destroyed = true;
      clearTimeout(stageRenderTimer);
      clearTimeout(scheduleThumbsRefresh._timer);
      window.removeEventListener('mousemove', onStageMouseMove);
      window.removeEventListener('mouseup', onStageMouseUp);
      delete container.__chuPro6x;
    }
  };
  container.__chuPro6x = handle;
  return handle;
}
