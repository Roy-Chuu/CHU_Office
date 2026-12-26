'use strict';

const fs = require('fs');
const path = require('path');
const { app, clipboard } = require('electron');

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

function getMemoryMetricsMB() {
  const metrics = app.getAppMetrics();
  let totalKB = 0;
  let rendererKB = 0;
  let gpuKB = 0;
  for (const m of metrics) {
    const ws = m.memory?.workingSetSize || 0;
    totalKB += ws;
    if (m.type === 'Tab') rendererKB += ws;
    if (m.type === 'GPU') gpuKB += ws;
  }
  return {
    totalWorkingSetMB: Math.round((totalKB / 1024) * 10) / 10,
    rendererWorkingSetMB: Math.round((rendererKB / 1024) * 10) / 10,
    gpuWorkingSetMB: Math.round((gpuKB / 1024) * 10) / 10
  };
}

async function runManifestVisualTest(mainWindow, outDir, manifestPath) {
  fs.mkdirSync(outDir, { recursive: true });
  const wc = mainWindow.webContents;
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  const report = {
    platform: process.platform,
    arch: process.arch,
    electronVersion: process.versions.electron,
    chromiumVersion: process.versions.chrome,
    appVersion: app.getVersion(),
    timestamp: new Date().toISOString(),
    baselineMemoryMB: getMemoryMetricsMB(),
    items: [],
    scenes: [],
    errors: []
  };

  let currentItemErrors = null;

  const watchdog = setTimeout(() => {
    report.errors.push('watchdog_timeout_300s');
    try {
      fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
    } catch (_e) {}
    app.exit(1);
  }, 300000);

  wc.on('console-message', (_event, level, message) => {
    if (level >= 3) {
      const entry = `console.error: ${message}`;
      report.errors.push(entry);
      if (currentItemErrors) currentItemErrors.push(entry);
    }
  });
  wc.on('render-process-gone', (_event, details) => {
    const entry = `render-process-gone: ${details.reason}`;
    report.errors.push(entry);
    if (currentItemErrors) currentItemErrors.push(entry);
  });

  try {
    await waitForCondition(
      wc,
      "document.getElementById('welcome-meta')?.textContent?.includes('CHU') || document.getElementById('welcome-meta')?.textContent?.length > 0",
      15000,
      'welcome-meta'
    );

    for (const item of manifest) {
      const itemErrors = [];
      currentItemErrors = itemErrors;
      const timeoutMs = item.timeoutMs || 120000;
      const readySel = JSON.stringify(item.readySelector || '.paper-card, .md-body, .text-mode-card');
      const fileSizeBytes = fs.existsSync(item.path) ? fs.statSync(item.path).size : 0;

      console.log(`[visual-test] Opening ${item.id}: ${item.displayName} (${Math.round(fileSizeBytes / 1024)} KB)`);
      const prevPaneCount = await wc.executeJavaScript("document.querySelectorAll('.viewer-pane').length");
      clipboard.writeText('');
      const t0 = Date.now();
      wc.send('file:open-external', item.path);

      // Wait until the new tab pane is mounted and active
      await waitForCondition(
        wc,
        `document.querySelectorAll('.viewer-pane').length > ${prevPaneCount}`,
        15000,
        `${item.id}:new-pane`
      );

      // Wait for first visual content OR viewer error
      const firstContentOk = await waitForCondition(
        wc,
        `(() => {
          const pane = document.querySelector('.viewer-pane:not(.hidden)');
          if (!pane) return false;
          if (pane.querySelector('.viewer-error')) return true;
          return Boolean(pane.querySelector(${readySel}));
        })()`,
        timeoutMs,
        `${item.id}:first-content`
      );
      const firstContentMs = Date.now() - t0;

      // Wait for viewer finished (no .viewer-loading AND btn-copy-all enabled OR error shown)
      const remainingMs = Math.max(5000, timeoutMs - firstContentMs);
      const readyOk = await waitForCondition(
        wc,
        `(() => {
          const pane = document.querySelector('.viewer-pane:not(.hidden)');
          if (!pane) return false;
          if (pane.querySelector('.viewer-error')) return true;
          if (pane.querySelector('.viewer-loading')) return false;
          const btn = document.getElementById('btn-copy-all');
          return Boolean(btn && !btn.disabled);
        })()`,
        remainingMs,
        `${item.id}:ready`
      );
      const readyMs = Date.now() - t0;

      // Capture primary screenshot
      await capture(wc, outDir, `${item.id}.png`, report, {
        label: `${item.displayName} (기본 보기)`,
        settleMs: item.settleMs || 1000,
        status: readyOk ? 'ok' : 'timeout'
      });

      // Collect DOM metrics + drag-selection check
      const metrics = await wc.executeJavaScript(`(() => {
        const pane = document.querySelector('.viewer-pane:not(.hidden)');
        if (!pane) return { missingPane: true };
        const errEl = pane.querySelector('.viewer-error');
        const noticeEl = pane.querySelector('.viewer-notice');
        const statusText = document.getElementById('doc-status')?.textContent?.trim() || '';
        const viewModes = Array.from(document.querySelectorAll('#mode-group .seg-btn')).map((b) => b.textContent.trim());
        const hwpSvgCount = pane.querySelectorAll('.hwp-page svg').length;
        const pdfCanvasCount = pane.querySelectorAll('.pdf-page canvas').length;
        const pptxSlideCount = pane.querySelectorAll('.pptx-preview-slide-wrapper').length;
        const textCardCount = pane.querySelectorAll('.text-mode-card').length;
        const mdBodyCount = pane.querySelectorAll('.md-body').length;
        const textLayerSpanCount = pane.querySelectorAll('.textLayer span').length;
        const imageCount = pane.querySelectorAll('img').length;
        const brokenImageCount = Array.from(pane.querySelectorAll('img')).filter((img) => img.complete && img.naturalWidth === 0).length;

        let selectionWorks = false;
        let selectionSample = '';
        try {
          const walker = document.createTreeWalker(pane, NodeFilter.SHOW_TEXT, {
            acceptNode(node) {
              const txt = (node.nodeValue || '').trim();
              if (!txt) return NodeFilter.FILTER_REJECT;
              const parent = node.parentElement;
              if (!parent) return NodeFilter.FILTER_REJECT;
              if (parent.closest('.paper-page-num, .viewer-notice, .viewer-error, .viewer-loading')) {
                return NodeFilter.FILTER_REJECT;
              }
              return NodeFilter.FILTER_ACCEPT;
            }
          });
          const firstText = walker.nextNode();
          if (firstText) {
            const range = document.createRange();
            const len = Math.min(firstText.nodeValue.length, 60);
            range.setStart(firstText, 0);
            range.setEnd(firstText, len);
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
            const picked = sel.toString().replace(/\\s+/g, ' ').trim();
            sel.removeAllRanges();
            if (picked.length > 0) {
              selectionWorks = true;
              selectionSample = picked.slice(0, 40);
            }
          }
        } catch (_e) {}

        return {
          hasError: Boolean(errEl),
          errorText: errEl ? (errEl.textContent || '').trim().slice(0, 400) : '',
          hasNotice: Boolean(noticeEl),
          noticeText: noticeEl ? (noticeEl.textContent || '').trim() : '',
          statusText,
          viewModes,
          hwpSvgCount,
          pdfCanvasCount,
          pptxSlideCount,
          textCardCount,
          mdBodyCount,
          pageOrSlideCount: hwpSvgCount || pdfCanvasCount || pptxSlideCount || textCardCount || mdBodyCount || 0,
          textLayerSpanCount,
          imageCount,
          brokenImageCount,
          scrollHeight: pane.scrollHeight,
          clientHeight: pane.clientHeight,
          scrollWidth: pane.scrollWidth,
          clientWidth: pane.clientWidth,
          selectionWorks,
          selectionSample
        };
      })()`);

      // Copy-All-Text check
      let copyAllChars = 0;
      let copyAllLines = 0;
      let copyAllSample = '';
      const copyEnabled = await wc.executeJavaScript(`(() => {
        const btn = document.getElementById('btn-copy-all');
        if (btn && !btn.disabled) {
          btn.click();
          return true;
        }
        return false;
      })()`);
      if (copyEnabled) {
        await waitForCondition(
          wc,
          "Boolean(!document.getElementById('btn-copy-all')?.disabled)",
          25000,
          `${item.id}:copy-all`
        );
        await sleep(150);
        const copied = clipboard.readText() || '';
        copyAllChars = copied.length;
        copyAllLines = copied ? copied.split(/\r?\n/).length : 0;
        copyAllSample = copied.replace(/\s+/g, ' ').trim().slice(0, 100);
      }

      // Optional scroll capture
      if (item.scrollCapturePx > 0 && !metrics.hasError) {
        const actualScrollTop = await wc.executeJavaScript(`(() => {
          const pane = document.querySelector('.viewer-pane:not(.hidden)');
          if (!pane) return 0;
          const maxScroll = Math.max(0, pane.scrollHeight - pane.clientHeight);
          const target = Math.min(${Number(item.scrollCapturePx)}, maxScroll);
          pane.scrollTop = target;
          return pane.scrollTop;
        })()`);
        if (actualScrollTop > 0) {
          await capture(wc, outDir, `${item.id}-scroll.png`, report, {
            label: `${item.displayName} (스크롤 위치 ${Math.round(actualScrollTop)}px)`,
            settleMs: 600
          });
          await wc.executeJavaScript(`(() => {
            const pane = document.querySelector('.viewer-pane:not(.hidden)');
            if (pane) pane.scrollTop = 0;
          })()`);
        }
      }

      // Optional secondary view mode capture
      let mode2Captured = false;
      if (item.captureTextMode && !metrics.hasError) {
        const clicked = await wc.executeJavaScript(`(() => {
          const btns = Array.from(document.querySelectorAll('#mode-group .seg-btn'));
          const target = btns.find((b) => b.textContent.trim().includes(${JSON.stringify(item.captureTextMode)}));
          if (target) { target.click(); return true; }
          return false;
        })()`);
        if (clicked) {
          mode2Captured = true;
          await capture(wc, outDir, `${item.id}-mode2.png`, report, {
            label: `${item.displayName} (${item.captureTextMode})`,
            settleMs: 600
          });
          await wc.executeJavaScript(`(() => {
            const first = document.querySelector('#mode-group .seg-btn');
            if (first) first.click();
          })()`);
          await sleep(150);
        }
      }

      // Optional Find (Cmd+F) check
      let findResult = null;
      if (item.findQuery && !metrics.hasError) {
        wc.send('menu:action', 'find');
        await sleep(300);
        await wc.executeJavaScript(`(() => {
          const input = document.getElementById('find-input');
          if (input) {
            input.value = ${JSON.stringify(item.findQuery)};
            input.dispatchEvent(new Event('input', { bubbles: true }));
          }
        })()`);
        await waitForCondition(
          wc,
          "(() => { const t = document.getElementById('find-count')?.textContent?.trim() || ''; return Boolean(t && t !== '0 / 0'); })()",
          5000,
          `${item.id}:find-count`
        );
        await sleep(200);
        findResult = await wc.executeJavaScript(
          `document.getElementById('find-count')?.textContent?.trim() || ''`
        );
        await wc.executeJavaScript(`(() => {
          const closeFind = document.getElementById('btn-find-close');
          if (closeFind) closeFind.click();
        })()`);
        await sleep(150);
      }

      // Optional real mouse drag-selection check
      let dragCopiedChars = 0;
      let dragCopiedSample = '';
      let dragBandCount = 0;
      if (item.dragTest && !metrics.hasError) {
        const dt = item.dragTest;
        const paneInfo = await wc.executeJavaScript(`(() => {
          const pane = document.querySelector('.viewer-pane:not(.hidden)');
          if (!pane) return null;
          pane.scrollTop = 0;
          const r = pane.getBoundingClientRect();
          return { left: r.left, top: r.top, width: r.width, height: r.height };
        })()`);
        if (paneInfo) {
          const x1 = Math.round(paneInfo.left + paneInfo.width * dt.fromXRatio);
          const y1 = Math.round(paneInfo.top + paneInfo.height * dt.fromYRatio);
          const x2 = Math.round(paneInfo.left + paneInfo.width * dt.toXRatio);
          const y2 = Math.round(paneInfo.top + paneInfo.height * dt.toYRatio);

          clipboard.writeText('');
          wc.sendInputEvent({ type: 'mouseDown', x: x1, y: y1, button: 'left', clickCount: 1 });
          await sleep(50);
          const steps = 14;
          for (let s = 1; s <= steps; s++) {
            const mx = Math.round(x1 + ((x2 - x1) * s) / steps);
            const my = Math.round(y1 + ((y2 - y1) * s) / steps);
            wc.sendInputEvent({ type: 'mouseMove', x: mx, y: my, button: 'left' });
            await sleep(25);
          }
          wc.sendInputEvent({ type: 'mouseUp', x: x2, y: y2, button: 'left', clickCount: 1 });
          await sleep(300);

          dragBandCount = await wc.executeJavaScript(`(() => {
            const pane = document.querySelector('.viewer-pane:not(.hidden)');
            return pane ? pane.querySelectorAll('.chu-sel-band').length : 0;
          })()`);

          await capture(wc, outDir, `${item.id}-drag.png`, report, {
            label: `${item.displayName} (연속 드래그 선택)`,
            settleMs: 300
          });

          const clickedFab = await wc.executeJavaScript(`(() => {
            const pane = document.querySelector('.viewer-pane:not(.hidden)');
            const fab = pane ? pane.querySelector('.chu-copy-fab') : null;
            if (fab) { fab.click(); return true; }
            return false;
          })()`);
          await sleep(250);
          if (clickedFab) {
            const copiedDrag = clipboard.readText() || '';
            dragCopiedChars = copiedDrag.length;
            dragCopiedSample = copiedDrag.replace(/\s+/g, ' ').trim().slice(0, 100);
          }
        }
      }

      const memoryMB = getMemoryMetricsMB();
      const itemSummary = {
        id: item.id,
        displayName: item.displayName,
        fileSizeBytes,
        fileSizeKB: Math.round((fileSizeBytes / 1024) * 10) / 10,
        firstContentOk,
        firstContentMs,
        readyOk,
        readyTimedOut: !readyOk,
        readyMs,
        ...metrics,
        copyAllChars,
        copyAllLines,
        copyAllSample,
        mode2Captured,
        findQuery: item.findQuery || null,
        findResult,
        dragBandCount,
        dragCopiedChars,
        dragCopiedSample,
        memoryMB,
        errors: itemErrors
      };
      report.items.push(itemSummary);
      currentItemErrors = null;
      console.log(
        `[visual-test] Item ${item.id} done: ready=${readyOk} firstMs=${firstContentMs} readyMs=${readyMs} count=${metrics.pageOrSlideCount} copyChars=${copyAllChars} memMB=${memoryMB.totalWorkingSetMB} errors=${itemErrors.length}`
      );
    }

    if (process.env.CHU_CAPTURE_SETTINGS === '1') {
      wc.send('menu:action', 'open-default-apps');
      await waitForCondition(
        wc,
        "document.getElementById('settings-modal') && !document.getElementById('settings-modal').hidden && document.querySelectorAll('#default-apps-grid .da-item').length > 0",
        5000,
        'settings-default-apps'
      );
      await capture(wc, outDir, 'settings-default-apps.png', report, {
        label: '설정 - 기본 프로그램 설정 (macOS)',
        settleMs: 500
      });
    }

    report.finalMemoryMB = getMemoryMetricsMB();
    fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
    console.log(`MANIFEST_VISUAL_TEST_DONE items=${report.items.length} scenes=${report.scenes.length} errors=${report.errors.length}`);
    clearTimeout(watchdog);
    app.exit(0);
  } catch (err) {
    report.errors.push(`fatal: ${err && (err.stack || err.message || String(err))}`);
    fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
    console.error('MANIFEST_VISUAL_TEST_FAILED:', err);
    clearTimeout(watchdog);
    app.exit(1);
  }
}

