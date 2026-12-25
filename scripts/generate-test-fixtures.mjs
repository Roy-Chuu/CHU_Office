import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { initSync, HwpDocument } from '@rhwp/core';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function writeHwpxFixture(outPath) {
  globalThis.measureTextWidth = (_font, text) => String(text || '').length * 8;
  const wasmPath = path.join(ROOT, 'node_modules', '@rhwp', 'core', 'rhwp_bg.wasm');
  const wasmBytes = fs.readFileSync(wasmPath);
  initSync({ module: wasmBytes });

  const doc = HwpDocument.createEmpty();
  try {
    const sampleText = [
      'CHU_Office 한글 문서 뷰어 테스트',
      '',
      'macOS 환경에서 한글(.hwp / .hwpx) 파일을 별도 한컴오피스 없이 바로 읽고 드래그하여 복사할 수 있습니다.',
      '',
      '주요 지원 기능:',
      '- 원클릭 전체 텍스트 복사 (Cmd+Shift+C)',
      '- 원본 보기 / 텍스트 보기 즉시 전환',
      '- 문서 내 검색 (Cmd+F) 및 확대/축소',
      '- Finder 연결 프로그램 등록 지원',
      '',
      '샘플 문장: 가나다라마바사 아자차카타파하 1234567890'
    ].join('\n');

    try {
      doc.insertText(0, 0, 0, sampleText);
    } catch (err) {
      console.warn('insertText warning:', err);
    }

    const hwpxBytes = doc.exportHwpx();
    fs.writeFileSync(outPath, Buffer.from(hwpxBytes));
    console.log(`[OK] Generated ${path.basename(outPath)} (${hwpxBytes.length} bytes, pages=${doc.pageCount()})`);
  } finally {
    doc.free();
  }
}

function writePdfFixture(outPath) {
  const lines = [
    'BT',
    '/F1 22 Tf',
    '54 740 Td',
    '(CHU_Office PDF Viewer Test) Tj',
    '0 -28 Td',
    '/F1 12 Tf',
    '(macOS 10.13.6 High Sierra compatible integrated document viewer) Tj',
    '0 -32 Td',
    '/F1 14 Tf',
    '(1. Selectable Text Layer) Tj',
    '0 -20 Td',
    '/F1 11 Tf',
    '(Drag any sentence with your mouse and press Cmd+C to copy cleanly.) Tj',
    '0 -28 Td',
    '/F1 14 Tf',
    '(2. Retina High-DPI Rendering) Tj',
    '0 -20 Td',
    '/F1 11 Tf',
    '(Powered by PDF.js 3.11.174 bundled offline inside CHU_Office.app.) Tj',
    '0 -28 Td',
    '/F1 14 Tf',
    '(3. Fast Navigation & Find) Tj',
    '0 -20 Td',
    '/F1 11 Tf',
    '(Use Cmd+F to search across rendered pages or click Copy All Text.) Tj',
    '0 -36 Td',
    '/F1 10 Tf',
    '(Sample Reference ID: CHU-OFFICE-V1-MACOS-X64-2026) Tj',
    'ET'
  ].join('\n');

  const drawDecor = [
    'q',
    '0.145 0.388 0.922 rg',
    '54 776 487 6 re f',
    '0.937 0.965 1.0 rg',
    '54 510 487 40 re f',
    '0.749 0.859 0.996 RG',
    '1 w',
    '54 510 487 40 re S',
    'Q',
    lines
  ].join('\n');

  const streamLen = Buffer.byteLength(drawDecor, 'ascii');
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    `5 0 obj\n<< /Length ${streamLen} >>\nstream\n${drawDecor}\nendstream\nendobj\n`
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'ascii'));
    pdf += obj;
  }
  const xrefPos = Buffer.byteLength(pdf, 'ascii');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;

  fs.writeFileSync(outPath, Buffer.from(pdf, 'ascii'));
  console.log(`[OK] Generated ${path.basename(outPath)} (${Buffer.byteLength(pdf, 'ascii')} bytes)`);
}

