'use strict';

const fs = require('fs');
const path = require('path');
const { app } = require('electron');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function settleFrames(wc, extraMs = 300) {
  await wc.executeJavaScript(
    'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))'
  );
  if (extraMs > 0) await sleep(extraMs);
}

async function waitForCondition(wc, jsExpr, timeoutMs = 15000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const ok = await wc.executeJavaScript(jsExpr);
      if (ok) return true;
    } catch (_err) {
      // retry while loading
    }
    await sleep(200);
  }
  console.warn(`[visual-test] Timed out waiting for ${label} (${timeoutMs}ms)`);
  return false;
}

async function capture(wc, outDir, fileName, report, meta = {}) {
  await settleFrames(wc, meta.settleMs || 300);
  const img = await wc.capturePage();
  const png = img.toPNG();
  const outPath = path.join(outDir, fileName);
  fs.writeFileSync(outPath, png);
  const size = img.getSize();
  const entry = {
    file: fileName,
    label: meta.label || fileName,
    width: size.width,
    height: size.height,
    bytes: png.length,
    status: meta.status || 'ok'
  };
  report.scenes.push(entry);
  console.log(`[visual-test] Captured ${fileName} (${size.width}x${size.height}, ${png.length} bytes)`);
}

async function runVisualTest(mainWindow, outDir, fixturesDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const wc = mainWindow.webContents;

  const report = {
    platform: process.platform,
    arch: process.arch,
    electronVersion: process.versions.electron,
    chromiumVersion: process.versions.chrome,
    appVersion: app.getVersion(),
    timestamp: new Date().toISOString(),
    scenes: [],
    errors: []
  };

  // Watchdog to ensure CI never hangs
  const watchdog = setTimeout(() => {
    report.errors.push('watchdog_timeout_90s');
    try {
      fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
    } catch (_e) {}
    app.exit(1);
  }, 90000);

  wc.on('console-message', (_event, level, message) => {
    if (level >= 3) {
      report.errors.push(`console.error: ${message}`);
    }
  });
  wc.on('render-process-gone', (_event, details) => {
    report.errors.push(`render-process-gone: ${details.reason}`);
  });

  try {
    // 1. Welcome screen
    await waitForCondition(
      wc,
      "document.getElementById('welcome-meta')?.textContent?.includes('CHU') || document.getElementById('welcome-meta')?.textContent?.length > 0",
      10000,
      'welcome-meta'
    );
    await capture(wc, outDir, '01-welcome.png', report, {
      label: '첫 실행 화면 (드래그 앤 드롭 대기)',
      settleMs: 500
    });

    const fixture = (name) => path.join(fixturesDir, name);

    // 2. HWPX original rendering
    const hwpxPath = fixture('01_한글샘플.hwpx');
    wc.send('file:open-external', hwpxPath);
    const hwpxOk = await waitForCondition(
      wc,
      "Boolean(document.querySelector('.viewer-pane:not(.hidden) .hwp-page svg') || document.querySelector('.viewer-pane:not(.hidden) .viewer-error'))",
      25000,
      'hwpx-svg'
    );
    await capture(wc, outDir, '02-hwpx-original.png', report, {
      label: '한글(.hwpx) 원본 보기 (WASM 렌더링)',
      settleMs: 900,
      status: hwpxOk ? 'ok' : 'timeout'
    });

    // 3. HWPX text mode
    const clickedTextMode = await wc.executeJavaScript(`(() => {
      const btns = Array.from(document.querySelectorAll('#mode-group .seg-btn'));
      const target = btns.find((b) => b.textContent.includes('텍스트 보기'));
      if (target) { target.click(); return true; }
      return false;
    })()`);
    await capture(wc, outDir, '03-hwpx-text.png', report, {
      label: '한글(.hwpx) 텍스트 보기 (드래그·복사 전용)',
      settleMs: 500,
      status: clickedTextMode ? 'ok' : 'missing-button'
    });

    // 4. PDF rendering
    wc.send('file:open-external', fixture('02_PDF샘플.pdf'));
    const pdfOk = await waitForCondition(
      wc,
      "Boolean((document.querySelector('.viewer-pane:not(.hidden) .pdf-page canvas') && document.querySelector('.viewer-pane:not(.hidden) .textLayer span')) || document.querySelector('.viewer-pane:not(.hidden) .viewer-error'))",
      15000,
      'pdf-canvas'
    );
    await capture(wc, outDir, '04-pdf.png', report, {
      label: 'PDF 문서 (Retina 캔버스 + 텍스트 레이어)',
      settleMs: 700,
      status: pdfOk ? 'ok' : 'timeout'
    });

    // 5. PPTX slide rendering
    wc.send('file:open-external', fixture('03_발표자료.pptx'));
    const pptxOk = await waitForCondition(
      wc,
      "Boolean(!document.querySelector('.viewer-pane:not(.hidden) .viewer-loading') && (document.querySelector('.viewer-pane:not(.hidden) .pptx-visual-wrap') || document.querySelector('.viewer-pane:not(.hidden) .text-mode-card') || document.querySelector('.viewer-pane:not(.hidden) .viewer-error')))",
      15000,
      'pptx-render'
    );
    await capture(wc, outDir, '05-pptx.png', report, {
      label: '파워포인트(.pptx) 슬라이드 및 멀티 탭',
      settleMs: 900,
      status: pptxOk ? 'ok' : 'timeout'
    });

    // 6. XLSX spreadsheet rendering
    wc.send('file:open-external', fixture('05_엑셀표.xlsx'));
    const xlsxOk = await waitForCondition(
      wc,
      "Boolean(document.querySelector('.viewer-pane:not(.hidden) .sheet-table') || document.querySelector('.viewer-pane:not(.hidden) .viewer-error'))",
      15000,
      'xlsx-table'
    );
    await capture(wc, outDir, '06-xlsx.png', report, {
      label: '엑셀(.xlsx) 시트 탭 및 표 뷰어',
      settleMs: 500,
      status: xlsxOk ? 'ok' : 'timeout'
    });

    // 7. DOCX + Find bar
    wc.send('file:open-external', fixture('04_워드문서.docx'));
    const docxOk = await waitForCondition(
      wc,
      "Boolean(document.querySelector('.viewer-pane:not(.hidden) .docx-wrapper') || document.querySelector('.viewer-pane:not(.hidden) .viewer-error'))",
      15000,
      'docx-render'
    );
    wc.send('menu:action', 'find');
    await sleep(250);
    await wc.executeJavaScript(`(() => {
      const input = document.getElementById('find-input');
      if (input) {
        input.value = 'CHU_Office';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    })()`);
    await capture(wc, outDir, '07-docx-find.png', report, {
      label: '워드(.docx) 렌더링 + Cmd+F 본문 검색',
      settleMs: 700,
      status: docxOk ? 'ok' : 'timeout'
    });

    // 8. Settings modal (shows platform/arch/repo info)
    await wc.executeJavaScript(`(() => {
      const closeFind = document.getElementById('btn-find-close');
      if (closeFind) closeFind.click();
    })()`);
    wc.send('menu:action', 'open-settings');
    await waitForCondition(
      wc,
      "document.getElementById('settings-modal') && !document.getElementById('settings-modal').hidden",
      5000,
      'settings-modal'
    );
    await capture(wc, outDir, '08-settings.png', report, {
      label: '설정 화면 (GitHub 업데이트 연동 및 런타임 정보)',
      settleMs: 400
    });

    fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
    console.log(`VISUAL_TEST_DONE scenes=${report.scenes.length} errors=${report.errors.length}`);
    clearTimeout(watchdog);
    app.exit(0);
  } catch (err) {
    report.errors.push(`fatal: ${err && (err.stack || err.message || String(err))}`);
    fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
    console.error('VISUAL_TEST_FAILED:', err);
    clearTimeout(watchdog);
    app.exit(1);
  }
}

module.exports = { runVisualTest };
