import { marked } from 'marked';
import { decodeTextSmart, sanitizeHtml } from './encoding.js';

export async function renderText({ bytes, ext, container, onStatus }) {
  const { text, encoding } = decodeTextSmart(new Uint8Array(bytes));
  const isMarkdown = ext === 'md';
  let currentMode = isMarkdown ? 'preview' : 'raw';
  let currentScale = 1;

  const stack = document.createElement('div');
  stack.className = 'paper-stack';

  const card = document.createElement('div');
  card.className = 'text-mode-card';

  const previewEl = document.createElement('div');
  previewEl.className = 'md-body';

  const rawEl = document.createElement('pre');
  rawEl.className = 'text-mode-pre mono';
  rawEl.textContent = text;

  if (isMarkdown) {
    const rendered = marked.parse(text, { gfm: true, breaks: true });
    previewEl.innerHTML = sanitizeHtml(rendered);
    card.append(previewEl, rawEl);
  } else {
    card.appendChild(rawEl);
  }

  stack.appendChild(card);
  container.replaceChildren(stack);

  const syncMode = () => {
    if (isMarkdown) {
      previewEl.style.display = currentMode === 'preview' ? 'block' : 'none';
      rawEl.style.display = currentMode === 'raw' ? 'block' : 'none';
    }
  };
  syncMode();

  const lineCount = text ? text.split(/\r?\n/).length : 0;
  onStatus?.(`${lineCount.toLocaleString()}줄 · ${encoding.toUpperCase()}`);

  return {
    viewModes: isMarkdown
      ? [
          { id: 'preview', label: '미리보기' },
          { id: 'raw', label: '원본' }
        ]
      : null,
    getAllText() {
      return text;
    },
    setZoom(scale) {
      currentScale = scale;
      previewEl.style.fontSize = `${Math.round(14 * currentScale)}px`;
      rawEl.style.fontSize = `${Math.round(13 * currentScale)}px`;
    },
    setViewMode(mode) {
      currentMode = mode;
      syncMode();
    }
  };
}