async function writePptxFixture(outPath) {
  const zip = new JSZip();

  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
  <Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
  <Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
  <Override PartName="/ppt/slides/slide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
</Types>`);

  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`);

  zip.file('ppt/presentation.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldMasterIdLst>
    <p:sldMasterId id="2147483648" r:id="rId1"/>
  </p:sldMasterIdLst>
  <p:sldIdLst>
    <p:sldId id="256" r:id="rId2"/>
    <p:sldId id="257" r:id="rId3"/>
  </p:sldIdLst>
  <p:sldSz cx="12192000" cy="6858000"/>
  <p:notesSz cx="6858000" cy="9144000"/>
</p:presentation>`);

  zip.file('ppt/_rels/presentation.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/>
  <Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>
</Relationships>`);

  zip.file('ppt/theme/theme1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="CHUTheme">
  <a:themeElements>
    <a:clrScheme name="CHU">
      <a:dk1><a:srgbClr val="0F172A"/></a:dk1>
      <a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>
      <a:dk2><a:srgbClr val="1E3A8A"/></a:dk2>
      <a:lt2><a:srgbClr val="F1F5F9"/></a:lt2>
      <a:accent1><a:srgbClr val="2563EB"/></a:accent1>
      <a:accent2><a:srgbClr val="4F46E5"/></a:accent2>
      <a:accent3><a:srgbClr val="059669"/></a:accent3>
      <a:accent4><a:srgbClr val="EA580C"/></a:accent4>
      <a:accent5><a:srgbClr val="DC2626"/></a:accent5>
      <a:accent6><a:srgbClr val="64748B"/></a:accent6>
      <a:hlink><a:srgbClr val="2563EB"/></a:hlink>
      <a:folHlink><a:srgbClr val="6366F1"/></a:folHlink>
    </a:clrScheme>
    <a:fontScheme name="CHUFonts">
      <a:majorFont><a:latin typeface="Apple SD Gothic Neo"/><a:ea typeface="Apple SD Gothic Neo"/><a:cs typeface=""/></a:majorFont>
      <a:minorFont><a:latin typeface="Apple SD Gothic Neo"/><a:ea typeface="Apple SD Gothic Neo"/><a:cs typeface=""/></a:minorFont>
    </a:fontScheme>
    <a:fmtScheme name="CHUFmt">
      <a:fillStyleLst>
        <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
        <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
        <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
      </a:fillStyleLst>
      <a:lnStyleLst>
        <a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>
        <a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>
        <a:ln w="25400"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>
      </a:lnStyleLst>
      <a:effectStyleLst>
        <a:effectStyle><a:effectLst/></a:effectStyle>
        <a:effectStyle><a:effectLst/></a:effectStyle>
        <a:effectStyle><a:effectLst/></a:effectStyle>
      </a:effectStyleLst>
      <a:bgFillStyleLst>
        <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
        <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
        <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
      </a:bgFillStyleLst>
    </a:fmtScheme>
  </a:themeElements>
</a:theme>`);

  zip.file('ppt/slideMasters/slideMaster1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
    </p:spTree>
  </p:cSld>
  <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
  <p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>
</p:sldMaster>`);

  zip.file('ppt/slideMasters/_rels/slideMaster1.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>
</Relationships>`);

  zip.file('ppt/slideLayouts/slideLayout1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank">
  <p:cSld name="Blank">
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
    </p:spTree>
  </p:cSld>
</p:sldLayout>`);

  zip.file('ppt/slideLayouts/_rels/slideLayout1.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
</Relationships>`);

  const makeSlide = (bgHex, title, bullets, accentHex) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:bg>
      <p:bgPr>
        <a:solidFill><a:srgbClr val="${bgHex}"/></a:solidFill>
        <a:effectLst/>
      </p:bgPr>
    </p:bg>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="AccentBar"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="685800" y="685800"/><a:ext cx="10820400" cy="114300"/></a:xfrm>
          <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
          <a:solidFill><a:srgbClr val="${accentHex}"/></a:solidFill>
        </p:spPr>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="3" name="Title"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="685800" y="1066800"/><a:ext cx="10820400" cy="1143000"/></a:xfrm>
          <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
        </p:spPr>
        <p:txBody>
          <a:bodyPr wrap="square"/>
          <a:lstStyle/>
          <a:p><a:r><a:rPr lang="ko-KR" sz="3600" b="1"><a:solidFill><a:srgbClr val="0F172A"/></a:solidFill></a:rPr><a:t>${title}</a:t></a:r></a:p>
        </p:txBody>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="4" name="BodyCard"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="685800" y="2362200"/><a:ext cx="10820400" cy="3657600"/></a:xfrm>
          <a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom>
          <a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill>
          <a:ln w="12700"><a:solidFill><a:srgbClr val="CBD5E1"/></a:solidFill></a:ln>
        </p:spPr>
        <p:txBody>
          <a:bodyPr wrap="square" lIns="360000" tIns="270000" rIns="360000" bIns="270000"/>
          <a:lstStyle/>
          ${bullets.map((b) => `<a:p><a:pPr spcAft="120000"/><a:r><a:rPr lang="ko-KR" sz="2200"><a:solidFill><a:srgbClr val="334155"/></a:solidFill></a:rPr><a:t>• ${b}</a:t></a:r></a:p>`).join('\n          ')}
        </p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sld>`;

  zip.file('ppt/slides/slide1.xml', makeSlide(
    'F8FAFC',
    'CHU_Office 프레젠테이션 테스트',
    [
      'macOS Intel(x64) 환경에서도 PPTX 슬라이드를 즉시 확인',
      '드래그 복사 및 텍스트 보기 전환 모드 기본 지원',
      '상단 탭으로 한글·PDF·PPT·엑셀 문서를 자유롭게 전환'
    ],
    'EA580C'
  ));
  zip.file('ppt/slides/_rels/slide1.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
</Relationships>`);

  zip.file('ppt/slides/slide2.xml', makeSlide(
    'EFF6FF',
    '2번 슬라이드: 편리한 복사 워크플로우',
    [
      '원하는 문장만 마우스로 드래그 후 Cmd+C',
      '전체 텍스트 복사 버튼으로 모든 슬라이드 텍스트 한 번에 추출',
      'GitHub Releases 연동으로 앱 안 DMG 원클릭 업데이트'
    ],
    '2563EB'
  ));
  zip.file('ppt/slides/_rels/slide2.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
</Relationships>`);

  const buf = await zip.generateAsync({ type: 'nodebuffer' });
  fs.writeFileSync(outPath, buf);
  console.log(`[OK] Generated ${path.basename(outPath)} (${buf.length} bytes)`);
}

