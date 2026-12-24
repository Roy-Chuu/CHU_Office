'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const CFB = require('cfb');
const WordExtractor = require('word-extractor');

const LIBREOFFICE_CANDIDATES = [
  '/Applications/LibreOffice.app/Contents/MacOS/soffice',
  '/usr/local/bin/soffice',
  '/opt/homebrew/bin/soffice',
  'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
  'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe'
];

function execFileAsync(cmd, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, options, (err, stdout, stderr) => {
      if (err) {
        err.stdout = stdout;
        err.stderr = stderr;
        reject(err);
      } else {
        resolve({ stdout, stderr });
      }
    });
  });
}

async function detectLibreOffice() {
  for (const candidate of LIBREOFFICE_CANDIDATES) {
    try {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    } catch (_err) {
      // ignore access errors
    }
  }
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const { stdout } = await execFileAsync(cmd, ['soffice'], { timeout: 3000 });
    const first = String(stdout || '').split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (first && fs.existsSync(first)) return first;
  } catch (_err) {
    // not found in PATH
  }
  return null;
}

async function convertWithLibreOfficeToPdf(filePath) {
  const soffice = await detectLibreOffice();
  if (!soffice) {
    throw new Error('LibreOffice가 설치되어 있지 않습니다.');
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chu-office-lo-'));
  try {
    await execFileAsync(
      soffice,
      ['--headless', '--convert-to', 'pdf', '--outdir', tempDir, filePath],
      { timeout: 30000 }
    );
    const baseName = path.basename(filePath, path.extname(filePath));
    const expectedPdf = path.join(tempDir, `${baseName}.pdf`);
    let targetPdf = expectedPdf;
    if (!fs.existsSync(targetPdf)) {
      const files = fs.readdirSync(tempDir).filter((f) => f.toLowerCase().endsWith('.pdf'));
      if (files.length === 0) {
        throw new Error('LibreOffice PDF 변환 결과를 찾을 수 없습니다.');
      }
      targetPdf = path.join(tempDir, files[0]);
    }
    const buf = fs.readFileSync(targetPdf);
    return { pdfBytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength).slice() };
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch (_err) {
      // ignore cleanup error
    }
  }
}

async function parseLegacyDoc(filePath) {
  const warnings = [];
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error('파일을 찾을 수 없습니다.');
  }

  const extractor = new WordExtractor();
  const doc = await extractor.extract(filePath);

  const sections = [];
  const safeGet = (label, fn) => {
    try {
      const val = fn();
      if (typeof val === 'string' && val.trim()) {
        sections.push({ label, text: val.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim() });
      }
    } catch (_err) {
      // optional section unavailable
    }
  };

  safeGet('머리글', () => doc.getHeaders());
  safeGet('본문', () => doc.getBody());
  safeGet('각주', () => doc.getFootnotes());
  safeGet('미주', () => doc.getEndnotes());
  safeGet('주석', () => doc.getAnnotations());
  safeGet('바닥글', () => doc.getFooters());

  if (sections.length === 0) {
    warnings.push('추출할 수 있는 텍스트가 없습니다. 이미지 위주 문서이거나 암호화된 파일일 수 있습니다.');
  }

  const text = sections.map((s) => (sections.length > 1 ? `[${s.label}]\n${s.text}` : s.text)).join('\n\n');
  return { text, sections, warnings };
}

function cleanPptText(raw) {
  if (!raw) return '';
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u000b/g, '\n') // vertical tab used as line break in PPT
    .replace(/[\u0000-\u0008\u000c\u000e-\u001f\u007f]/g, '')
    .trim();
}

function decodeLatin1Text(buf) {
  let out = '';
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i];
    if (b === 0x0d || b === 0x0a || b === 0x09 || b === 0x0b || b >= 0x20) {
      out += String.fromCharCode(b);
    }
  }
  return cleanPptText(out);
}

// Walks PowerPoint binary record stream (MS-PPT)
// 8-byte header: verInst (uint16 LE), recType (uint16 LE), recLen (uint32 LE)
function walkPptRecords(buf, start, end, state, inSlide) {
  let offset = start;
  while (offset + 8 <= end) {
    const verInst = buf.readUInt16LE(offset);
    const recType = buf.readUInt16LE(offset + 2);
    const recLen = buf.readUInt32LE(offset + 4);
    const dataStart = offset + 8;
    const dataEnd = dataStart + recLen;

    if (dataEnd > end || dataEnd < dataStart) {
      break;
    }

    const isContainer = (verInst & 0x0f) === 0x0f;

    if (recType === 0x03ee || recType === 0x0ff0) {
      // RT_Slide (0x03EE) or RT_SlideListWithText (0x0FF0)
      if (recType === 0x03ee) {
        const bucket = [];
        state.slideBuckets.push(bucket);
        walkPptRecords(buf, dataStart, dataEnd, state, bucket);
      } else {
        // SlideListWithText often holds SlidePersistAtom (0x03F3) boundaries for slides
        walkSlideListWithText(buf, dataStart, dataEnd, state);
      }
    } else if (recType === 0x0fa0) {
      // RT_TextCharsAtom (UTF-16LE)
      const slice = buf.subarray(dataStart, dataEnd);
      const text = cleanPptText(slice.toString('utf16le'));
      if (text) {
        if (inSlide) inSlide.push(text);
        else state.looseTexts.push(text);
      }
    } else if (recType === 0x0fa8) {
      // RT_TextBytesAtom (ASCII / Latin-1)
      const slice = buf.subarray(dataStart, dataEnd);
      const text = decodeLatin1Text(slice);
      if (text) {
        if (inSlide) inSlide.push(text);
        else state.looseTexts.push(text);
      }
    } else if (isContainer) {
      walkPptRecords(buf, dataStart, dataEnd, state, inSlide);
    }

    offset = dataEnd;
  }
}

