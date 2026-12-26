const INTERACTIVE_SELECTOR = 'button, input, textarea, select, a, .chu-copy-fab, .viewer-notice, .viewer-error';
const OVERLAY_CLASS = 'chu-sel-overlay';
const BAND_CLASS = 'chu-sel-band';
const FAB_CLASS = 'chu-copy-fab';
const AUTO_SCROLL_EDGE = 48;
const AUTO_SCROLL_MAX_SPEED = 22;

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function getFontSize(el) {
  try {
    const cs = window.getComputedStyle(el);
    const fs = parseFloat(cs.fontSize || '14');
    return Number.isFinite(fs) && fs > 0 ? fs : 14;
  } catch (_e) {
    return 14;
  }
}

function getRawText(el) {
  return (el.textContent || '').replace(/\u00a0/g, ' ');
}

function getElementLocalRect(el, cardRect) {
  let rect = null;
  try {
    if (el.getClientRects) {
      const rects = el.getClientRects();
      if (rects && rects.length > 0) {
        let minL = Infinity;
        let minT = Infinity;
        let maxR = -Infinity;
        let maxB = -Infinity;
        for (const r of rects) {
          if (r.width === 0 && r.height === 0) continue;
          if (r.left < minL) minL = r.left;
          if (r.top < minT) minT = r.top;
          if (r.right > maxR) maxR = r.right;
          if (r.bottom > maxB) maxB = r.bottom;
        }
        if (minL < maxR && minT < maxB) {
          rect = { left: minL, top: minT, right: maxR, bottom: maxB };
        }
      }
    }
  } catch (_e) {}

  if (!rect) {
    try {
      const b = el.getBoundingClientRect();
      if (b.width > 0 || b.height > 0) {
        rect = { left: b.left, top: b.top, right: b.right, bottom: b.bottom };
      }
    } catch (_e) {}
  }

  if (!rect) return null;
  const w = rect.right - rect.left;
  const h = rect.bottom - rect.top;
  if (w < 0.5 && h < 0.5) return null;

  return {
    left: rect.left - cardRect.left,
    top: rect.top - cardRect.top,
    right: rect.right - cardRect.left,
    bottom: rect.bottom - cardRect.top,
    midY: (rect.top + rect.bottom) / 2 - cardRect.top,
    width: w,
    height: Math.max(h, 12)
  };
}

function collectTextNodes(el) {
  const nodes = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    if (node.nodeValue && node.nodeValue.length > 0) {
      nodes.push(node);
    }
  }
  return nodes;
}

function charOffsetAtX(run, targetCardX, cardRect) {
  const str = run.text;
  const len = str.length;
  if (len === 0) return 0;
  if (targetCardX <= run.left) return 0;
  if (targetCardX >= run.right) return len;

  const nodes = collectTextNodes(run.el);
  if (nodes.length === 1 && nodes[0].nodeValue === str) {
    const textNode = nodes[0];
    const range = document.createRange();
    let bestOffset = 0;
    let lo = 0;
    let hi = len;
    let validRange = false;

    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      try {
        range.setStart(textNode, 0);
        range.setEnd(textNode, mid);
        const br = range.getBoundingClientRect();
        if (br.width > 0 || mid === 0) {
          validRange = true;
          const rightX = mid === 0 ? run.left : br.right - cardRect.left;
          if (rightX <= targetCardX) {
            bestOffset = mid;
            lo = mid + 1;
          } else {
            hi = mid - 1;
          }
        } else {
          break;
        }
      } catch (_e) {
        validRange = false;
        break;
      }
    }

    if (validRange) {
      // Check midpoint rounding to feel snappy at character edges
      if (bestOffset < len) {
        try {
          range.setStart(textNode, bestOffset);
          range.setEnd(textNode, bestOffset + 1);
          const cr = range.getBoundingClientRect();
          if (cr.width > 0) {
            const charMid = (cr.left + cr.right) / 2 - cardRect.left;
            if (targetCardX >= charMid) bestOffset++;
          }
        } catch (_e) {}
      }
      return clamp(bestOffset, 0, len);
    }
  }

  // Proportional fallback (for SVG <text> or multi-tspan nodes)
  const ratio = clamp((targetCardX - run.left) / Math.max(1, run.width), 0, 1);
  return Math.round(ratio * len);
}

