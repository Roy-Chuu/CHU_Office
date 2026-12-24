import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';

const require = createRequire(import.meta.url);
const legacyParsers = require('../src/main/legacyParsers.js');
const updater = require('../src/main/updater.js');

async function verifyBuildArtifacts() {
  const root = path.resolve(import.meta.dirname, '..');
  const iconPng = path.join(root, 'build', 'icon.png');
  const indexHtml = path.join(root, 'dist', 'renderer', 'index.html');
  const pdfWorker = path.join(root, 'dist', 'renderer', 'assets', 'pdf.worker.min.js');
  const assetsDir = path.join(root, 'dist', 'renderer', 'assets');
  const wasmFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.wasm'));
  assert.equal(wasmFiles.length, 1, `Expected exactly 1 WASM file, found: ${wasmFiles.join(', ')}`);
  const rhwpWasm = path.join(assetsDir, wasmFiles[0]);

  for (const file of [iconPng, indexHtml, pdfWorker, rhwpWasm]) {
    assert.ok(fs.existsSync(file), `Missing artifact: ${file}`);
    const size = fs.statSync(file).size;
    assert.ok(size > 100, `Artifact too small: ${file} (${size} bytes)`);
  }

  // Verify PNG signature & 1024x1024 dimensions
  const pngBuf = fs.readFileSync(iconPng);
  assert.deepEqual(
    Array.from(pngBuf.subarray(0, 8)),
    [137, 80, 78, 71, 13, 10, 26, 10],
    'Invalid PNG signature'
  );
  assert.equal(pngBuf.readUInt32BE(16), 1024, 'Icon width must be 1024');
  assert.equal(pngBuf.readUInt32BE(20), 1024, 'Icon height must be 1024');
  console.log('[OK] Build artifacts & 1024x1024 PNG icon verified');
}

function verifyXlsxAndCsv() {
  // 1. In-memory XLSX roundtrip with Korean text
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ['항목', '금액', '비고'],
    ['테스트 항목', 12000, '정상']
  ]);
  XLSX.utils.book_append_sheet(wb, ws, '시트1');
  const xlsxBuf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
  const parsed = XLSX.read(new Uint8Array(xlsxBuf), { type: 'array' });
  assert.deepEqual(parsed.SheetNames, ['시트1']);
  const rows = XLSX.utils.sheet_to_json(parsed.Sheets['시트1'], { header: 1 });
  assert.equal(rows[1][0], '테스트 항목');
  assert.equal(rows[1][2], '정상');

  // 2. Korean UTF-8 CSV
  const csvStr = '이름,부서\n홍길동,개발팀\n';
  const csvWb = XLSX.read(csvStr, { type: 'string' });
  const csvRows = XLSX.utils.sheet_to_json(csvWb.Sheets[csvWb.SheetNames[0]], { header: 1 });
  assert.equal(csvRows[1][0], '홍길동');
  assert.equal(csvRows[1][1], '개발팀');
  console.log('[OK] XLSX & Korean CSV parsing verified');
}

async function verifyPptxZipStructure() {
  const zip = new JSZip();
  zip.file(
    'ppt/slides/slide1.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
     <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
            xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
       <p:cSld><p:spTree><p:sp><p:txBody>
         <a:p><a:r><a:t>안녕하세요 CHU_Office</a:t></a:r></a:p>
       </p:txBody></p:sp></p:spTree></p:cSld>
     </p:sld>`
  );
  const zipped = await zip.generateAsync({ type: 'uint8array' });
  const loaded = await JSZip.loadAsync(zipped);
  const slideXml = await loaded.files['ppt/slides/slide1.xml'].async('string');
  assert.ok(slideXml.includes('안녕하세요 CHU_Office'), 'PPTX Korean XML roundtrip failed');
  console.log('[OK] PPTX ZIP/XML Korean extraction path verified');
}

function verifySemver() {
  assert.equal(updater.compareSemver('1.0.1', '1.0.0'), 1);
  assert.equal(updater.compareSemver('1.10.0', '1.2.0'), 1);
  assert.equal(updater.compareSemver('v1.0.0', '1.0.0'), 0);
  assert.equal(updater.compareSemver('0.9.9', '1.0.0'), -1);
  assert.equal(updater.compareSemver('v2.0.0-beta.1', '1.9.9'), 1);
  console.log('[OK] Updater semver comparison verified');
}

async function verifyLegacyParsers() {
  const lo = await legacyParsers.detectLibreOffice();
  console.log(`[OK] detectLibreOffice() => ${lo || '(not installed)'}`);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chu-verify-'));
  const badDoc = path.join(tempDir, 'bad.doc');
  const badPpt = path.join(tempDir, 'bad.ppt');
  fs.writeFileSync(badDoc, Buffer.from('not a real doc'));
  fs.writeFileSync(badPpt, Buffer.from('not a real ppt'));

  let docThrew = false;
  try {
    await legacyParsers.parseLegacyDoc(badDoc);
  } catch (_err) {
    docThrew = true;
  }
  let pptThrew = false;
  try {
    legacyParsers.parseLegacyPpt(badPpt);
  } catch (_err) {
    pptThrew = true;
  }

  fs.rmSync(tempDir, { recursive: true, force: true });
  assert.ok(docThrew, 'Expected malformed .doc to throw cleanly');
  assert.ok(pptThrew, 'Expected malformed .ppt to throw cleanly');
  console.log('[OK] Legacy .doc/.ppt error handling verified');
}

async function main() {
  await verifyBuildArtifacts();
  verifyXlsxAndCsv();
  await verifyPptxZipStructure();
  verifySemver();
  await verifyLegacyParsers();
  console.log('ALL_VERIFICATIONS_PASSED');
}

main().catch((err) => {
  console.error('VERIFICATION_FAILED:', err);
  process.exit(1);
});
