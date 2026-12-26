import { renderPdf } from './pdfViewer.js';

export async function renderLegacy({ filePath, fileName, bytes, ext, container, onStatus, api, libreOfficePath, onSendToPro6x }) {
  const isPpt = ext === 'ppt';
  onStatus?.(isPpt ? '구형 PPT 텍스트 추출 중...' : '구형 DOC 텍스트 추출 중...');

  let activePdfHandle = null;
  let currentText = '';
  let currentScale = 1;
  let showingPdf = false;

  const root = document.createElement('div');
  root.className = 'paper-stack';
  const pdfHost = document.createElement('div');
  pdfHost.style.display = 'none';
  pdfHost.style.width = '100%';

  container.replaceChildren(root, pdfHost);

  const addNotice = (msg, showLoBtn) => {
    const notice = document.createElement('div');
    notice.className = 'viewer-notice';
    const textSpan = document.createElement('span');
    textSpan.textContent = msg;
    notice.appendChild(textSpan);

    if (showLoBtn) {
      const spacer = document.createElement('div');
      spacer.className = 'notice-spacer';
      const btn = document.createElement('button');
      btn.className = 'banner-btn primary';
      btn.textContent = 'LibreOffice로 원본 서식 보기';
      btn.addEventListener('click', () => {
        convertWithLo().catch((err) => {
          onStatus?.('변환 실패');
          textSpan.textContent = `LibreOffice 변환 실패: ${err.message}`;
        });
      });
      notice.append(spacer, btn);
    }

    root.appendChild(notice);
  };

  async function convertWithLo() {
    if (activePdfHandle) {
      showingPdf = true;
      root.style.display = 'none';
      pdfHost.style.display = 'block';
      return;
    }
    onStatus?.('LibreOffice로 PDF 변환 중...');
    const res = await api.convertLibreOffice(filePath);
    activePdfHandle = await renderPdf({
      bytes: res.pdfBytes,
      container: pdfHost,
      onStatus
    });
    activePdfHandle.setZoom(currentScale);
    showingPdf = true;
    root.style.display = 'none';
    pdfHost.style.display = 'block';
  }

  if (isPpt) {
    const result = await api.parseLegacyPpt(filePath);
    currentText = result.fullText || '';

    const noticeMsg =
      (result.warnings && result.warnings[0]) ||
      '구형 바이너리(.ppt) 형식은 텍스트 위주로 추출됩니다.';
    addNotice(noticeMsg, Boolean(libreOfficePath));

    for (const slide of result.slides || []) {
      const card = document.createElement('div');
      card.className = 'text-mode-card';
      const header = document.createElement('div');
      header.className = 'section-header';
      header.textContent = `슬라이드 ${slide.index}`;
      const pre = document.createElement('pre');
      pre.className = 'text-mode-pre';
      pre.textContent = slide.text;
      card.append(header, pre);
      root.appendChild(card);
    }
    onStatus?.(`${(result.slides || []).length}슬라이드 (텍스트 추출)`);
  } else {
    const result = await api.parseLegacyDoc(filePath);
    currentText = result.text || '';

    const noticeMsg =
      (result.warnings && result.warnings[0]) ||
      '구형 바이너리(.doc) 형식은 텍스트 위주로 추출됩니다. 원본 서식이 필요하면 LibreOffice를 이용해 보세요.';
    addNotice(noticeMsg, Boolean(libreOfficePath));

    const sections = result.sections && result.sections.length > 0
      ? result.sections
      : [{ label: '본문', text: currentText || '(추출된 텍스트가 없습니다.)' }];

    for (const sec of sections) {
      const card = document.createElement('div');
      card.className = 'text-mode-card';
      const header = document.createElement('div');
      header.className = 'section-header';
      header.textContent = sec.label;
      const pre = document.createElement('pre');
      pre.className = 'text-mode-pre';
      pre.textContent = sec.text;
      card.append(header, pre);
      root.appendChild(card);
    }
    onStatus?.('구형 DOC (텍스트 추출)');
  }

  return {
    extraActions: [
      ...(isPpt && onSendToPro6x
        ? [
            {
              label: 'Pro6x 변환으로 보내기',
              onClick: () => onSendToPro6x({ filePath, fileName, bytes })
            }
          ]
        : []),
      ...(libreOfficePath
        ? [
            {
              label: 'LibreOffice 서식 보기',
              onClick: async () => {
                if (showingPdf) {
                  showingPdf = false;
                  root.style.display = 'flex';
                  pdfHost.style.display = 'none';
                } else {
                  await convertWithLo();
                }
              }
            }
          ]
        : [])
    ],
    getAllText() {
      if (showingPdf && activePdfHandle) {
        return activePdfHandle.getAllText() || currentText;
      }
      return currentText;
    },
    setZoom(scale) {
      currentScale = scale;
      if (showingPdf && activePdfHandle) {
        activePdfHandle.setZoom(scale);
      } else {
        root.style.fontSize = `${Math.round(14 * scale)}px`;
        root.querySelectorAll('.text-mode-pre').forEach((el) => {
          el.style.fontSize = `${Math.round(14 * scale)}px`;
        });
      }
    },
    destroy() {
      if (activePdfHandle && typeof activePdfHandle.destroy === 'function') {
        activePdfHandle.destroy();
      }
    }
  };
}