function buildLinesFromCard(card, cardRect, getTextElements) {
  const els = getTextElements(card) || [];
  const runs = [];

  for (const el of els) {
    if (!el || !el.isConnected) continue;
    const raw = getRawText(el);
    if (!raw.trim()) continue;
    const rect = getElementLocalRect(el, cardRect);
    if (!rect) continue;
    runs.push({
      el,
      text: raw,
      fontSize: getFontSize(el),
      ...rect
    });
  }

  runs.sort((a, b) => (Math.abs(a.midY - b.midY) > 6 ? a.midY - b.midY : a.left - b.left));

  const lines = [];
  for (const run of runs) {
    let matched = null;
    for (let i = lines.length - 1; i >= Math.max(0, lines.length - 6); i--) {
      const line = lines[i];
      const tol = Math.max(run.height, line.height) * 0.55;
      if (Math.abs(run.midY - line.midY) <= tol) {
        matched = line;
        break;
      }
    }
    if (matched) {
      matched.runs.push(run);
      matched.top = Math.min(matched.top, run.top);
      matched.bottom = Math.max(matched.bottom, run.bottom);
      matched.left = Math.min(matched.left, run.left);
      matched.right = Math.max(matched.right, run.right);
      matched.midY = (matched.top + matched.bottom) / 2;
      matched.height = matched.bottom - matched.top;
    } else {
      lines.push({
        runs: [run],
        top: run.top,
        bottom: run.bottom,
        left: run.left,
        right: run.right,
        midY: run.midY,
        height: run.height
      });
    }
  }

  lines.sort((a, b) => a.midY - b.midY);
  for (const line of lines) {
    line.runs.sort((a, b) => a.left - b.left);
  }
  return lines;
}

function joinLineRunsText(pieces) {
  let out = '';
  let prev = null;
  for (const piece of pieces) {
    if (!piece.str) continue;
    const startsWithSpace = /^\s/.test(piece.str);
    const endsWithSpace = /\s$/.test(piece.str);
    if (prev && !prev.endsWithSpace && !startsWithSpace) {
      const refSize = Math.max(prev.fontSize, piece.fontSize, 10);
      const gap = piece.left - prev.right;
      if (gap > refSize * 0.22 || gap < -refSize * 0.5) {
        out += ' ';
      }
    }
    out += piece.str;
    prev = { right: piece.right, fontSize: piece.fontSize, endsWithSpace };
  }
  return out.replace(/[ \t]+$/g, '').trim();
}

function extractLineText(line, minX, maxX, clipStart, clipEnd, cardRect) {
  const pieces = [];
  for (const run of line.runs) {
    if (clipStart && run.right < minX) continue;
    if (clipEnd && run.left > maxX) continue;

    let s = 0;
    let e = run.text.length;
    if (clipStart && run.left < minX && run.right >= minX) {
      s = charOffsetAtX(run, minX, cardRect);
    }
    if (clipEnd && run.left <= maxX && run.right > maxX) {
      e = charOffsetAtX(run, maxX, cardRect);
    }
    if (e <= s) continue;
    pieces.push({
      str: run.text.slice(s, e),
      left: run.left,
      right: run.right,
      fontSize: run.fontSize
    });
  }
  return joinLineRunsText(pieces);
}

function findLineIndexAtY(lines, y) {
  if (lines.length === 0) return -1;
  for (let i = 0; i < lines.length; i++) {
    const pad = Math.max(4, lines[i].height * 0.25);
    if (y >= lines[i].top - pad && y <= lines[i].bottom + pad) {
      return i;
    }
  }
  // Nearest line fallback
  let best = 0;
  let bestDist = Infinity;
  for (let i = 0; i < lines.length; i++) {
    const d = Math.abs(y - lines[i].midY);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  }
  return best;
}

