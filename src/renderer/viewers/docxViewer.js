import { renderAsync } from 'docx-preview';

export async function renderDocx({ bytes, container, onStatus }) {
  onStatus?.('Word 문서 렌더링 중...');

  const host = document.createElement('div');
  host.className = 'docx-container';
  container.replaceChildren(host);

  const arrayBuffer = new Uint8Array(bytes).slice().buffer;
  await renderAsync(arrayBuffer, host, null, {
    inWrapper: true,
    ignoreWidth: false,
    ignoreHeight: false,
    breakPages: true,
    experimental: false,
    renderHeaders: true,
    renderFooters: true,
    renderFootnotes: true,
    renderEndnotes: true
  });

  const sections = host.querySelectorAll('section.docx');
  onStatus?.(sections.length > 0 ? `${sections.length}페이지` : '로드 완료');

  return {
    getAllText() {
      return (host.innerText || host.textContent || '').trim();
    },
    setZoom(scale) {
      host.style.transform = `scale(${scale})`;
      host.style.transformOrigin = 'top center';
    }
  };
}
