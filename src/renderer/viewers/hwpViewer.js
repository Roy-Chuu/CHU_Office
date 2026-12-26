import initRhwp, { HwpDocument } from '@rhwp/core';
import rhwpWasmUrl from '@rhwp/core/rhwp_bg.wasm?url';
import { attachSmoothDragSelect } from '../dragSelect.js';

let rhwpInitPromise = null;

function ensureMeasureTextWidth() {
  if (typeof globalThis.measureTextWidth === 'function') return;
  let ctx = null;
  let lastFont = '';
  globalThis.measureTextWidth = (font, text) => {
    if (!ctx) {
      const canvas = document.createElement('canvas');
      ctx = canvas.getContext('2d');
    }
    if (font !== lastFont) {
      ctx.font = font;
      lastFont = font;
    }
    return ctx.measureText(text).width;
  };
}

async function ensureRhwpReady() {
  ensureMeasureTextWidth();
  if (!rhwpInitPromise) {
    rhwpInitPromise = initRhwp({ module_or_path: rhwpWasmUrl }).catch((err) => {
      rhwpInitPromise = null;
      throw err;
    });
  }
  return rhwpInitPromise;
}

function extractTextFromSvg(svgString) {
  const doc = new DOMParser().parseFromString(svgString, 'image/svg+xml');
  const textEls = Array.from(doc.querySelectorAll('text'));
  if (textEls.length === 0) return '';

  const items = [];
  for (const el of textEls) {
    const content = (el.textContent || '').replace(/\u00a0/g, ' ').trim();
    if (!content) continue;
    const x = parseFloat(el.getAttribute('x') || '0') || 0;
    const y = parseFloat(el.getAttribute('y') || '0') || 0;
    items.push({ x, y, text: content });
  }

  // Group into lines by approximate Y coordinate
  items.sort((a, b) => (Math.abs(a.y - b.y) > 4 ? a.y - b.y : a.x - b.x));
  const lines = [];
  let currentLine = [];
  let lastY = null;

  for (const item of items) {
    if (lastY === null || Math.abs(item.y - lastY) <= 5) {
      currentLine.push(item);
      if (lastY === null) lastY = item.y;
    } else {
      lines.push(currentLine.sort((a, b) => a.x - b.x).map((i) => i.text).join(' '));
      currentLine = [item];
      lastY = item.y;
    }
  }
  if (currentLine.length > 0) {
    lines.push(currentLine.sort((a, b) => a.x - b.x).map((i) => i.text).join(' '));
  }
  return lines.join('\n').trim();
}

function tryExtractUnicodeText(doc) {
  try {
    if (typeof doc.getTextFileUnicode === 'function') {
      const raw = doc.getTextFileUnicode();
      if (!raw) return '';
      try {
        const parsed = JSON.parse(raw);
        if (typeof parsed === 'string') return parsed.trim();
        if (parsed && typeof parsed.text === 'string') return parsed.text.trim();
        if (Array.isArray(parsed)) return parsed.join('\n').trim();
      } catch (_e) {
        return String(raw).trim();
      }
    }
  } catch (_err) {
    // fallback to SVG extraction
  }
  return '';
}

function getSvgBaseWidth(svgEl) {
  const vb = svgEl.getAttribute('viewBox');
  if (vb) {
    const parts = vb.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts[2] > 0) return parts[2];
  }
  const w = parseFloat(svgEl.getAttribute('width') || '');
  return Number.isFinite(w) && w > 0 ? w : 794;
}