function walkSlideListWithText(buf, start, end, state) {
  let offset = start;
  let currentBucket = null;
  while (offset + 8 <= end) {
    const verInst = buf.readUInt16LE(offset);
    const recType = buf.readUInt16LE(offset + 2);
    const recLen = buf.readUInt32LE(offset + 4);
    const dataStart = offset + 8;
    const dataEnd = dataStart + recLen;
    if (dataEnd > end || dataEnd < dataStart) break;

    if (recType === 0x03f3) {
      // RT_SlidePersistAtom starts a new slide group inside SlideListWithText
      currentBucket = [];
      state.listBuckets.push(currentBucket);
    } else if (recType === 0x0fa0) {
      const text = cleanPptText(buf.subarray(dataStart, dataEnd).toString('utf16le'));
      if (text) {
        if (!currentBucket) {
          currentBucket = [];
          state.listBuckets.push(currentBucket);
        }
        currentBucket.push(text);
      }
    } else if (recType === 0x0fa8) {
      const text = decodeLatin1Text(buf.subarray(dataStart, dataEnd));
      if (text) {
        if (!currentBucket) {
          currentBucket = [];
          state.listBuckets.push(currentBucket);
        }
        currentBucket.push(text);
      }
    } else if ((verInst & 0x0f) === 0x0f) {
      walkPptRecords(buf, dataStart, dataEnd, state, currentBucket);
    }
    offset = dataEnd;
  }
}

function parseLegacyPpt(filePath) {
  const warnings = [];
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error('파일을 찾을 수 없습니다.');
  }

  const fileBuf = fs.readFileSync(filePath);
  const cfb = CFB.read(fileBuf, { type: 'buffer' });
  const pptEntry = CFB.find(cfb, 'PowerPoint Document') || CFB.find(cfb, '/PowerPoint Document');

  if (!pptEntry || !pptEntry.content) {
    throw new Error('올바른 구형 PowerPoint(.ppt) 파일이 아닙니다. PowerPoint Document 스트림을 찾을 수 없습니다.');
  }

  const streamBuf = Buffer.from(pptEntry.content);
  const state = {
    slideBuckets: [],
    listBuckets: [],
    looseTexts: []
  };

  walkPptRecords(streamBuf, 0, streamBuf.length, state, null);

  const nonEmptySlideBuckets = state.slideBuckets.filter((b) => b.length > 0);
  const nonEmptyListBuckets = state.listBuckets.filter((b) => b.length > 0);

  let chosenBuckets = [];
  if (nonEmptySlideBuckets.length >= nonEmptyListBuckets.length && nonEmptySlideBuckets.length > 0) {
    chosenBuckets = nonEmptySlideBuckets;
  } else if (nonEmptyListBuckets.length > 0) {
    chosenBuckets = nonEmptyListBuckets;
  }

  const slides = [];
  const dedupeLines = (arr) => {
    const seen = new Set();
    const res = [];
    for (const item of arr) {
      const normalized = item.trim();
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      res.push(normalized);
    }
    return res;
  };

  if (chosenBuckets.length > 0) {
    chosenBuckets.forEach((bucket, idx) => {
      const lines = dedupeLines(bucket);
      if (lines.length > 0) {
        slides.push({ index: idx + 1, text: lines.join('\n') });
      }
    });
  } else if (state.looseTexts.length > 0) {
    slides.push({ index: 1, text: dedupeLines(state.looseTexts).join('\n') });
  }

  if (slides.length === 0) {
    warnings.push('추출할 수 있는 텍스트가 없습니다. 이미지 위주 슬라이드이거나 암호화된 파일일 수 있습니다.');
  } else {
    warnings.push('구형 바이너리(.ppt) 형식은 텍스트 위주로 추출됩니다. 원본 슬라이드 서식이 필요하면 LibreOffice 변환 기능을 사용해 보세요.');
  }

  const fullText = slides.map((s) => `=== 슬라이드 ${s.index} ===\n${s.text}`).join('\n\n');
  return { slides, fullText, warnings };
}

module.exports = {
  detectLibreOffice,
  convertWithLibreOfficeToPdf,
  parseLegacyDoc,
  parseLegacyPpt
};
