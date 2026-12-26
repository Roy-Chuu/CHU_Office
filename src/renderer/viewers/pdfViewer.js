import * as pdfjsLib from 'pdfjs-dist';
import 'pdfjs-dist/web/pdf_viewer.css';
import { attachSmoothDragSelect } from '../dragSelect.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = './assets/pdf.worker.min.js';

const MAX_DEFAULT_SCALE = 1.15;
const MAX_RENDERED_PAGES = 16;

function extractCleanPdfPageText(textContent) {
  const items = textContent && Array.isArray(textContent.items) ? textContent.items : [];
  if (items.length === 0) return '';

  const parts = [];
  let prev = null;

  for (const item of items) {
    const str = typeof item.str === 'string' ? item.str : '';
    const tx = Array.isArray(item.transform) ? item.transform : [12, 0, 0, 12, 0, 0];
    const x = Number(tx[4]) || 0;
    const y = Number(tx[5]) || 0;
    const fontSize = Math.hypot(Number(tx[0]) || 0, Number(tx[1]) || 0) || Math.abs(Number(tx[3]) || 0) || 12;
    const width = Number(item.width) || 0;

    if (!str) {
      if (item.hasEOL && prev && parts.length > 0 && parts[parts.length - 1] !== '\n') {
        parts.push('\n');
        prev = { x, y, fontSize, width, str: '', endsWithSpace: true, hasEOL: true };
      }
      continue;
    }

    const startsWithSpace = /^\s/.test(str);
    const endsWithSpace = /\s$/.test(str);

    if (prev) {
      const refSize = Math.max(fontSize, prev.fontSize);
      const yDiff = Math.abs(y - prev.y);
      if (prev.hasEOL || yDiff > refSize * 0.6) {
        if (parts[parts.length - 1] !== '\n') {
          parts.push('\n');
        }
      } else if (!prev.endsWithSpace && !startsWithSpace) {
        const gap = x - (prev.x + prev.width);
        if (gap > refSize * 0.22 || gap < -refSize * 0.5) {
          parts.push(' ');
        }
      }
    }

    parts.push(str);
    prev = { x, y, fontSize, width, str, endsWithSpace, hasEOL: Boolean(item.hasEOL) };
  }

  return parts
    .join('')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function renderPdf({ bytes, container, api, onToast, onStatus }) {
  onStatus?.('PDF 문서 로딩 중...');
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(bytes),
    isEvalSupported: false
  });
  const pdfDoc = await loadingTask.promise;
  const pageCount = pdfDoc.numPages;

  const firstPage = await pdfDoc.getPage(1);
  const firstUnitVp = firstPage.getViewport({ scale: 1 });

  function computeBaseScale(unitVp) {
    const containerW =
      container.clientWidth ||
      container.parentElement?.clientWidth ||
      Math.max(360, window.innerWidth - 40);
    const availW = Math.max(320, containerW - 48);
    if (unitVp.width * MAX_DEFAULT_SCALE > availW) {
      return Math.max(0.4, availW / unitVp.width);
    }
    return MAX_DEFAULT_SCALE;
  }

  const baseScale = computeBaseScale(firstUnitVp);
  let currentZoomFactor = 1;
  let currentScale = baseScale;
  let destroyed = false;
  let renderGen = 0;
  let renderTick = 0;
  let queueRunning = false;

  const pageTexts = new Array(pageCount).fill(null);
  const pageUnitSizes = new Array(pageCount).fill(null);
  pageUnitSizes[0] = { width: firstUnitVp.width, height: firstUnitVp.height };

  const visiblePages = new Set();
  const renderedPages = new Map(); // pageNum -> lastRenderTick
  const pendingQueue = [];
  const pendingSet = new Set();
  const slotEls = new Array(pageCount);

  let textExtractPromise = null;
  let lastSearchQuery = '';
  let searchHits = [];
  let searchIndex = -1;
  let activeHitPage = 0;

  const stack = document.createElement('div');
  stack.className = 'paper-stack';
  container.replaceChildren(stack);

  function sizeSlotElement(slot, pageNum) {
    const unit = pageUnitSizes[pageNum - 1] || pageUnitSizes[0];
    slot.style.width = `${Math.floor(unit.width * currentScale)}px`;
    slot.style.height = `${Math.floor(unit.height * currentScale)}px`;
  }

  function clearSlotContent(pageNum) {
    const slot = slotEls[pageNum - 1];
    if (!slot) return;
    const canvases = slot.querySelectorAll('canvas');
    for (const c of canvases) {
      c.width = 0;
      c.height = 0;
    }
    const badge = document.createElement('div');
    badge.className = 'paper-page-num';
    badge.textContent = `${pageNum} / ${pageCount}`;
    slot.replaceChildren(badge);
    renderedPages.delete(pageNum);
  }

  for (let p = 1; p <= pageCount; p++) {
    const slot = document.createElement('div');
    slot.className = 'pdf-page paper-card';
    slot.dataset.page = String(p);
    sizeSlotElement(slot, p);

    const badge = document.createElement('div');
    badge.className = 'paper-page-num';
    badge.textContent = `${p} / ${pageCount}`;
    slot.appendChild(badge);

    slotEls[p - 1] = slot;
    stack.appendChild(slot);
  }

  function evictOldPages(keepPage) {
    if (renderedPages.size <= MAX_RENDERED_PAGES) return;
    const candidates = [];
    for (const [p, tick] of renderedPages.entries()) {
      if (p === keepPage || visiblePages.has(p)) continue;
      candidates.push({ p, tick });
    }
    candidates.sort((a, b) => a.tick - b.tick);
    let i = 0;
    while (renderedPages.size > MAX_RENDERED_PAGES && i < candidates.length) {
      clearSlotContent(candidates[i].p);
      i++;
    }
  }

  async function renderPageSlot(pageNum, myGen) {
    if (destroyed || myGen !== renderGen) return;
    const slot = slotEls[pageNum - 1];
    if (!slot) return;
    if (renderedPages.has(pageNum)) {
      renderedPages.set(pageNum, ++renderTick);
      return;
    }

    const page = pageNum === 1 ? firstPage : await pdfDoc.getPage(pageNum);
    if (destroyed || myGen !== renderGen) return;

    const unitVp = page.getViewport({ scale: 1 });
    pageUnitSizes[pageNum - 1] = { width: unitVp.width, height: unitVp.height };

    const viewport = page.getViewport({ scale: currentScale });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = Math.floor(viewport.width);
    const cssH = Math.floor(viewport.height);

    slot.style.width = `${cssW}px`;
    slot.style.height = `${cssH}px`;

    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width * dpr);
    canvas.height = Math.floor(viewport.height * dpr);
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;

    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const textLayerDiv = document.createElement('div');
    textLayerDiv.className = 'textLayer';
    textLayerDiv.style.setProperty('--scale-factor', String(viewport.scale));
    textLayerDiv.style.width = `${cssW}px`;
    textLayerDiv.style.height = `${cssH}px`;

    const badge = document.createElement('div');
    badge.className = 'paper-page-num';
    badge.textContent = `${pageNum} / ${pageCount}`;

    slot.replaceChildren(canvas, textLayerDiv, badge);

    await page.render({ canvasContext: ctx, viewport }).promise;
    if (destroyed || myGen !== renderGen) {
      canvas.width = 0;
      canvas.height = 0;
      return;
    }

    const textContent = await page.getTextContent();
    if (destroyed || myGen !== renderGen) return;

    if (pageTexts[pageNum - 1] === null) {
      pageTexts[pageNum - 1] = extractCleanPdfPageText(textContent);
    }

    const textTask = pdfjsLib.renderTextLayer({
      textContentSource: textContent,
      container: textLayerDiv,
      viewport,
      textDivs: []
    });
    if (textTask && textTask.promise) {
      await textTask.promise;
    }
    if (destroyed || myGen !== renderGen) return;

    renderedPages.set(pageNum, ++renderTick);
    evictOldPages(pageNum);
  }

  function enqueuePage(pageNum, highPriority = false) {
    if (destroyed || renderedPages.has(pageNum)) return;
    if (pendingSet.has(pageNum)) {
      if (highPriority) {
        const idx = pendingQueue.indexOf(pageNum);
        if (idx > 0) {
          pendingQueue.splice(idx, 1);
          pendingQueue.unshift(pageNum);
        }
      }
      return;
    }
    if (highPriority) {
      pendingQueue.unshift(pageNum);
    } else {
      pendingQueue.push(pageNum);
    }
    pendingSet.add(pageNum);
    drainQueue();
  }

  async function drainQueue() {
    if (queueRunning || destroyed) return;
    queueRunning = true;
    const myGen = renderGen;
    try {
      while (!destroyed && myGen === renderGen && pendingQueue.length > 0) {
        const nextPage = pendingQueue.shift();
        pendingSet.delete(nextPage);
        if (renderedPages.has(nextPage)) continue;
        // Skip pages that scrolled far out of view unless there's a search highlight on them
        if (!visiblePages.has(nextPage) && nextPage !== activeHitPage && renderedPages.size >= MAX_RENDERED_PAGES) {
          continue;
        }
        try {
          await renderPageSlot(nextPage, myGen);
        } catch (err) {
          console.error(`PDF page ${nextPage} render failed:`, err);
        }
      }
    } finally {
      queueRunning = false;
      if (!destroyed && pendingQueue.length > 0) {
        drainQueue();
      }
    }
  }

  const observer = new IntersectionObserver(
    (entries) => {
      if (destroyed) return;
      for (const entry of entries) {
        const p = parseInt(entry.target.dataset.page || '0', 10);
        if (!p) continue;
        if (entry.isIntersecting) {
          visiblePages.add(p);
          if (!renderedPages.has(p)) {
            enqueuePage(p, true);
          } else {
            renderedPages.set(p, ++renderTick);
          }
        } else {
          visiblePages.delete(p);
        }
      }
    },
    {
      root: container,
      rootMargin: '800px 0px'
    }
  );

  for (const slot of slotEls) {
    observer.observe(slot);
  }

  async function ensureAllTextsExtracted() {
    if (pageTexts.every((t) => t !== null)) return;
    if (textExtractPromise) return textExtractPromise;

    textExtractPromise = (async () => {
      const missingCount = pageTexts.filter((t) => t === null).length;
      const showProgress = missingCount > 8;
      let done = 0;

      for (let p = 1; p <= pageCount; p++) {
        if (destroyed) return;
        if (pageTexts[p - 1] !== null) continue;
        const page = p === 1 ? firstPage : await pdfDoc.getPage(p);
        if (destroyed) return;
        const tc = await page.getTextContent();
        if (destroyed) return;
        pageTexts[p - 1] = extractCleanPdfPageText(tc);
        done++;
        if (showProgress && (done === 1 || done % 10 === 0 || done === missingCount)) {
          onStatus?.(`텍스트 추출 중 (${done}/${missingCount})...`);
        }
      }
      if (!destroyed) {
        onStatus?.(`${pageCount}페이지`);
      }
    })().finally(() => {
      textExtractPromise = null;
    });

    return textExtractPromise;
  }

  function clearHitHighlight() {
    if (activeHitPage > 0) {
      const prevSlot = slotEls[activeHitPage - 1];
      if (prevSlot) prevSlot.classList.remove('pdf-search-hit');
      activeHitPage = 0;
    }
  }

  const dragSelect = attachSmoothDragSelect({
    pane: container,
    cardSelector: '.pdf-page',
    getTextElements: (card) => Array.from(card.querySelectorAll('.textLayer span')),
    onCopy: (text) => api?.writeClipboardText?.(text),
    onToast
  });

  // Render page 1 eagerly so initial paint is crisp & immediate
  visiblePages.add(1);
  await renderPageSlot(1, renderGen);
  if (!destroyed) {
    onStatus?.(`${pageCount}페이지`);
    if (pageCount >= 2) {
      enqueuePage(2, false);
    }
  }

  return {
    async getAllText() {
      await ensureAllTextsExtracted();
      return pageTexts.filter(Boolean).join('\n\n');
    },
    async search(query, { forward = true, isNewSearch = true } = {}) {
      const q = String(query || '').trim();
      if (!q) {
        lastSearchQuery = '';
        searchHits = [];
        searchIndex = -1;
        clearHitHighlight();
        return { matches: 0, activeMatchOrdinal: 0 };
      }

      const lowerQ = q.toLowerCase();
      if (isNewSearch || lowerQ !== lastSearchQuery) {
        await ensureAllTextsExtracted();
        if (destroyed) return { matches: 0, activeMatchOrdinal: 0 };
        lastSearchQuery = lowerQ;
        searchHits = [];
        for (let p = 1; p <= pageCount; p++) {
          const text = (pageTexts[p - 1] || '').toLowerCase();
          if (!text) continue;
          let pos = 0;
          while ((pos = text.indexOf(lowerQ, pos)) !== -1) {
            searchHits.push({ pageNum: p, offset: pos });
            pos += lowerQ.length;
          }
        }
        searchIndex = searchHits.length > 0 ? 0 : -1;
      } else if (searchHits.length > 0) {
        searchIndex =
          (searchIndex + (forward ? 1 : -1) + searchHits.length) % searchHits.length;
      }

      clearHitHighlight();
      if (searchHits.length === 0) {
        return { matches: 0, activeMatchOrdinal: 0 };
      }

      const hit = searchHits[searchIndex];
      activeHitPage = hit.pageNum;
      const slot = slotEls[hit.pageNum - 1];
      if (slot) {
        slot.classList.add('pdf-search-hit');
        slot.scrollIntoView({ block: 'center', behavior: 'auto' });
      }
      visiblePages.add(hit.pageNum);
      try {
        await renderPageSlot(hit.pageNum, renderGen);
      } catch (err) {
        console.error('PDF search page render failed:', err);
      }

      return {
        matches: searchHits.length,
        activeMatchOrdinal: searchIndex + 1
      };
    },
    clearSearch() {
      lastSearchQuery = '';
      searchHits = [];
      searchIndex = -1;
      clearHitHighlight();
    },
    setZoom(zoomFactor) {
      dragSelect.clear();
      const prevScrollRatio =
        container.scrollHeight > 0 ? container.scrollTop / container.scrollHeight : 0;

      currentZoomFactor = zoomFactor;
      currentScale = Math.max(0.35, Math.min(3.5, baseScale * currentZoomFactor));
      renderGen++;
      pendingQueue.length = 0;
      pendingSet.clear();

      for (let p = 1; p <= pageCount; p++) {
        clearSlotContent(p);
        sizeSlotElement(slotEls[p - 1], p);
      }

      if (prevScrollRatio > 0) {
        container.scrollTop = Math.floor(container.scrollHeight * prevScrollRatio);
      }

      const toRender = Array.from(visiblePages).sort((a, b) => a - b);
      if (toRender.length === 0) toRender.push(1);
      for (const p of toRender) {
        enqueuePage(p, false);
      }
    },
    destroy() {
      destroyed = true;
      renderGen++;
      dragSelect.destroy();
      observer.disconnect();
      pendingQueue.length = 0;
      pendingSet.clear();
      for (let p = 1; p <= pageCount; p++) {
        clearSlotContent(p);
      }
      try {
        pdfDoc.destroy();
      } catch (_err) {
        // ignore
      }
    }
  };
}
