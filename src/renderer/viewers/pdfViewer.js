import * as pdfjsLib from 'pdfjs-dist';
import 'pdfjs-dist/web/pdf_viewer.css';

pdfjsLib.GlobalWorkerOptions.workerSrc = './assets/pdf.worker.min.js';

export async function renderPdf({ bytes, container, onStatus }) {
  onStatus?.('PDF 문서 로딩 중...');
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(bytes),
    isEvalSupported: false
  });
  const pdfDoc = await loadingTask.promise;
  const pageCount = pdfDoc.numPages;

  let currentScale = 1.15;
  let destroyed = false;
  let renderGen = 0;

  const pageTexts = new Array(pageCount).fill('');
  const stack = document.createElement('div');
  stack.className = 'paper-stack';
  container.replaceChildren(stack);

  async function renderAllPages() {
    const myGen = ++renderGen;
    stack.replaceChildren();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    for (let p = 1; p <= pageCount; p++) {
      if (destroyed || myGen !== renderGen) return;

      const page = await pdfDoc.getPage(p);
      if (destroyed || myGen !== renderGen) return;

      const viewport = page.getViewport({ scale: currentScale });

      const wrapper = document.createElement('div');
      wrapper.className = 'pdf-page paper-card';
      wrapper.style.width = `${Math.floor(viewport.width)}px`;
      wrapper.style.height = `${Math.floor(viewport.height)}px`;

      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;

      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const textLayerDiv = document.createElement('div');
      textLayerDiv.className = 'textLayer';
      textLayerDiv.style.setProperty('--scale-factor', String(viewport.scale));
      textLayerDiv.style.width = `${Math.floor(viewport.width)}px`;
      textLayerDiv.style.height = `${Math.floor(viewport.height)}px`;

      const badge = document.createElement('div');
      badge.className = 'paper-page-num';
      badge.textContent = `${p} / ${pageCount}`;

      wrapper.append(canvas, textLayerDiv, badge);
      stack.appendChild(wrapper);

      await page.render({ canvasContext: ctx, viewport }).promise;
      if (destroyed || myGen !== renderGen) return;

      const textContent = await page.getTextContent();
      if (destroyed || myGen !== renderGen) return;

      if (!pageTexts[p - 1]) {
        pageTexts[p - 1] = textContent.items.map((item) => item.str || '').join(' ').replace(/\s+/g, ' ').trim();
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

      onStatus?.(`${pageCount}페이지 중 ${p}페이지`);
    }

    if (!destroyed && myGen === renderGen) {
      onStatus?.(`${pageCount}페이지`);
    }
  }

  await renderAllPages();

  return {
    getAllText() {
      return pageTexts.filter(Boolean).join('\n\n');
    },
    setZoom(scale) {
      currentScale = Math.max(0.5, Math.min(3, scale * 1.15));
      renderAllPages().catch((err) => {
        console.error('PDF zoom render failed:', err);
      });
    },
    destroy() {
      destroyed = true;
      renderGen++;
      try {
        pdfDoc.destroy();
      } catch (_err) {
        // ignore
      }
    }
  };
}