async function writeDocxFixture(outPath) {
  const zip = new JSZip();

  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`);

  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`);

  zip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`);

  zip.file('word/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:rPr><w:sz w:val="22"/><w:rFonts w:ascii="Apple SD Gothic Neo" w:eastAsia="Apple SD Gothic Neo" w:hAnsi="Apple SD Gothic Neo"/></w:rPr>
  </w:style>
</w:styles>`);

  const cell = (text, fill, bold = false) => `
    <w:tc>
      <w:tcPr>
        <w:tcW w:w="3000" w:type="dxa"/>
        ${fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : ''}
        <w:tcBorders>
          <w:top w:val="single" w:sz="6" w:space="0" w:color="CBD5E1"/>
          <w:left w:val="single" w:sz="6" w:space="0" w:color="CBD5E1"/>
          <w:bottom w:val="single" w:sz="6" w:space="0" w:color="CBD5E1"/>
          <w:right w:val="single" w:sz="6" w:space="0" w:color="CBD5E1"/>
        </w:tcBorders>
      </w:tcPr>
      <w:p><w:r><w:rPr>${bold ? '<w:b/>' : ''}</w:rPr><w:t>${text}</w:t></w:r></w:p>
    </w:tc>`;

  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:pPr><w:spacing w:after="200"/></w:pPr>
      <w:r><w:rPr><w:b/><w:sz w:val="40"/><w:color w:val="1E3A8A"/></w:rPr><w:t>CHU_Office Word 문서 뷰어 테스트</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:spacing w:after="160"/></w:pPr>
      <w:r><w:t>이 문서는 macOS 클라우드 환경에서 CHU_Office의 DOCX 렌더링과 Cmd+F 검색 기능을 검증하기 위해 생성된 샘플 문서입니다.</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:spacing w:after="220"/></w:pPr>
      <w:r><w:t>CHU_Office에서는 본문 문장과 표 안의 텍스트를 모두 자연스럽게 드래그하여 복사할 수 있습니다.</w:t></w:r>
    </w:p>
    <w:tbl>
      <w:tblPr><w:tblW w:w="9000" w:type="dxa"/></w:tblPr>
      <w:tr>${cell('구분', 'EFF6FF', true)}${cell('지원 형식', 'EFF6FF', true)}${cell('비고', 'EFF6FF', true)}</w:tr>
      <w:tr>${cell('한글', '', false)}${cell('.hwp, .hwpx', '', false)}${cell('WASM 렌더링 + 텍스트 모드', '', false)}</w:tr>
      <w:tr>${cell('오피스/PDF', '', false)}${cell('.pdf, .docx, .pptx, .xlsx', '', false)}${cell('드래그 복사 + 검색 지원', '', false)}</w:tr>
    </w:tbl>
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/>
    </w:sectPr>
  </w:body>