export async function renderHwp({ bytes, container, api, onToast, onStatus }) {
  onStatus?.('한글 엔진(WASM) 초기화 중...');
  await ensureRhwpReady();

  onStatus?.('문서 분석 중...');
  const doc = new HwpDocument(new Uint8Array(bytes));
  if (typeof doc.setRenderCacheLimit === 'function') {
    doc.setRenderCacheLimit(8);
  }

  const pageCount = Math.max(1, doc.pageCount());
  let currentScale = 1;
  let currentMode = 'original'; // 'original' | 'text'
  let destroyed = false;

  const pageTexts = new Array(pageCount).fill('');
  const pageCards = [];

  const root = document.createElement('div');
  root.className = 'paper-stack';

  const textContainer = document.createElement('div');
  textContainer.className = 'paper-stack';
  textContainer.style.display = 'none';

  container.replaceChildren(root, textContainer);

  const applyScale = () => {
    for (const entry of pageCards) {
      entry.card.style.width = `${Math.round(entry.baseWidth * currentScale)}px`;
    }
    textContainer.style.fontSize = `${Math.round(14 * currentScale)}px`;
  };

  const renderPageAt = (idx) => {
    if (destroyed) return;
    const svgString = doc.renderPageSvg(idx);
    pageTexts[idx] = extractTextFromSvg(svgString);

    const card = document.createElement('div');
    card.className = 'paper-card hwp-page';
    card.innerHTML = svgString;

    const svgEl = card.querySelector('svg');
    const baseWidth = svgEl ? getSvgBaseWidth(svgEl) : 794;
    if (svgEl) {
      svgEl.setAttribute('preserveAspectRatio', 'xMidYMin meet');
      svgEl.style.width = '100%';
      svgEl.style.height = 'auto';
    }
    card.style.width = `${Math.round(baseWidth * currentScale)}px`;

    const badge = document.createElement('div');
    badge.className = 'paper-page-num';
    badge.textContent = `${idx + 1} / ${pageCount}`;
    card.appendChild(badge);

    root.appendChild(card);
    pageCards.push({ card, baseWidth });

    if (typeof doc.releasePageCache === 'function' && idx >= 8) {
      try { doc.releasePageCache(idx - 8); } catch (_e) {}
    }
  };

  // Render first few pages immediately, then progressively for large documents
  const immediateCount = Math.min(pageCount, 5);
  for (let i = 0; i < immediateCount; i++) {
    renderPageAt(i);
  }
  onStatus?.(`${pageCount}페이지 중 ${immediateCount}페이지 렌더링됨`);

  const unicodeText = tryExtractUnicodeText(doc);

  const populateTextMode = () => {
    textContainer.replaceChildren();
    const card = document.createElement('div');
    card.className = 'text-mode-card';
    const header = document.createElement('div');
    header.className = 'section-header';
    header.textContent = `텍스트 보기 / 복사 전용 (${pageCount}페이지)`;
    const pre = document.createElement('pre');
    pre.className = 'text-mode-pre';
    pre.textContent = getAllText() || '(추출된 텍스트가 없습니다.)';
    card.append(header, pre);
    textContainer.appendChild(card);
  };

  if (pageCount > immediateCount) {
    let nextIdx = immediateCount;
    const step = () => {
      if (destroyed || nextIdx >= pageCount) {
        if (!destroyed) {
          onStatus?.(`${pageCount}페이지`);
          if (currentMode === 'text') populateTextMode();
        }
        return;
      }
      const chunkEnd = Math.min(pageCount, nextIdx + 3);
      for (; nextIdx < chunkEnd; nextIdx++) {
        renderPageAt(nextIdx);
      }
      onStatus?.(`${pageCount}페이지 중 ${nextIdx}페이지 렌더링됨`);
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  } else {
    onStatus?.(`${pageCount}페이지`);
  }

  const dragSelect = attachSmoothDragSelect({
    pane: container,
    cardSelector: '.hwp-page',
    getTextElements: (card) => Array.from(card.querySelectorAll('svg text')),
    onCopy: (text) => api?.writeClipboardText?.(text),
    onToast
  });

  function getAllText() {
    if (unicodeText) return unicodeText;
    return pageTexts.filter(Boolean).join('\n\n--- 페이지 구분 ---\n\n');
  }

  return {
    viewModes: [
      { id: 'original', label: '원본 보기' },
      { id: 'text', label: '텍스트 보기' }
    ],
    getAllText,
    setZoom(scale) {
      dragSelect.clear();
      currentScale = scale;
      applyScale();
    },
    setViewMode(mode) {
      dragSelect.clear();
      currentMode = mode;
      if (mode === 'text') {
        populateTextMode();
        root.style.display = 'none';
        textContainer.style.display = 'flex';
      } else {
        root.style.display = 'flex';
        textContainer.style.display = 'none';
      }
    },
    destroy() {
      destroyed = true;
      dragSelect.destroy();
      try {
        doc.free();
      } catch (_err) {
        // ignore double free
      }
    }
  };
}
