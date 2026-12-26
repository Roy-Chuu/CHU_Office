import JSZip from 'jszip';
import { init as initPptxPreview } from 'pptx-preview';
import { attachSmoothDragSelect } from '../dragSelect.js';

export async function extractPptxSlidesText(uint8) {
  const zip = await JSZip.loadAsync(uint8);
  const slideNames = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => {
      const na = parseInt((a.match(/slide(\d+)\.xml/i) || [])[1] || '0', 10);
      const nb = parseInt((b.match(/slide(\d+)\.xml/i) || [])[1] || '0', 10);
      return na - nb;
    });

  const parser = new DOMParser();
  const slides = [];

  for (let i = 0; i < slideNames.length; i++) {
    const xmlStr = await zip.files[slideNames[i]].async('string');
    const doc = parser.parseFromString(xmlStr, 'application/xml');
    const paragraphs = Array.from(doc.getElementsByTagName('a:p'));
    const lines = [];
    for (const p of paragraphs) {
      const runs = Array.from(p.getElementsByTagName('a:t'));
      const line = runs.map((t) => t.textContent || '').join('').trim();
      if (line) lines.push(line);
    }
    // Fallback if namespace prefix differs
    if (lines.length === 0) {
      const allT = Array.from(doc.getElementsByTagNameNS('*', 't'));
      const fallback = allT.map((t) => (t.textContent || '').trim()).filter(Boolean);
      if (fallback.length > 0) lines.push(fallback.join(' '));
    }
    slides.push({ index: i + 1, text: lines.join('\n') });
  }

  return slides;
}

export async function renderPptx({ bytes, filePath, fileName, container, api, onToast, onStatus, onSendToPro6x }) {
  onStatus?.('프레젠테이션 분석 중...');

  const copyBytes = new Uint8Array(bytes).slice();
  let extractedSlides = [];
  try {
    extractedSlides = await extractPptxSlidesText(copyBytes);
  } catch (err) {
    console.warn('PPTX XML text extraction failed:', err);
  }

  const visualWrap = document.createElement('div');
  visualWrap.className = 'pptx-visual-wrap';

  const noticeHost = document.createElement('div');
  const slideMount = document.createElement('div');
  slideMount.style.width = '960px';
  slideMount.style.maxWidth = '100%';
  visualWrap.append(noticeHost, slideMount);

  const textWrap = document.createElement('div');
  textWrap.className = 'paper-stack';
  textWrap.style.display = 'none';

  container.replaceChildren(visualWrap, textWrap);

  const populateTextCards = () => {
    textWrap.replaceChildren();
    if (extractedSlides.length === 0) {
      const card = document.createElement('div');
      card.className = 'text-mode-card';
      card.textContent = '추출할 수 있는 슬라이드 텍스트가 없습니다.';
      textWrap.appendChild(card);
      return;
    }
    for (const slide of extractedSlides) {
      const card = document.createElement('div');
      card.className = 'text-mode-card';
      const header = document.createElement('div');
      header.className = 'section-header';
      header.textContent = `슬라이드 ${slide.index}`;
      const pre = document.createElement('pre');
      pre.className = 'text-mode-pre';
      pre.textContent = slide.text || '(텍스트 없음)';
      card.append(header, pre);
      textWrap.appendChild(card);
    }
  };
  populateTextCards();

  let previewer = null;
  let currentMode = 'slide';
  let previewFailed = false;

  try {
    onStatus?.('슬라이드 렌더링 중...');
    previewer = initPptxPreview(slideMount, {
      width: 960,
      height: 540,
      mode: 'list'
    });
    await previewer.preview(copyBytes.slice().buffer);
    const renderedSlides = slideMount.querySelectorAll('.pptx-preview-slide-wrapper').length;
    if (renderedSlides === 0) {
      throw new Error('슬라이드 시각 요소를 렌더링하지 못했습니다.');
    }
    const count = previewer.slideCount || renderedSlides || extractedSlides.length;
    onStatus?.(count > 0 ? `${count}슬라이드` : '로드 완료');
  } catch (err) {
    console.warn('pptx-preview failed, falling back to text mode:', err);
    previewFailed = true;
    const notice = document.createElement('div');
    notice.className = 'viewer-notice';
    notice.textContent = '일부 복잡한 슬라이드 요소로 인해 시각 미리보기에 실패하여 텍스트 보기로 전환했습니다.';
    textWrap.prepend(notice);
    visualWrap.style.display = 'none';
    textWrap.style.display = 'flex';
    currentMode = 'text';
    onStatus?.(`${extractedSlides.length}슬라이드 (텍스트 모드)`);
  }

  const dragSelect = attachSmoothDragSelect({
    pane: container,
    cardSelector: '.pptx-preview-slide-wrapper',
    getTextElements: (card) => {
      const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
          const p = node.parentElement;
          if (!p || p.closest('.chu-sel-overlay, .chu-copy-fab')) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      const parents = new Set();
      let n;
      while ((n = walker.nextNode())) {
        if (n.parentElement) parents.add(n.parentElement);
      }
      return Array.from(parents);
    },
    onCopy: (text) => api?.writeClipboardText?.(text),
    onToast
  });

  function getAllText() {
    if (extractedSlides.length > 0) {
      return extractedSlides
        .map((s) => `=== 슬라이드 ${s.index} ===\n${s.text || '(텍스트 없음)'}`)
        .join('\n\n');
    }
    return (slideMount.innerText || slideMount.textContent || '').trim();
  }

  return {
    viewModes: previewFailed
      ? [{ id: 'text', label: '텍스트 보기' }]
      : [
          { id: 'slide', label: '슬라이드 보기' },
          { id: 'text', label: '텍스트 보기' }
        ],
    extraActions: onSendToPro6x
      ? [
          {
            label: 'Pro6x 변환으로 보내기',
            onClick: () => onSendToPro6x({ filePath, fileName, bytes: copyBytes })
          }
        ]
      : null,
    getAllText,
    setZoom(scale) {
      dragSelect.clear();
      visualWrap.style.transform = `scale(${scale})`;
      visualWrap.style.transformOrigin = 'top center';
      textWrap.style.fontSize = `${Math.round(14 * scale)}px`;
    },
    setViewMode(mode) {
      if (previewFailed) return;
      dragSelect.clear();
      currentMode = mode;
      if (mode === 'text') {
        visualWrap.style.display = 'none';
        textWrap.style.display = 'flex';
      } else {
        visualWrap.style.display = 'flex';
        textWrap.style.display = 'none';
      }
    },
    destroy() {
      dragSelect.destroy();
      if (previewer && typeof previewer.destroy === 'function') {
        try {
          previewer.destroy();
        } catch (_err) {
          // ignore
        }
      }
    }
  };
}