</w:document>`);

  const buf = await zip.generateAsync({ type: 'nodebuffer' });
  fs.writeFileSync(outPath, buf);
  console.log(`[OK] Generated ${path.basename(outPath)} (${buf.length} bytes)`);
}

function writeXlsxFixture(outPath) {
  const wb = XLSX.utils.book_new();
  const ws1 = XLSX.utils.aoa_to_sheet([
    ['번호', '항목명', '부서', '수량', '단가', '상태'],
    [1, '2026년 1월 운영비 정산', '총무팀', 3, 120000, '완료'],
    [2, '행사 안내문 인쇄(한글)', '홍보팀', 200, 1500, '진행중'],
    [3, '발표자료 템플릿 제작', '기획팀', 1, 350000, '완료'],
    [4, '클라우드 백업 라이선스', '전산팀', 12, 45000, '검토중'],
    [5, '장비 유지보수 점검', '시설팀', 4, 80000, '완료'],
    [6, '교육 교재 PDF 배포', '교육팀', 50, 3200, '완료']
  ]);
  const ws2 = XLSX.utils.aoa_to_sheet([
    ['부서명', '건수', '담당자'],
    ['총무팀', 1, '김민수'],
    ['홍보팀', 1, '이서연'],
    ['기획팀', 1, '박지훈'],
    ['전산팀', 1, '최영희']
  ]);
  XLSX.utils.book_append_sheet(wb, ws1, '월별 현황');
  XLSX.utils.book_append_sheet(wb, ws2, '부서 요약');
  XLSX.writeFile(wb, outPath);
  const stat = fs.statSync(outPath);
  console.log(`[OK] Generated ${path.basename(outPath)} (${stat.size} bytes)`);
}

function writeMarkdownFixture(outPath) {
  const md = `# CHU_Office 안내 문서

> macOS 10.13.6 High Sierra 환경에서도 가볍게 동작하는 통합 문서 뷰어입니다.

## 주요 기능
- [x] 한글(.hwp, .hwpx) 읽기 및 텍스트 보기
- [x] PDF 고해상도 렌더링 + 드래그 복사
- [x] PPTX / DOCX / XLSX / CSV 통합 열람
- [x] GitHub Releases 기반 DMG 원클릭 업데이트
`;
  fs.writeFileSync(outPath, md, 'utf8');
  console.log(`[OK] Generated ${path.basename(outPath)} (${Buffer.byteLength(md, 'utf8')} bytes)`);
}

async function main() {
  const outDir = process.argv[2];
  if (!outDir) {
    console.error('Usage: node scripts/generate-test-fixtures.mjs <outDir>');
    process.exit(1);
  }
  fs.mkdirSync(outDir, { recursive: true });

  writeHwpxFixture(path.join(outDir, '01_한글샘플.hwpx'));
  writePdfFixture(path.join(outDir, '02_PDF샘플.pdf'));
  await writePptxFixture(path.join(outDir, '03_발표자료.pptx'));
  await writeDocxFixture(path.join(outDir, '04_워드문서.docx'));
  writeXlsxFixture(path.join(outDir, '05_엑셀표.xlsx'));
  writeMarkdownFixture(path.join(outDir, '06_안내문서.md'));
  console.log('ALL_FIXTURES_GENERATED');
}

main().catch((err) => {
  console.error('FIXTURE_GENERATION_FAILED:', err);
  process.exit(1);
});