function getWordRangeAt(line, x, cardRect) {
  for (const run of line.runs) {
    if (x < run.left - 4 || x > run.right + 4) continue;
    const str = run.text;
    const idx = clamp(charOffsetAtX(run, x, cardRect), 0, Math.max(0, str.length - 1));
    const isSep = (ch) => /[\s.,;:!?()[\]{}<>"'`~·/\\|+=*&^%$#@]/.test(ch);
    let s = idx;
    let e = idx;
    while (s > 0 && !isSep(str[s - 1])) s--;
    while (e < str.length && !isSep(str[e])) e++;
    if (e > s) {
      const ratioS = s / Math.max(1, str.length);
      const ratioE = e / Math.max(1, str.length);
      return {
        text: str.slice(s, e).trim(),
        left: run.left + run.width * ratioS,
        right: run.left + run.width * ratioE,
        top: run.top,
        bottom: run.bottom
      };
    }
  }
  return null;
}

export function attachSmoothDragSelect({ pane, cardSelector, getTextElements, onCopy, onToast }) {
  let destroyed = false;
  let dragging = false;
  let anchor = null; // { x, y } in pane scroll coords
  let current = null; // { x, y } in pane scroll coords
  let lastClientX = 0;
  let lastClientY = 0;
  let autoScrollRaf = null;
  let selectedText = '';
  let activeOverlays = [];
  let fabEl = null;

  pane.classList.add('chu-drag-host');

  function clearOverlays() {
    for (const ov of activeOverlays) {
      ov.remove();
    }
    activeOverlays = [];
  }

  function removeFab() {
    if (fabEl) {
      fabEl.remove();
      fabEl = null;
    }
  }

  function clear() {
    clearOverlays();
    removeFab();
    selectedText = '';
    pane.__chuSelectedText = '';
  }

  function clientToPane(clientX, clientY) {
    const r = pane.getBoundingClientRect();
    return {
      x: clientX - r.left + pane.scrollLeft,
      y: clientY - r.top + pane.scrollTop
    };
  }

  function ensureCardOverlay(card) {
    let ov = card.querySelector(`:scope > .${OVERLAY_CLASS}`);
    if (!ov) {
      ov = document.createElement('div');
      ov.className = OVERLAY_CLASS;
      card.appendChild(ov);
    } else {
      ov.replaceChildren();
    }
    activeOverlays.push(ov);
    return ov;
  }

  function appendBand(ov, left, top, width, height, scaleX, scaleY) {
    if (width <= 0.5 || height <= 0.5) return;
    const div = document.createElement('div');
    div.className = BAND_CLASS;
    div.style.left = `${left / scaleX}px`;
    div.style.top = `${top / scaleY}px`;
    div.style.width = `${width / scaleX}px`;
    div.style.height = `${height / scaleY}px`;
    ov.appendChild(div);
  }

  function getOrderedRange(a, b) {
    if (a.y < b.y - 4) return { start: a, end: b };
    if (b.y < a.y - 4) return { start: b, end: a };
    return a.x <= b.x ? { start: a, end: b } : { start: b, end: a };
  }

  function showFab(endPaneX, endPaneY) {
    removeFab();
    if (!selectedText) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = FAB_CLASS;
    btn.textContent = `복사 (${selectedText.length.toLocaleString()}자)`;
    btn.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      e.preventDefault();
    });
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const text = selectedText;
      Promise.resolve(onCopy?.(text))
        .then(() => {
          onToast?.(`선택한 텍스트(${text.length.toLocaleString()}자)를 복사했습니다.`);
          removeFab();
        })
        .catch((err) => {
          onToast?.(`복사 실패: ${err.message}`);
        });
    });

    const maxLeft = Math.max(8, pane.scrollWidth - 140);
    btn.style.left = `${clamp(endPaneX - 40, 8, maxLeft)}px`;
    btn.style.top = `${Math.max(8, endPaneY + 14)}px`;
    pane.appendChild(btn);
    fabEl = btn;
  }

  function renderSelection() {
    if (!anchor || !current) return;
    clearOverlays();

    const { start, end } = getOrderedRange(anchor, current);
    const paneRect = pane.getBoundingClientRect();
    const cards = Array.from(pane.querySelectorAll(cardSelector)).filter(
      (c) => c.offsetParent !== null
    );
    if (cards.length === 0) return;

    // Collect cards overlapped vertically by [start.y, end.y]
    const overlapped = [];
    for (const card of cards) {
      const cr = card.getBoundingClientRect();
      const cardTop = cr.top - paneRect.top + pane.scrollTop;
      const cardBottom = cr.bottom - paneRect.top + pane.scrollTop;
      const cardLeft = cr.left - paneRect.left + pane.scrollLeft;
      if (cardBottom >= start.y && cardTop <= end.y) {
        overlapped.push({ card, cr, cardTop, cardBottom, cardLeft });
      }
    }

    // If dragging solely inside inter-card margin, pick closest card if tiny gap
    if (overlapped.length === 0) {
      return;
    }

    const collectedPageTexts = [];

    for (let idx = 0; idx < overlapped.length; idx++) {
      const { card, cr, cardTop, cardLeft } = overlapped[idx];
      const isFirst = idx === 0;
      const isLast = idx === overlapped.length - 1;
      const scaleX = card.offsetWidth > 0 ? cr.width / card.offsetWidth : 1;
      const scaleY = card.offsetHeight > 0 ? cr.height / card.offsetHeight : 1;

      const sX = isFirst ? clamp(start.x - cardLeft, 0, cr.width) : 0;
      const sY = isFirst ? clamp(start.y - cardTop, 0, cr.height) : 0;
      const eX = isLast ? clamp(end.x - cardLeft, 0, cr.width) : cr.width;
      const eY = isLast ? clamp(end.y - cardTop, 0, cr.height) : cr.height;

      const lines = buildLinesFromCard(card, cr, getTextElements);
      const ov = ensureCardOverlay(card);

      // Compute card horizontal content band (continuous highlight across spaces & blank margins)
      let bandLeft = Math.min(24, cr.width * 0.05);
      let bandRight = Math.max(cr.width - 24, cr.width * 0.95);
      if (lines.length > 0) {
        let minL = Infinity;
        let maxR = -Infinity;
        for (const l of lines) {
          if (l.left < minL) minL = l.left;
          if (l.right > maxR) maxR = l.right;
        }
        bandLeft = Math.max(0, minL - 6);
        bandRight = Math.min(cr.width, maxR + 6);
      }

      if (isFirst && isLast) {
        const dy = Math.abs(eY - sY);
        const startLineIdx = findLineIndexAtY(lines, sY);
        const endLineIdx = findLineIndexAtY(lines, eY);

        const sameVisualLine =
          lines.length > 0 &&
          startLineIdx === endLineIdx &&
          sY >= lines[startLineIdx].top - 12 &&
          eY <= lines[startLineIdx].bottom + 12;

        if (sameVisualLine) {
          const l = lines[startLineIdx];
          const x1 = Math.min(sX, eX);
          const x2 = Math.max(sX, eX);
          const top = l.top - 3;
          const height = Math.max(20, l.height + 6);
          appendBand(ov, x1, top, x2 - x1, height, scaleX, scaleY);
          const t = extractLineText(l, x1, x2, true, true, cr);
          if (t) collectedPageTexts.push(t);
        } else if (dy < 22 && (startLineIdx === -1 || startLineIdx === endLineIdx)) {
          // Single-line continuous drag across empty space or heading
          const x1 = Math.min(sX, eX);
          const x2 = Math.max(sX, eX);
          const midY = (sY + eY) / 2;
          appendBand(ov, x1, Math.max(0, midY - 11), x2 - x1, 22, scaleX, scaleY);
        } else if (lines.length === 0) {
          // Blank / image-only card: draw smooth unbroken rectangle
          const top = Math.min(sY, eY);
          const height = Math.max(20, Math.abs(eY - sY));
          appendBand(ov, bandLeft, top, bandRight - bandLeft, height, scaleX, scaleY);
        } else {
          // Multi-line continuous drag on one card
          const firstLine = lines[startLineIdx];
          const lastLine = lines[endLineIdx];

          const topBandTop = Math.min(sY - 10, firstLine.top - 3);
          const topBandBottom = Math.max(sY + 10, firstLine.bottom + 3);
          const botBandTop = Math.min(eY - 10, lastLine.top - 3);
          const botBandBottom = Math.max(eY + 10, lastLine.bottom + 3);

          const startBandL = clamp(Math.min(sX, bandRight), 0, cr.width);
          const endBandR = clamp(Math.max(eX, bandLeft), 0, cr.width);

          if (endLineIdx <= startLineIdx || botBandTop <= topBandBottom) {
            // Very close two lines — draw seamlessly touching bands
            const topH = Math.max(20, (botBandTop > topBandTop ? botBandTop : topBandBottom) - topBandTop);
            appendBand(ov, startBandL, topBandTop, Math.max(0, bandRight - startBandL), topH, scaleX, scaleY);
            if (botBandBottom > botBandTop) {
              appendBand(ov, bandLeft, Math.max(topBandTop, botBandTop), Math.max(0, endBandR - bandLeft), botBandBottom - Math.max(topBandTop, botBandTop), scaleX, scaleY);
            }
          } else {
            // Top partial band
            appendBand(ov, startBandL, topBandTop, Math.max(0, bandRight - startBandL), topBandBottom - topBandTop, scaleX, scaleY);
            // Solid unbroken middle block spanning all intermediate lines & blank gaps!
            appendBand(ov, bandLeft, topBandBottom, Math.max(0, bandRight - bandLeft), botBandTop - topBandBottom, scaleX, scaleY);
            // Bottom partial band
            appendBand(ov, bandLeft, botBandTop, Math.max(0, endBandR - bandLeft), botBandBottom - botBandTop, scaleX, scaleY);
          }

          const lineTexts = [];
          for (let li = startLineIdx; li <= endLineIdx; li++) {
            const line = lines[li];
            const clipStart = li === startLineIdx;
            const clipEnd = li === endLineIdx;
            const t = extractLineText(line, clipStart ? sX : 0, clipEnd ? eX : cr.width, clipStart, clipEnd, cr);
            if (t) lineTexts.push(t);
          }
          if (lineTexts.length > 0) collectedPageTexts.push(lineTexts.join('\n'));
        }
      } else if (isFirst) {
        // Multi-page drag: start card → down to bottom
        const startLineIdx = findLineIndexAtY(lines, sY);
        const startBandTop = startLineIdx >= 0 ? Math.min(sY - 10, lines[startLineIdx].top - 3) : Math.max(0, sY - 10);
        const startBandBottom = startLineIdx >= 0 ? Math.max(sY + 10, lines[startLineIdx].bottom + 3) : Math.min(cr.height, startBandTop + 22);
        const startBandL = clamp(Math.min(sX, bandRight), 0, cr.width);

        appendBand(ov, startBandL, startBandTop, Math.max(0, bandRight - startBandL), startBandBottom - startBandTop, scaleX, scaleY);
        const restBottom = lines.length > 0 ? Math.max(lines[lines.length - 1].bottom + 6, cr.height - 12) : cr.height - 12;
        if (restBottom > startBandBottom) {
          appendBand(ov, bandLeft, startBandBottom, Math.max(0, bandRight - bandLeft), restBottom - startBandBottom, scaleX, scaleY);
        }

        if (startLineIdx >= 0) {
          const lineTexts = [];
          for (let li = startLineIdx; li < lines.length; li++) {
            const clipStart = li === startLineIdx;
            const t = extractLineText(lines[li], clipStart ? sX : 0, cr.width, clipStart, false, cr);
            if (t) lineTexts.push(t);
          }
          if (lineTexts.length > 0) collectedPageTexts.push(lineTexts.join('\n'));
        }
      } else if (isLast) {
        // Multi-page drag: top → end card cursor
        const endLineIdx = findLineIndexAtY(lines, eY);
        const topStart = lines.length > 0 ? Math.min(lines[0].top - 6, 12) : 12;
        const endBandTop = endLineIdx >= 0 ? Math.min(eY - 10, lines[endLineIdx].top - 3) : Math.max(topStart, eY - 10);
        const endBandBottom = endLineIdx >= 0 ? Math.max(eY + 10, lines[endLineIdx].bottom + 3) : Math.min(cr.height, endBandTop + 22);
        const endBandR = clamp(Math.max(eX, bandLeft), 0, cr.width);

        if (endBandTop > topStart) {
          appendBand(ov, bandLeft, topStart, Math.max(0, bandRight - bandLeft), endBandTop - topStart, scaleX, scaleY);
        }
        appendBand(ov, bandLeft, endBandTop, Math.max(0, endBandR - bandLeft), endBandBottom - endBandTop, scaleX, scaleY);

        if (endLineIdx >= 0) {
          const lineTexts = [];
          for (let li = 0; li <= endLineIdx; li++) {
            const clipEnd = li === endLineIdx;
            const t = extractLineText(lines[li], 0, clipEnd ? eX : cr.width, false, clipEnd, cr);
            if (t) lineTexts.push(t);
          }
          if (lineTexts.length > 0) collectedPageTexts.push(lineTexts.join('\n'));
        }
      } else {
        // Intermediate full page
        const topStart = lines.length > 0 ? Math.min(lines[0].top - 6, 12) : 12;
        const botEnd = lines.length > 0 ? Math.max(lines[lines.length - 1].bottom + 6, cr.height - 12) : cr.height - 12;
        appendBand(ov, bandLeft, topStart, Math.max(0, bandRight - bandLeft), Math.max(20, botEnd - topStart), scaleX, scaleY);
        const lineTexts = [];
        for (const line of lines) {
          const t = extractLineText(line, 0, cr.width, false, false, cr);
          if (t) lineTexts.push(t);
        }
        if (lineTexts.length > 0) collectedPageTexts.push(lineTexts.join('\n'));
      }
    }

    selectedText = collectedPageTexts.join('\n\n').trim();
    pane.__chuSelectedText = selectedText;
  }

  function stepAutoScroll() {
    autoScrollRaf = null;
    if (!dragging || destroyed) return;

    const r = pane.getBoundingClientRect();
    let dy = 0;
    if (lastClientY < r.top + AUTO_SCROLL_EDGE) {
      const ratio = clamp((r.top + AUTO_SCROLL_EDGE - lastClientY) / AUTO_SCROLL_EDGE, 0, 1);
      dy = -Math.ceil(ratio * AUTO_SCROLL_MAX_SPEED);
    } else if (lastClientY > r.bottom - AUTO_SCROLL_EDGE) {
      const ratio = clamp((lastClientY - (r.bottom - AUTO_SCROLL_EDGE)) / AUTO_SCROLL_EDGE, 0, 1);
      dy = Math.ceil(ratio * AUTO_SCROLL_MAX_SPEED);
    }

    if (dy !== 0) {
      const prev = pane.scrollTop;
      pane.scrollTop += dy;
      if (pane.scrollTop !== prev) {
        current = clientToPane(lastClientX, lastClientY);
        renderSelection();
      }
      autoScrollRaf = requestAnimationFrame(stepAutoScroll);
    }
  }

  function handleMouseDown(e) {
    if (destroyed || e.button !== 0) return;
    const target = e.target;
    if (!(target instanceof Element)) return;
    if (target.closest(INTERACTIVE_SELECTOR)) return;

    const insideHost =
      target.closest(cardSelector) ||
      target.closest('.paper-stack') ||
      target.closest('.pptx-visual-wrap');
    if (!insideHost) return;

    // Suppress broken per-glyph native selection so dragging always feels unbroken
    e.preventDefault();
    try {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) sel.removeAllRanges();
    } catch (_err) {}

    removeFab();
    dragging = true;
    lastClientX = e.clientX;
    lastClientY = e.clientY;
    anchor = clientToPane(e.clientX, e.clientY);
    current = { ...anchor };
  }

  function handleMouseMove(e) {
    if (!dragging || destroyed) return;
    lastClientX = e.clientX;
    lastClientY = e.clientY;
    current = clientToPane(e.clientX, e.clientY);

    const dist = Math.hypot(current.x - anchor.x, current.y - anchor.y);
    if (dist < 4) {
      clearOverlays();
      selectedText = '';
      pane.__chuSelectedText = '';
      return;
    }

    renderSelection();

    const r = pane.getBoundingClientRect();
    const nearEdge = e.clientY < r.top + AUTO_SCROLL_EDGE || e.clientY > r.bottom - AUTO_SCROLL_EDGE;
    if (nearEdge && !autoScrollRaf) {
      autoScrollRaf = requestAnimationFrame(stepAutoScroll);
    }
  }

  function handleMouseUp(e) {
    if (!dragging) return;
    dragging = false;
    if (autoScrollRaf) {
      cancelAnimationFrame(autoScrollRaf);
      autoScrollRaf = null;
    }

    const pt = clientToPane(e.clientX, e.clientY);
    const dist = anchor ? Math.hypot(pt.x - anchor.x, pt.y - anchor.y) : 0;
    if (dist < 4) {
      clear();
      return;
    }

    current = pt;
    renderSelection();
    if (selectedText) {
      showFab(pt.x, pt.y);
    }
  }

  function handleDoubleOrTripleClick(e) {
    if (destroyed || e.button !== 0) return;
    const target = e.target;
    if (!(target instanceof Element) || target.closest(INTERACTIVE_SELECTOR)) return;
    const card = target.closest(cardSelector);
    if (!card) return;

    const cr = card.getBoundingClientRect();
    const lines = buildLinesFromCard(card, cr, getTextElements);
    if (lines.length === 0) return;
    const localX = e.clientX - cr.left;
    const localY = e.clientY - cr.top;
    const li = findLineIndexAtY(lines, localY);
    if (li < 0) return;
    const line = lines[li];

    const paneRect = pane.getBoundingClientRect();
    const cardLeft = cr.left - paneRect.left + pane.scrollLeft;
    const cardTop = cr.top - paneRect.top + pane.scrollTop;

    if (e.detail >= 3) {
      // Triple click: select full visual line
      anchor = { x: cardLeft + line.left - 2, y: cardTop + line.midY };
      current = { x: cardLeft + line.right + 2, y: cardTop + line.midY };
      renderSelection();
      if (selectedText) showFab(current.x, current.y + 8);
    } else if (e.detail === 2) {
      const word = getWordRangeAt(line, localX, cr);
      if (!word) return;
      anchor = { x: cardLeft + word.left, y: cardTop + line.midY };
      current = { x: cardLeft + word.right, y: cardTop + line.midY };
      renderSelection();
      if (selectedText) showFab(current.x, current.y + 8);
    }
  }

  pane.addEventListener('mousedown', handleMouseDown);
  pane.addEventListener('click', handleDoubleOrTripleClick);
  window.addEventListener('mousemove', handleMouseMove);
  window.addEventListener('mouseup', handleMouseUp);

  return {
    clear,
    getSelectedText() {
      return selectedText;
    },
    destroy() {
      destroyed = true;
      dragging = false;
      if (autoScrollRaf) cancelAnimationFrame(autoScrollRaf);
      clear();
      pane.classList.remove('chu-drag-host');
      pane.removeEventListener('mousedown', handleMouseDown);
      pane.removeEventListener('click', handleDoubleOrTripleClick);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    }
  };
}