async function runPro6xVisualTest(mainWindow, outDir, fixturesDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const exportDir = path.join(outDir, 'exported');
  fs.mkdirSync(exportDir, { recursive: true });
  const wc = mainWindow.webContents;

  const report = {
    platform: process.platform,
    arch: process.arch,
    electronVersion: process.versions.electron,
    chromiumVersion: process.versions.chrome,
    appVersion: app.getVersion(),
    timestamp: new Date().toISOString(),
    scenes: [],
    states: {},
    exportedFiles: [],
    errors: []
  };

  const watchdog = setTimeout(() => {
    report.errors.push('watchdog_timeout_120s');
    try {
      fs.writeFileSync(path.join(outDir, 'pro6x-report.json'), JSON.stringify(report, null, 2), 'utf8');
    } catch (_e) {}
    app.exit(1);
  }, 120000);

  wc.on('console-message', (_event, level, message) => {
    if (level >= 3) {
      report.errors.push(`console.error: ${message}`);
    }
  });
  wc.on('render-process-gone', (_event, details) => {
    report.errors.push(`render-process-gone: ${details.reason}`);
  });

  try {
    await waitForCondition(
      wc,
      "document.getElementById('welcome-meta')?.textContent?.includes('CHU') || document.getElementById('welcome-meta')?.textContent?.length > 0",
      15000,
      'welcome-meta'
    );

    const clickedBtn = await wc.executeJavaScript(`(() => {
      const btn = document.getElementById('btn-pro6x');
      if (!btn) return false;
      btn.click();
      return true;
    })()`);
    if (!clickedBtn) throw new Error('missing #btn-pro6x');

    const rootOk = await waitForCondition(
      wc,
      "Boolean(document.querySelector('.pro6x-root') && document.querySelector('.pro6x-pane')?.__chuPro6x)",
      10000,
      'pro6x-root'
    );
    if (!rootOk) throw new Error('pro6x view failed to mount');

    const pptxPaths = fs
      .readdirSync(fixturesDir)
      .filter((n) => /\.(pptx?|PPTX?)$/.test(n) && !n.startsWith('~$'))
      .sort()
      .map((n) => path.join(fixturesDir, n));

    if (pptxPaths.length === 0) throw new Error(`no pptx fixtures in ${fixturesDir}`);

    await wc.executeJavaScript(
      `document.querySelector('.pro6x-pane').__chuPro6x.addFilesFromPaths(${JSON.stringify(pptxPaths)})`
    );

    const loadedOk = await waitForCondition(
      wc,
      `document.querySelectorAll('.pro6x-song-card').length === ${pptxPaths.length} && Boolean(document.querySelector('.pro6x-drag-box') && !document.querySelector('.pro6x-drag-box').hidden)`,
      30000,
      'pro6x-songs-loaded'
    );
    if (!loadedOk) report.errors.push('songs_load_timeout');

    await settleFrames(wc, 600);
    report.states.pip = await wc.executeJavaScript("document.querySelector('.pro6x-pane').__chuPro6x.getStateSummary()");
    await capture(wc, outDir, '01-pro6x-pip.png', report, {
      label: 'Pro6x 기본 모드 (PIP 회피 + 하단, 블러 84%)',
      settleMs: 400
    });

    // 2. Click bottom preset (하단 치우침) -> record 100%, then scale to 65% -> verify bottom edge stays locked at 1045!
    await wc.executeJavaScript("document.querySelector('button[data-preset=\"bottom\"]').click()");
    await settleFrames(wc, 350);
    report.states.bottom100 = await wc.executeJavaScript("document.querySelector('.pro6x-pane').__chuPro6x.getStateSummary()");

    await wc.executeJavaScript(`(() => {
      const scale = document.getElementById('pro6x-scale-range');
      scale.value = '65';
      scale.dispatchEvent(new Event('input', { bubbles: true }));
      scale.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await settleFrames(wc, 450);
    report.states.bottom65 = await wc.executeJavaScript("document.querySelector('.pro6x-pane').__chuPro6x.getStateSummary()");
    await capture(wc, outDir, '02-pro6x-bottom-scale65.png', report, {
      label: 'Pro6x 하단 치우침 + 65% 축소 (하단 고정 유지)',
      settleMs: 400
    });

    // Test real corner-handle (.pro6x-handle-ne) drag while in bottom mode -> bottom edge must stay locked at 1045!
    const handleCenter = await wc.executeJavaScript(`(() => {
      const el = document.querySelector('.pro6x-handle-ne');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    })()`);
    if (handleCenter) {
      const hx = handleCenter.x;
      const hy = handleCenter.y;
      const hEx = hx + 40;
      const hEy = hy - 35;
      wc.sendInputEvent({ type: 'mouseMove', x: hx, y: hy });
      await sleep(80);
      wc.sendInputEvent({ type: 'mouseDown', x: hx, y: hy, button: 'left', clickCount: 1 });
      for (let i = 1; i <= 8; i++) {
        wc.sendInputEvent({
          type: 'mouseMove',
          x: Math.round(hx + ((hEx - hx) * i) / 8),
          y: Math.round(hy + ((hEy - hy) * i) / 8),
          button: 'left'
        });
        await sleep(25);
      }
      wc.sendInputEvent({ type: 'mouseUp', x: hEx, y: hEy, button: 'left', clickCount: 1 });
      await settleFrames(wc, 400);
      report.states.cornerResizeBottom = await wc.executeJavaScript("document.querySelector('.pro6x-pane').__chuPro6x.getStateSummary()");
    } else {
      report.errors.push('missing_handle_ne');
    }

    // 3. Re-set scale to 65% in bottom, then click top preset -> MUST preserve scaleMul=0.65 AND glue to y=35!
    await wc.executeJavaScript(`(() => {
      const scale = document.getElementById('pro6x-scale-range');
      scale.value = '65';
      scale.dispatchEvent(new Event('input', { bubbles: true }));
      scale.dispatchEvent(new Event('change', { bubbles: true }));
      document.querySelector('button[data-preset="top"]').click();
    })()`);
    await settleFrames(wc, 450);
    report.states.top65 = await wc.executeJavaScript("document.querySelector('.pro6x-pane').__chuPro6x.getStateSummary()");
    await capture(wc, outDir, '03-pro6x-top-scale65.png', report, {
      label: 'Pro6x 상단 치우침 + 65% 배율 유지 (상단 고정)',
      settleMs: 400
    });

    // Scale to 130% while in top -> MUST stay glued to y=35!
    await wc.executeJavaScript(`(() => {
      const scale = document.getElementById('pro6x-scale-range');
      scale.value = '130';
      scale.dispatchEvent(new Event('input', { bubbles: true }));
      scale.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await settleFrames(wc, 400);
    report.states.top130 = await wc.executeJavaScript("document.querySelector('.pro6x-pane').__chuPro6x.getStateSummary()");

    // 4. Click contain -> MUST preserve scaleMul=1.3 AND remain centered vertically (y + h/2 ~= 540)
    await wc.executeJavaScript("document.querySelector('button[data-preset=\"contain\"]').click()");
    await settleFrames(wc, 400);
    report.states.contain130 = await wc.executeJavaScript("document.querySelector('.pro6x-pane').__chuPro6x.getStateSummary()");

    // Click slide -> resets scaleMul to 1.0, then scale to 115% and real mouse drag (+60, -30)
    await wc.executeJavaScript("document.querySelector('button[data-preset=\"slide\"]').click()");
    await settleFrames(wc, 350);
    report.states.slide100 = await wc.executeJavaScript("document.querySelector('.pro6x-pane').__chuPro6x.getStateSummary()");

    await wc.executeJavaScript(`(() => {
      const scale = document.getElementById('pro6x-scale-range');
      scale.value = '115';
      scale.dispatchEvent(new Event('input', { bubbles: true }));
      scale.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await settleFrames(wc, 400);

    const boxCenter = await wc.executeJavaScript(`(() => {
      const el = document.querySelector('.pro6x-drag-box');
      if (!el || el.hidden) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: r.width, h: r.height };
    })()`);

    if (boxCenter) {
      const sx = boxCenter.x;
      const sy = boxCenter.y;
      const ex = sx + 60;
      const ey = sy - 30;
      wc.sendInputEvent({ type: 'mouseMove', x: sx, y: sy });
      await sleep(80);
      wc.sendInputEvent({ type: 'mouseDown', x: sx, y: sy, button: 'left', clickCount: 1 });
      const steps = 10;
      for (let i = 1; i <= steps; i++) {
        const mx = Math.round(sx + ((ex - sx) * i) / steps);
        const my = Math.round(sy + ((ey - sy) * i) / steps);
        wc.sendInputEvent({ type: 'mouseMove', x: mx, y: my, button: 'left' });
        await sleep(25);
      }
      wc.sendInputEvent({ type: 'mouseUp', x: ex, y: ey, button: 'left', clickCount: 1 });
    } else {
      report.errors.push('missing_drag_box_for_drag');
    }

    await settleFrames(wc, 500);
    report.states.customDrag = await wc.executeJavaScript("document.querySelector('.pro6x-pane').__chuPro6x.getStateSummary()");
    report.stateSummary = report.states.customDrag;
    await capture(wc, outDir, '04-pro6x-contain-and-slide.png', report, {
      label: 'Pro6x 원래 PPT 그대로 + 115% 확대 + 드래그 이동',
      settleMs: 400
    });

    // Export batch .pro6x files
    report.exportedFiles = await wc.executeJavaScript(
      `document.querySelector('.pro6x-pane').__chuPro6x.exportBatchToDir(${JSON.stringify(exportDir)})`
    );

    fs.writeFileSync(path.join(outDir, 'pro6x-report.json'), JSON.stringify(report, null, 2), 'utf8');
    console.log(
      `PRO6X_VISUAL_TEST_DONE scenes=${report.scenes.length} exported=${report.exportedFiles.length} errors=${report.errors.length}`
    );
    clearTimeout(watchdog);
    app.exit(0);
  } catch (err) {
    report.errors.push(`fatal: ${err && (err.stack || err.message || String(err))}`);
    fs.writeFileSync(path.join(outDir, 'pro6x-report.json'), JSON.stringify(report, null, 2), 'utf8');
    console.error('PRO6X_VISUAL_TEST_FAILED:', err);
    clearTimeout(watchdog);
    app.exit(1);
  }
}

module.exports = { runVisualTest, runManifestVisualTest, runPro6xVisualTest };
