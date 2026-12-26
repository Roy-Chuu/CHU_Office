// Pure JS + Web API ProPresenter 6 (.pro6x) transparent sheet-music converter
// Zero external dependencies, zero background image (pure transparent slides only),
// compatible with Electron 26 / Chromium 116 (macOS 10.13.6 High Sierra+).

export const CANVAS_W = 1920;
export const CANVAS_H = 1080;

export const LAYOUT_PRESETS = [
  { id: 'bottom-pip', label: 'PIP 회피 + 하단', desc: '우측 상단 PIP 자리를 비우고 하단 정렬' },
  { id: 'bottom', label: '하단 치우침', desc: '전체 폭 기준으로 하단 정렬' },
  { id: 'top', label: '상단 치우침', desc: '전체 폭 기준으로 상단 정렬' },
  { id: 'contain', label: '중앙 맞춤', desc: '16:9 화면 정중앙에 맞춤' },
  { id: 'slide', label: '원래 PPT 그대로', desc: '원본 슬라이드의 악보 위치·크기 유지' }
];

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8');

export function nfc(s) {
  return String(s || '').normalize('NFC');
}

export function cleanName(s) {
  return (
    nfc(s)
      .replace(/[<>:"/\\|?*]/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\.+$/, '') || 'untitled'
  );
}

export function computeOutputName(filename, suffix = 'PPT투명') {
  const stem = nfc(filename).replace(/\.(pptx?|PPTX?)$/, '');
  const base = cleanName(stem);
  const suf = cleanName(suffix || '');
  if (!suf || suf === 'untitled') return base;
  return cleanName(`${base} ${suf}`);
}

export function extractNumber(name) {
  const s = nfc(name);
  let m = s.match(/(?:^|[\s_\-])(\d+)(?:장|[\s_\-]|$)/);
  if (!m) m = s.match(/(\d+)/);
  return m ? String(parseInt(m[1], 10)) : '';
}

function fnv1aHex(str) {
  let h = 0x811c9dc5;
  const bytes = textEncoder.encode(nfc(str));
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(6, '0').slice(0, 6);
}

export function makeMediaPrefix(songName) {
  const num = extractNumber(songName);
  const hash = fnv1aHex(songName);
  if (num) {
    return `hymn_${String(parseInt(num, 10)).padStart(3, '0')}_${hash}`;
  }
  return `hymn_${hash}`;
}

export function newUuid() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID().toUpperCase();
  }
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) bytes[i] = (Math.random() * 256) | 0;
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`.toUpperCase();
}

export function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// ── Pure-JS CRC32 & ZIP Reader/Writer ─────────────────────────────────────
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

async function inflateRaw(bytes) {
  if (typeof DecompressionStream !== 'undefined') {
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const chunks = [];
    const reader = ds.readable.getReader();
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.length;
    }
    const out = new Uint8Array(total);
    let off = 0;
    for (const ch of chunks) {
      out.set(ch, off);
      off += ch.length;
    }
    return out;
  }
  throw new Error("DecompressionStream('deflate-raw')를 지원하지 않는 환경입니다.");
}

function u16(view, off) { return view.getUint16(off, true); }
function u32(view, off) { return view.getUint32(off, true); }
function i16(view, off) { return view.getInt16(off, true); }
function i32(view, off) { return view.getInt32(off, true); }

export async function readZip(buffer) {
  const buf = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

  let eocdOff = -1;
  const minOff = Math.max(0, buf.length - 65557);
  for (let p = buf.length - 22; p >= minOff; p--) {
    if (buf[p] === 0x50 && buf[p + 1] === 0x4b && buf[p + 2] === 0x05 && buf[p + 3] === 0x06) {
      eocdOff = p;
      break;
    }
  }
  if (eocdOff < 0) throw new Error('유효한 ZIP/PPTX 파일이 아닙니다 (EOCD 없음).');

  const totalEntries = u16(view, eocdOff + 10);
  const cdOffset = u32(view, eocdOff + 16);
  const entries = new Map();

  let pos = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (u32(view, pos) !== 0x02014b50) break;
    const method = u16(view, pos + 10);
    const compSize = u32(view, pos + 20);
    const nameLen = u16(view, pos + 28);
    const extraLen = u16(view, pos + 30);
    const commentLen = u16(view, pos + 32);
    const localOff = u32(view, pos + 42);
    const nameBytes = buf.subarray(pos + 46, pos + 46 + nameLen);
    const name = nfc(textDecoder.decode(nameBytes));
    pos += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue;
    if (u32(view, localOff) !== 0x04034b50) continue;
    const lNameLen = u16(view, localOff + 26);
    const lExtraLen = u16(view, localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const rawSlice = buf.subarray(dataStart, dataStart + compSize);

    let data;
    if (method === 0) {
      data = new Uint8Array(rawSlice);
    } else if (method === 8) {
      data = await inflateRaw(rawSlice);
    } else {
      throw new Error(`지원되지 않는 ZIP 압축 방식(${method}): ${name}`);
    }
    entries.set(name, data);
  }
  return entries;
}

export function writeZip(files) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const f of files) {
    const nameStr = nfc(f.name).replace(/\\/g, '/');
    const nameBytes = textEncoder.encode(nameStr);
    const data = f.data instanceof Uint8Array ? f.data : new Uint8Array(f.data);
    const crc = crc32(data);
    const flags = 0x0800; // UTF-8 filename

    const lfh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, flags, true);
    lv.setUint16(8, 0, true); // STORE
    lv.setUint16(10, 0x5421, true);
    lv.setUint16(12, 0x5990, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lfh.set(nameBytes, 30);

    localParts.push(lfh, data);

    const cdh = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdh.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 0x031e, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, flags, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0x5421, true);
    cv.setUint16(14, 0x5990, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    cdh.set(nameBytes, 46);
    cdParts.push(cdh);

    offset += lfh.length + data.length;
  }

  const cdStart = offset;
  let cdSize = 0;
  for (const c of cdParts) cdSize += c.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdStart, true);
  ev.setUint16(20, 0, true);

  const out = new Uint8Array(offset + cdSize + 22);
  let pos = 0;
  for (const p of localParts) { out.set(p, pos); pos += p.length; }
  for (const c of cdParts) { out.set(c, pos); pos += c.length; }
  out.set(eocd, pos);
  return out;
}

// ── Lightweight XML Parser ────────────────────────────────────────────────
function decodeXmlEntities(str) {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)));
}

function parseXmlFallback(xmlStr) {
  const root = { tag: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  const tokenRe = /<(\/?)([A-Za-z_][\w:.-]*)([^>]*?)(\/?)>|([^<]+)/g;
  const attrRe = /([A-Za-z_][\w:.-]*)\s*=\s*"([^"]*)"|([A-Za-z_][\w:.-]*)\s*=\s*'([^']*)'/g;
  const cleaned = xmlStr.replace(/<\?[\s\S]*?\?>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  let m;
  while ((m = tokenRe.exec(cleaned)) !== null) {
    if (m[5] !== undefined) {
      stack[stack.length - 1].text += decodeXmlEntities(m[5]);
      continue;
    }
    const isClose = m[1] === '/';
    const tag = m[2];
    const attrStr = m[3] || '';
    const selfClose = m[4] === '/';
    if (isClose) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const attrs = {};
    let am;
    attrRe.lastIndex = 0;
    while ((am = attrRe.exec(attrStr)) !== null) {
      const k = am[1] || am[3];
      const v = am[2] !== undefined ? am[2] : am[4];
      attrs[k] = decodeXmlEntities(v);
    }
    const node = { tag, attrs, children: [], text: '' };
    stack[stack.length - 1].children.push(node);
    if (!selfClose) stack.push(node);
  }
  return root.children[0] || root;
}

function wrapDomNode(el) {
  return {
    tag: el.tagName,
    attrs: (() => {
      const out = {};
      if (el.attributes) {
        for (let i = 0; i < el.attributes.length; i++) {
          const a = el.attributes[i];
          out[a.name] = a.value;
        }
      }
      return out;
    })(),
    get children() {
      const arr = [];
      for (let i = 0; i < el.children.length; i++) arr.push(wrapDomNode(el.children[i]));
      return arr;
    },
    get text() { return el.textContent || ''; }
  };
}

export function parseXml(bytesOrStr) {
  const str = typeof bytesOrStr === 'string' ? bytesOrStr : textDecoder.decode(bytesOrStr);
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(str, 'application/xml');
    if (doc && doc.documentElement && !doc.querySelector('parsererror')) {
      return wrapDomNode(doc.documentElement);
    }
  }
  return parseXmlFallback(str);
}

function localName(tag) {
  const idx = tag.indexOf(':');
  return idx >= 0 ? tag.slice(idx + 1) : tag;
}

function findFirstChild(node, lname) {
  for (const ch of node.children) {
    if (localName(ch.tag) === lname) return ch;
  }
  return null;
}

function findAllDesc(node, lname, out = []) {
  for (const ch of node.children) {
    if (localName(ch.tag) === lname) out.push(ch);
    findAllDesc(ch, lname, out);
  }
  return out;
}

function getAttr(node, ...names) {
  for (const n of names) {
    if (node.attrs[n] !== undefined) return node.attrs[n];
  }
  for (const [k, v] of Object.entries(node.attrs)) {
    if (names.includes(localName(k))) return v;
  }
  return undefined;
}

function probeImageMeta(bytes) {
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const w = dv.getUint32(16, false);
    const h = dv.getUint32(20, false);
    const colorType = bytes[25];
    return { mime: 'image/png', width: w, height: h, hasAlphaChannel: colorType === 6 || colorType === 4 };
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let p = 2;
    while (p + 9 < bytes.length) {
      if (bytes[p] !== 0xff) { p++; continue; }
      const marker = bytes[p + 1];
      const len = (bytes[p + 2] << 8) | bytes[p + 3];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        const h = (bytes[p + 5] << 8) | bytes[p + 6];
        const w = (bytes[p + 7] << 8) | bytes[p + 8];
        return { mime: 'image/jpeg', width: w, height: h, hasAlphaChannel: false };
      }
      p += 2 + Math.max(2, len);
    }
    return { mime: 'image/jpeg', width: 0, height: 0, hasAlphaChannel: false };
  }
  if (bytes.length >= 10 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { mime: 'image/gif', width: dv.getUint16(6, true), height: dv.getUint16(8, true), hasAlphaChannel: true };
  }
  return { mime: 'image/png', width: 0, height: 0, hasAlphaChannel: false };
}

function resolveZipTarget(baseDir, target) {
  const clean = target.replace(/\\/g, '/');
  if (clean.startsWith('/')) return clean.slice(1);
  const parts = (baseDir ? baseDir.split('/') : []).concat(clean.split('/'));
  const stack = [];
  for (const p of parts) {
    if (!p || p === '.') continue;
    if (p === '..') stack.pop();
    else stack.push(p);
  }
  return stack.join('/');
}

function parseRels(zipMap, relsPath) {
  const map = new Map();
  const raw = zipMap.get(relsPath);
  if (!raw) return map;
  const root = parseXml(raw);
  const baseDir = relsPath.replace(/\/_rels\/[^/]+$/, '').replace(/^_rels\/[^/]+$/, '');
  for (const rel of findAllDesc(root, 'Relationship')) {
    const id = getAttr(rel, 'Id');
    const target = getAttr(rel, 'Target');
    const targetMode = getAttr(rel, 'TargetMode');
    if (id && target && targetMode !== 'External') {
      map.set(id, resolveZipTarget(baseDir, target));
    }
  }
  return map;
}

function collectGroupTextChars(grpNode) {
  let chars = 0;
  let hasPic = false;
  for (const ch of grpNode.children) {
    const ln = localName(ch.tag);
    if (ln === 'grpSp') {
      const sub = collectGroupTextChars(ch);
      chars += sub.chars;
      hasPic = hasPic || sub.hasPic;
    } else if (ln === 'pic' || findAllDesc(ch, 'blip').length > 0) {
      hasPic = true;
    } else if (ln === 'sp') {
      for (const t of findAllDesc(ch, 't')) {
        chars += (t.text || '').replace(/\s+/g, '').length;
      }
    }
  }
  return { hasPic, chars };
}

function readXfrm(spPrOrGrpPr) {
  if (!spPrOrGrpPr) return null;
  const xfrm = findFirstChild(spPrOrGrpPr, 'xfrm');
  if (!xfrm) return null;
  const off = findFirstChild(xfrm, 'off');
  const ext = findFirstChild(xfrm, 'ext');
  const chOff = findFirstChild(xfrm, 'chOff');
  const chExt = findFirstChild(xfrm, 'chExt');
  return {
    x: off ? parseFloat(getAttr(off, 'x') || '0') : 0,
    y: off ? parseFloat(getAttr(off, 'y') || '0') : 0,
    w: ext ? parseFloat(getAttr(ext, 'cx') || '0') : 0,
    h: ext ? parseFloat(getAttr(ext, 'cy') || '0') : 0,
    chX: chOff ? parseFloat(getAttr(chOff, 'x') || '0') : null,
    chY: chOff ? parseFloat(getAttr(chOff, 'y') || '0') : null,
    chW: chExt ? parseFloat(getAttr(chExt, 'cx') || '0') : null,
    chH: chExt ? parseFloat(getAttr(chExt, 'cy') || '0') : null
  };
}

export async function parsePptx(buffer) {
  const zipMap = await readZip(buffer);
  const presRaw = zipMap.get('ppt/presentation.xml');
  if (!presRaw) throw new Error('ppt/presentation.xml을 찾을 수 없습니다.');

  const presRoot = parseXml(presRaw);
  const sldSz = findFirstChild(presRoot, 'sldSz');
  const slideW = sldSz ? parseFloat(getAttr(sldSz, 'cx') || '12192000') : 12192000;
  const slideH = sldSz ? parseFloat(getAttr(sldSz, 'cy') || '6858000') : 6858000;
  const slideArea = Math.max(slideW * slideH, 1);

  const presRels = parseRels(zipMap, 'ppt/_rels/presentation.xml.rels');
  const sldIdLst = findFirstChild(presRoot, 'sldIdLst');
  const slidePaths = [];
  if (sldIdLst) {
    for (const sldId of sldIdLst.children) {
      if (localName(sldId.tag) !== 'sldId') continue;
      const rIdAttr =
        sldId.attrs['r:id'] ||
        Object.entries(sldId.attrs).find(([k, v]) => k.endsWith(':id') && /^rId/i.test(v))?.[1];
      const target = rIdAttr ? presRels.get(rIdAttr) : null;
      if (target && zipMap.has(target)) slidePaths.push(target);
    }
  }
  if (slidePaths.length === 0) {
    for (const key of Array.from(zipMap.keys()).sort()) {
      if (/^ppt\/slides\/slide\d+\.xml$/i.test(key)) slidePaths.push(key);
    }
  }

  const slides = [];
  for (const slidePath of slidePaths) {
    const slideRoot = parseXml(zipMap.get(slidePath));
    const relsPath = slidePath.replace(/^ppt\/slides\/([^/]+)$/, 'ppt/slides/_rels/$1.rels');
    const slideRels = parseRels(zipMap, relsPath);

    const cSld = findFirstChild(slideRoot, 'cSld');
    const spTree = cSld ? findFirstChild(cSld, 'spTree') : null;
    const entries = [];

    function walkTree(container, sx, sy, ox, oy, chx, chy, inBadgeGroup = false) {
      for (const node of container.children) {
        const ln = localName(node.tag);
        if (ln === 'grpSp') {
          const grpSpPr = findFirstChild(node, 'grpSpPr');
          const xf = readXfrm(grpSpPr) || { x: 0, y: 0, w: 0, h: 0, chX: 0, chY: 0, chW: 0, chH: 0 };
          const absOx = ox + (xf.x - chx) * sx;
          const absOy = oy + (xf.y - chy) * sy;
          const absW = xf.w * sx;
          const absH = xf.h * sy;
          const gChX = xf.chX !== null ? xf.chX : xf.x;
          const gChY = xf.chY !== null ? xf.chY : xf.y;
          const gChW = xf.chW !== null ? xf.chW : xf.w;
          const gChH = xf.chH !== null ? xf.chH : xf.h;
          const nsx = gChW > 0 ? absW / gChW : sx;
          const nsy = gChH > 0 ? absH / gChH : sy;

          const stats = collectGroupTextChars(node);
          const isSmallBadge = (absW * absH) / slideArea < 0.08 && stats.chars > 0;
          const isVerseBtn = stats.hasPic && stats.chars > 0 && stats.chars <= 8;
          walkTree(node, nsx, nsy, absOx, absOy, gChX, gChY, inBadgeGroup || isSmallBadge || isVerseBtn);
          continue;
        }

        if (ln === 'pic' || ln === 'sp') {
          const blips = findAllDesc(node, 'blip');
          if (blips.length === 0) continue;
          const blip = blips[0];
          const embedId =
            blip.attrs['r:embed'] ||
            Object.entries(blip.attrs).find(([k]) => k.endsWith(':embed'))?.[1];
          if (!embedId) continue;
          const mediaPath = slideRels.get(embedId);
          const blob = mediaPath ? zipMap.get(mediaPath) : null;
          if (!blob) continue;

          const spPr = findFirstChild(node, 'spPr');
          const xf = readXfrm(spPr);
          if (!xf || xf.w <= 0 || xf.h <= 0) continue;

          const blipFill = findFirstChild(node, 'blipFill');
          const srcRect = blipFill ? findFirstChild(blipFill, 'srcRect') : null;
          const pct = (attr) => {
            const v = srcRect ? getAttr(srcRect, attr) : undefined;
            return v !== undefined ? Math.max(0, Math.min(0.99, parseFloat(v) / 100000)) : 0;
          };

          const meta = probeImageMeta(blob);
          entries.push({
            blob,
            mime: meta.mime,
            naturalW: meta.width,
            naturalH: meta.height,
            hasAlphaChannel: meta.hasAlphaChannel,
            leftEmu: ox + (xf.x - chx) * sx,
            topEmu: oy + (xf.y - chy) * sy,
            widthEmu: xf.w * sx,
            heightEmu: xf.h * sy,
            cropL: pct('l'),
            cropR: pct('r'),
            cropT: pct('t'),
            cropB: pct('b'),
            fromBadgeGroup: inBadgeGroup
          });
        }
      }
    }

    if (spTree) walkTree(spTree, 1, 1, 0, 0, 0, 0);
    slides.push({ slideW, slideH, entries });
  }

  return { format: 'pptx', slideW, slideH, slides, warning: null };
}

// ── Legacy Binary .ppt (OLE2 CFBF) Parser ─────────────────────────────────
function readOle2Streams(buffer) {
  const buf = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (buf.length < 512) throw new Error('파일이 너무 작아 유효한 .ppt 파일이 아닙니다.');
  const sig = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
  for (let i = 0; i < 8; i++) {
    if (buf[i] !== sig[i]) throw new Error('OLE2 바이너리 .ppt 헤더가 일치하지 않습니다.');
  }
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const sectorSize = 1 << u16(dv, 30);
  const miniSectorSize = 1 << u16(dv, 32);
  const numFatSectors = u32(dv, 44);
  const firstDirSector = u32(dv, 48);
  const miniCutoff = u32(dv, 56);
  const firstMiniFatSector = u32(dv, 60);
  const numMiniFatSectors = u32(dv, 64);
  const firstDifatSector = u32(dv, 68);
  const numDifatSectors = u32(dv, 72);

  const ENDOFCHAIN = 0xfffffffe;
  const FREESECT = 0xffffffff;

  const readSector = (secId) => {
    const off = (secId + 1) * sectorSize;
    return buf.subarray(off, Math.min(buf.length, off + sectorSize));
  };

  const fatSecIds = [];
  for (let i = 0; i < 109 && fatSecIds.length < numFatSectors; i++) {
    const sid = u32(dv, 76 + i * 4);
    if (sid !== FREESECT) fatSecIds.push(sid);
  }
  let difatSid = firstDifatSector;
  for (let d = 0; d < numDifatSectors && difatSid < 0xfffffffa; d++) {
    const s = readSector(difatSid);
    const sdv = new DataView(s.buffer, s.byteOffset, s.byteLength);
    const entriesPerSec = sectorSize / 4 - 1;
    for (let i = 0; i < entriesPerSec && fatSecIds.length < numFatSectors; i++) {
      const sid = u32(sdv, i * 4);
      if (sid !== FREESECT) fatSecIds.push(sid);
    }
    difatSid = u32(sdv, entriesPerSec * 4);
  }

  const fat = [];
  for (const sid of fatSecIds) {
    const s = readSector(sid);
    const sdv = new DataView(s.buffer, s.byteOffset, s.byteLength);
    for (let i = 0; i < sectorSize / 4; i++) fat.push(u32(sdv, i * 4));
  }

  const readChain = (startSid, sizeLimit = null) => {
    if (startSid >= 0xfffffffa) return new Uint8Array(0);
    const chunks = [];
    let sid = startSid;
    let total = 0;
    const seen = new Set();
    while (sid < 0xfffffffa && !seen.has(sid)) {
      seen.add(sid);
      const s = readSector(sid);
      chunks.push(s);
      total += s.length;
      if (sizeLimit !== null && total >= sizeLimit) break;
      sid = fat[sid];
      if (sid === undefined || sid === ENDOFCHAIN || sid === FREESECT) break;
    }
    const out = new Uint8Array(sizeLimit !== null ? Math.min(total, sizeLimit) : total);
    let pos = 0;
    for (const c of chunks) {
      const take = Math.min(c.length, out.length - pos);
      if (take <= 0) break;
      out.set(c.subarray(0, take), pos);
      pos += take;
    }
    return out;
  };

  const dirBytes = readChain(firstDirSector);
  const dirDv = new DataView(dirBytes.buffer, dirBytes.byteOffset, dirBytes.byteLength);
  const dirEntries = [];
  for (let off = 0; off + 128 <= dirBytes.length; off += 128) {
    const nameLen = u16(dirDv, off + 64);
    const objType = dirBytes[off + 66];
    if (objType === 0 || nameLen < 2) continue;
    let name = '';
    for (let j = 0; j + 2 <= nameLen - 2; j += 2) {
      name += String.fromCharCode(u16(dirDv, off + j));
    }
    const startSid = u32(dirDv, off + 116);
    const sizeLow = u32(dirDv, off + 120);
    dirEntries.push({ name, objType, startSid, size: sizeLow });
  }

  const rootEntry = dirEntries.find((e) => e.objType === 5);
  const miniStream = rootEntry ? readChain(rootEntry.startSid, rootEntry.size) : new Uint8Array(0);
  const miniFatBytes = numMiniFatSectors > 0 ? readChain(firstMiniFatSector) : new Uint8Array(0);
  const miniFatDv = new DataView(miniFatBytes.buffer, miniFatBytes.byteOffset, miniFatBytes.byteLength);
  const miniFat = [];
  for (let i = 0; i + 4 <= miniFatBytes.length; i += 4) miniFat.push(u32(miniFatDv, i));

  const readMiniChain = (startSid, size) => {
    const out = new Uint8Array(size);
    let sid = startSid;
    let pos = 0;
    const seen = new Set();
    while (sid < 0xfffffffa && pos < size && !seen.has(sid)) {
      seen.add(sid);
      const off = sid * miniSectorSize;
      const take = Math.min(miniSectorSize, size - pos, miniStream.length - off);
      if (take <= 0) break;
      out.set(miniStream.subarray(off, off + take), pos);
      pos += take;
      sid = miniFat[sid];
    }
    return out;
  };

  const streams = new Map();
  for (const e of dirEntries) {
    if (e.objType !== 2) continue;
    const data = e.size < miniCutoff ? readMiniChain(e.startSid, e.size) : readChain(e.startSid, e.size);
    streams.set(e.name, data);
  }
  return streams;
}

function extractPptPictures(picBytes) {
  const blips = new Map();
  const dv = new DataView(picBytes.buffer, picBytes.byteOffset, picBytes.byteLength);
  let pos = 0;
  while (pos + 8 <= picBytes.length) {
    const verInst = u16(dv, pos);
    const recType = u16(dv, pos + 2);
    const recLen = u32(dv, pos + 4);
    if (recLen === 0 || pos + 8 + recLen > picBytes.length) break;

    const recInst = verInst >> 4;
    const bodyStart = pos + 8;
    let skip = 0;
    let ok = false;
    if (recType === 0xf01e || recType === 0xf01d || recType === 0xf01f || recType === 0xf029 || recType === 0xf02a) {
      const isTwoUid = (recInst & 0x001) === 1;
      skip = (isTwoUid ? 32 : 16) + 1;
      ok = true;
    }

    if (ok && skip < recLen) {
      const raw = picBytes.subarray(bodyStart + skip, bodyStart + recLen);
      const meta = probeImageMeta(raw);
      blips.set(pos, {
        blob: new Uint8Array(raw),
        mime: meta.mime,
        width: meta.width,
        height: meta.height,
        hasAlphaChannel: meta.hasAlphaChannel
      });
    }
    pos += 8 + recLen;
  }
  return blips;
}

function walkPptRecords(bytes, start, end, onRecord) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = start;
  while (pos + 8 <= end) {
    const verInst = u16(dv, pos);
    const recType = u16(dv, pos + 2);
    const recLen = u32(dv, pos + 4);
    if (pos + 8 + recLen > end) break;
    const recVer = verInst & 0x0f;
    const recInst = verInst >> 4;
    const bodyStart = pos + 8;
    const bodyEnd = bodyStart + recLen;
    onRecord({ pos, recVer, recInst, recType, recLen, bodyStart, bodyEnd, dv });
    pos = bodyEnd;
  }
}

export async function parsePptBinary(buffer) {
  const streams = readOle2Streams(buffer);
  const picBytes = streams.get('Pictures');
  if (!picBytes || picBytes.length === 0) {
    throw new Error('.ppt 파일 안에 Pictures 스트림(이미지)이 없습니다.');
  }
  const blips = extractPptPictures(picBytes);
  const docBytes = streams.get('PowerPoint Document');
  if (!docBytes || docBytes.length === 0) {
    throw new Error('.ppt 파일 안에 PowerPoint Document 스트림이 없습니다.');
  }

  let slideW = 12192000;
  let slideH = 6858000;
  const fbseOffsets = [];
  const persistOffsets = new Map();
  const slidePersistRefs = [];

  const scanContainer = (start, end) => {
    walkPptRecords(docBytes, start, end, (rec) => {
      if (rec.recType === 0x03e9 && rec.recLen >= 8) {
        const sx = i32(rec.dv, rec.bodyStart);
        const sy = i32(rec.dv, rec.bodyStart + 4);
        if (sx > 0 && sy > 0) {
          slideW = sx * 1587.5;
          slideH = sy * 1587.5;
        }
      } else if (rec.recType === 0xf007 && rec.recLen >= 36) {
        const foDelay = u32(rec.dv, rec.bodyStart + 28);
        fbseOffsets.push(foDelay);
      } else if ((rec.recType === 0x1772 || rec.recType === 0x1771) && rec.recLen >= 4) {
        let p = rec.bodyStart;
        while (p + 4 <= rec.bodyEnd) {
          const info = u32(rec.dv, p);
          p += 4;
          const startId = info & 0x000fffff;
          const count = info >> 20;
          for (let k = 0; k < count && p + 4 <= rec.bodyEnd; k++) {
            persistOffsets.set(startId + k, u32(rec.dv, p));
            p += 4;
          }
        }
      } else if (rec.recType === 0x0ff0 && rec.recInst === 0) {
        walkPptRecords(docBytes, rec.bodyStart, rec.bodyEnd, (sub) => {
          if (sub.recType === 0x03f3 && sub.recLen >= 4) {
            slidePersistRefs.push(u32(sub.dv, sub.bodyStart));
          }
        });
      } else if (rec.recVer === 0x0f) {
        scanContainer(rec.bodyStart, rec.bodyEnd);
      }
    });
  };

  scanContainer(0, docBytes.length);

  const slides = [];
  const docDv = new DataView(docBytes.buffer, docBytes.byteOffset, docBytes.byteLength);

  for (const pid of slidePersistRefs) {
    const off = persistOffsets.get(pid);
    if (off === undefined || off + 8 > docBytes.length) continue;
    const slideLen = u32(docDv, off + 4);
    const slideEnd = Math.min(docBytes.length, off + 8 + slideLen);
    const entries = [];

    const scanSlideShapes = (s, e) => {
      walkPptRecords(docBytes, s, e, (rec) => {
        if (rec.recType === 0xf004) {
          let isBg = false;
          let pib = 0;
          let anchor = null;

          walkPptRecords(docBytes, rec.bodyStart, rec.bodyEnd, (sr) => {
            if (sr.recType === 0xf00a && sr.recLen >= 8) {
              const flags = u32(sr.dv, sr.bodyStart + 4);
              if (flags & 0x0400) isBg = true;
            } else if (sr.recType === 0xf00b) {
              const nProps = sr.recInst;
              let p = sr.bodyStart;
              for (let i = 0; i < nProps && p + 6 <= sr.bodyEnd; i++) {
                const pidRaw = u16(sr.dv, p);
                const propId = pidRaw & 0x3fff;
                const val = u32(sr.dv, p + 2);
                if (propId === 0x0104) pib = val;
                p += 6;
              }
            } else if (sr.recType === 0xf010 && sr.recLen >= 8) {
              const top = i16(sr.dv, sr.bodyStart);
              const left = i16(sr.dv, sr.bodyStart + 2);
              const right = i16(sr.dv, sr.bodyStart + 4);
              const bottom = i16(sr.dv, sr.bodyStart + 6);
              anchor = {
                leftEmu: left * 1587.5,
                topEmu: top * 1587.5,
                widthEmu: Math.max(0, (right - left) * 1587.5),
                heightEmu: Math.max(0, (bottom - top) * 1587.5)
              };
            } else if (sr.recType === 0xf00f && sr.recLen >= 16 && !anchor) {
              const left = i32(sr.dv, sr.bodyStart);
              const top = i32(sr.dv, sr.bodyStart + 4);
              const right = i32(sr.dv, sr.bodyStart + 8);
              const bottom = i32(sr.dv, sr.bodyStart + 12);
              anchor = {
                leftEmu: left * 1587.5,
                topEmu: top * 1587.5,
                widthEmu: Math.max(0, (right - left) * 1587.5),
                heightEmu: Math.max(0, (bottom - top) * 1587.5)
              };
            }
          });

          if (!isBg && pib > 0 && pib <= fbseOffsets.length) {
            const foDelay = fbseOffsets[pib - 1];
            const blip = blips.get(foDelay);
            if (blip) {
              const box =
                anchor && anchor.widthEmu > 0 && anchor.heightEmu > 0
                  ? anchor
                  : { leftEmu: 0, topEmu: 0, widthEmu: slideW, heightEmu: slideH };
              entries.push({
                blob: blip.blob,
                mime: blip.mime,
                naturalW: blip.width,
                naturalH: blip.height,
                hasAlphaChannel: blip.hasAlphaChannel,
                leftEmu: box.leftEmu,
                topEmu: box.topEmu,
                widthEmu: box.widthEmu,
                heightEmu: box.heightEmu,
                cropL: 0, cropR: 0, cropT: 0, cropB: 0
              });
            }
          }
        } else if (rec.recVer === 0x0f) {
          scanSlideShapes(rec.bodyStart, rec.bodyEnd);
        }
      });
    };

    scanSlideShapes(off + 8, slideEnd);
    if (entries.length > 0) slides.push({ slideW, slideH, entries });
  }

  let warning = null;
  if (slides.length === 0) {
    const ordered = Array.from(blips.entries()).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    const pngOnly = ordered.filter((b) => b.mime === 'image/png');
    const chosen = pngOnly.length > 0 ? pngOnly : ordered;
    for (const blip of chosen) {
      slides.push({
        slideW,
        slideH,
        entries: [{
          blob: blip.blob,
          mime: blip.mime,
          naturalW: blip.width,
          naturalH: blip.height,
          hasAlphaChannel: blip.hasAlphaChannel,
          leftEmu: 0,
          topEmu: 0,
          widthEmu: slideW,
          heightEmu: slideH,
          cropL: 0, cropR: 0, cropT: 0, cropB: 0
        }]
      });
    }
    warning = '구형 .ppt 슬라이드 구조가 비표준이어서 Pictures 스트림의 이미지를 순서대로 추출했습니다. 불필요한 슬라이드는 체크 해제해 주세요.';
  }

  return { format: 'ppt', slideW, slideH, slides, warning };
}

// ── Canvas Decoding, Transparency, Cloud Blur & Interactive Layout ────────
export function createCanvas(w, h) {
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  throw new Error('Canvas API를 사용할 수 없습니다.');
}

async function decodeImageToCanvas(blob, mime) {
  const url = URL.createObjectURL(new Blob([blob], { type: mime || 'image/png' }));
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('이미지 디코딩에 실패했습니다.'));
      el.src = url;
    });
    const c = createCanvas(img.naturalWidth || img.width, img.naturalHeight || img.height);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function inspectCanvasAlpha(canvas, whiteThreshold = 240) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const total = width * height || 1;
  let trans = 0;
  let opWhite = 0;
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a === 0) trans++;
    else if (a > 200 && Math.min(data[i], data[i + 1], data[i + 2]) >= whiteThreshold) opWhite++;
  }
  return {
    transparentRatio: trans / total,
    opaqueWhiteRatio: opWhite / total
  };
}

function processTransparency(srcCanvas, entry, opts) {
  const sw = srcCanvas.width;
  const sh = srcCanvas.height;
  const x0 = Math.round(sw * (entry.cropL || 0));
  const y0 = Math.round(sh * (entry.cropT || 0));
  const x1 = Math.max(x0 + 1, Math.round(sw * (1 - (entry.cropR || 0))));
  const y1 = Math.max(y0 + 1, Math.round(sh * (1 - (entry.cropB || 0))));
  const cw = Math.min(sw, x1) - x0;
  const ch = Math.min(sh, y1) - y0;

  const out = createCanvas(cw, ch);
  const ctx = out.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(srcCanvas, x0, y0, cw, ch, 0, 0, cw, ch);

  const imgData = ctx.getImageData(0, 0, cw, ch);
  const d = imgData.data;
  const stats = inspectCanvasAlpha(out, 240);

  const keepAlpha =
    opts.bgRemoveMode === 'keep' ||
    (opts.bgRemoveMode === 'auto' && stats.transparentRatio >= 0.03 && stats.opaqueWhiteRatio < 0.35);

  const wt = 240;
  const bt = 30;
  const denom = wt - bt;

  for (let i = 0; i < d.length; i += 4) {
    let r = d[i], g = d[i + 1], b = d[i + 2], a = d[i + 3];
    if (!keepAlpha) {
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const minC = Math.min(r, g, b);
      const maxC = Math.max(r, g, b);
      const chroma = maxC - minC;
      const satW = Math.max(0, Math.min(1, (chroma - 10) / 25));
      const bgMetric = (1 - satW) * lum + satW * minC;
      const alphaF = Math.max(0, Math.min(1, (wt - bgMetric) / denom));
      const safeA = alphaF > 1e-4 ? alphaF : 1;
      r = Math.max(0, Math.min(255, (r - 255 * (1 - alphaF)) / safeA));
      g = Math.max(0, Math.min(255, (g - 255 * (1 - alphaF)) / safeA));
      b = Math.max(0, Math.min(255, (b - 255 * (1 - alphaF)) / safeA));
      a = Math.max(0, Math.min(255, Math.round(a * alphaF)));
    }
    if (opts.invert) {
      r = 255 - r;
      g = 255 - g;
      b = 255 - b;
    }
    if ((!keepAlpha || opts.invert) && a === 0) {
      r = g = b = opts.invert ? 255 : 0;
    }
    d[i] = Math.round(r);
    d[i + 1] = Math.round(g);
    d[i + 2] = Math.round(b);
    d[i + 3] = a;
  }
  ctx.putImageData(imgData, 0, 0);
  return { canvas: out, stats };
}

function getOpaqueBounds(canvas) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  let top = -1, bottom = -1, left = width, right = -1;
  for (let y = 0; y < height; y++) {
    const rowOff = y * width * 4;
    for (let x = 0; x < width; x++) {
      if (data[rowOff + x * 4 + 3] > 0) {
        if (top < 0) top = y;
        bottom = y;
        if (x < left) left = x;
        if (x > right) right = x;
      }
    }
  }
  if (top < 0 || bottom < top || right < left) {
    return { empty: true, top: 0, bottom: height - 1, left: 0, right: width - 1 };
  }
  return { empty: false, top, bottom, left, right };
}

function cropCanvas(canvas, x, y, w, h) {
  const cw = Math.max(1, w);
  const ch = Math.max(1, h);
  if (x === 0 && y === 0 && cw === canvas.width && ch === canvas.height) return canvas;
  const out = createCanvas(cw, ch);
  out.getContext('2d').drawImage(canvas, x, y, cw, ch, 0, 0, cw, ch);
  return out;
}

function filterSlideEntries(decodedItems, slideArea, filterMode) {
  if (decodedItems.length <= 1 || filterMode === 'all') return decodedItems;

  const nonBadge = decodedItems.filter((it) => !it.entry.fromBadgeGroup);
  const baseItems = nonBadge.length > 0 ? nonBadge : decodedItems;

  if (filterMode === 'main') {
    const large = baseItems.filter((it) => (it.entry.widthEmu * it.entry.heightEmu) / slideArea >= 0.15);
    if (large.length > 0) {
      const hasTrans = large.some((it) => it.stats.transparentRatio >= 0.05);
      if (hasTrans) {
        const filtered = large.filter((it, idx) => {
          const areaRatio = (it.entry.widthEmu * it.entry.heightEmu) / slideArea;
          const isOpaqueBg =
            idx < large.length - 1 &&
            areaRatio >= 0.9 &&
            it.stats.transparentRatio < 0.01 &&
            it.stats.opaqueWhiteRatio < 0.5;
          return !isOpaqueBg;
        });
        if (filtered.length > 0) return filtered;
      }
      return large;
    }
    return [baseItems.reduce((a, b) => (a.entry.widthEmu * a.entry.heightEmu >= b.entry.widthEmu * b.entry.heightEmu ? a : b))];
  }

  // smart-transparent: prioritize transparent PNG layers, drop full-slide opaque photos
  const nonOpaqueBg = baseItems.filter((it) => {
    const areaRatio = (it.entry.widthEmu * it.entry.heightEmu) / slideArea;
    const isOpaqueFullPhoto =
      areaRatio >= 0.75 && it.stats.transparentRatio < 0.01 && it.stats.opaqueWhiteRatio < 0.45;
    return !isOpaqueFullPhoto;
  });
  const pool = nonOpaqueBg.length > 0 ? nonOpaqueBg : baseItems;
  const preTransparent = pool.filter((it) => it.stats.transparentRatio >= 0.03);
  if (preTransparent.length > 0) return preTransparent;

  return [pool.reduce((a, b) => (a.entry.widthEmu * a.entry.heightEmu >= b.entry.widthEmu * b.entry.heightEmu ? a : b))];
}

function prepareSlideData(slide, slideArea, opts) {
  return (async () => {
    const decoded = [];
    for (const ent of slide.entries) {
      const rawCanvas = await decodeImageToCanvas(ent.blob, ent.mime);
      const proc = processTransparency(rawCanvas, ent, opts);
      decoded.push({ entry: ent, canvas: proc.canvas, stats: proc.stats });
    }
    const kept = filterSlideEntries(decoded, slideArea, opts.filterMode);
    if (kept.length === 0) {
      return {
        empty: true,
        trimmedCanvas: createCanvas(1, 1),
        origBox: { x: Math.round(CANVAS_W * 0.1), y: Math.round(CANVAS_H * 0.35), w: Math.round(CANVAS_W * 0.8), h: Math.round(CANVAS_H * 0.3) }
      };
    }

    const slideScale = Math.min(CANVAS_W / slide.slideW, CANVAS_H / slide.slideH);
    const ox = (CANVAS_W - slide.slideW * slideScale) / 2;
    const oy = (CANVAS_H - slide.slideH * slideScale) / 2;

    if (kept.length === 1) {
      const item = kept[0];
      const src = item.canvas;
      const bounds = getOpaqueBounds(src);
      const rawBox = {
        x: ox + item.entry.leftEmu * slideScale,
        y: oy + item.entry.topEmu * slideScale,
        w: Math.max(1, item.entry.widthEmu * slideScale),
        h: Math.max(1, item.entry.heightEmu * slideScale)
      };

      if (bounds.empty) {
        return { empty: true, trimmedCanvas: createCanvas(1, 1), origBox: rawBox };
      }

      const trimmedW = bounds.right - bounds.left + 1;
      const trimmedH = bounds.bottom - bounds.top + 1;
      const trimmedCanvas = cropCanvas(src, bounds.left, bounds.top, trimmedW, trimmedH);

      const origBox = {
        x: rawBox.x + (bounds.left / src.width) * rawBox.w,
        y: rawBox.y + (bounds.top / src.height) * rawBox.h,
        w: Math.max(1, (trimmedW / src.width) * rawBox.w),
        h: Math.max(1, (trimmedH / src.height) * rawBox.h)
      };

      return { empty: false, trimmedCanvas, origBox };
    }

    // Multiple transparent layers: composite in 1920x1080 slide space first
    const comp = createCanvas(CANVAS_W, CANVAS_H);
    const ctx = comp.getContext('2d');
    for (const it of kept) {
      const dx = Math.round(ox + it.entry.leftEmu * slideScale);
      const dy = Math.round(oy + it.entry.topEmu * slideScale);
      const dw = Math.max(1, Math.round(it.entry.widthEmu * slideScale));
      const dh = Math.max(1, Math.round(it.entry.heightEmu * slideScale));
      ctx.drawImage(it.canvas, dx, dy, dw, dh);
    }
    const bounds = getOpaqueBounds(comp);
    if (bounds.empty) {
      return {
        empty: true,
        trimmedCanvas: createCanvas(1, 1),
        origBox: { x: 100, y: 300, w: CANVAS_W - 200, h: 400 }
      };
    }
    const tw = bounds.right - bounds.left + 1;
    const th = bounds.bottom - bounds.top + 1;
    return {
      empty: false,
      trimmedCanvas: cropCanvas(comp, bounds.left, bounds.top, tw, th),
      origBox: { x: bounds.left, y: bounds.top, w: tw, h: th }
    };
  })();
}

export function computeBottomPipScale(canvas, opts) {
  const iw = canvas.width;
  const ih = canvas.height;
  const margin = 50;
  const topMargin = 0;
  const pipGap = 20;
  const pipLeft = CANVAS_W - opts.pipMargin - opts.pipWidth - pipGap;
  const pipBottom = opts.pipMargin + opts.pipHeight + pipGap;
  const canvasBottom = CANVAS_H - opts.bottomMargin;

  let fitScale = Math.min((CANVAS_W - 2 * margin) / iw, (canvasBottom - topMargin) / ih);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const { data } = ctx.getImageData(0, 0, iw, ih);

  for (let iter = 0; iter < 4; iter++) {
    const curDstW = iw * fitScale;
    const curDstX = (CANVAS_W - curDstW) / 2;
    const srcPipX0 = Math.max(0, Math.floor((pipLeft - curDstX) / fitScale));
    if (srcPipX0 < iw) {
      let rightY0 = -1;
      for (let y = 0; y < ih && rightY0 < 0; y++) {
        const rowOff = y * iw * 4;
        for (let x = srcPipX0; x < iw; x++) {
          if (data[rowOff + x * 4 + 3] > 0) { rightY0 = y; break; }
        }
      }
      if (rightY0 >= 0) {
        const spanH = Math.max(1, ih - rightY0);
        const sPip = Math.max(0.01, (canvasBottom - pipBottom - 4) / spanH);
        const newScale = Math.min(fitScale, sPip);
        if (Math.abs(newScale - fitScale) < 1e-4) { fitScale = newScale; break; }
        fitScale = newScale;
        continue;
      }
    }
    break;
  }
  return fitScale;
}

export function computeSongScaleCap(preparedSlides, opts) {
  if (opts.fitMode !== 'bottom-pip' || preparedSlides.length <= 1) return null;
  const scaleCap = new Map();
  for (const sd of preparedSlides) {
    if (sd.empty) continue;
    const s = computeBottomPipScale(sd.trimmedCanvas, opts);
    const prev = scaleCap.get(sd.trimmedCanvas.width);
    if (prev === undefined || s < prev) scaleCap.set(sd.trimmedCanvas.width, s);
  }
  return scaleCap;
}

export function computeLayoutRect(slideData, opts, scaleCapByWidth) {
  const tc = slideData.trimmedCanvas;
  const iw = Math.max(1, tc.width);
  const ih = Math.max(1, tc.height);
  const margin = 50;
  const edgeMargin = Math.max(0, opts.bottomMargin ?? 35);
  const biasedMaxH = Math.max(240, Math.round((CANVAS_H - edgeMargin) * 0.68));

  let base;
  let anchor = 'center';
  if (opts.fitMode === 'slide') {
    base = {
      x: slideData.origBox.x,
      y: slideData.origBox.y,
      w: Math.max(1, slideData.origBox.w),
      h: Math.max(1, slideData.origBox.h)
    };
    anchor = 'center';
  } else if (opts.fitMode === 'contain') {
    const s = Math.min((CANVAS_W - 2 * margin) / iw, (CANVAS_H - 2 * margin) / ih);
    const w = Math.max(1, iw * s);
    const h = Math.max(1, ih * s);
    base = { x: (CANVAS_W - w) / 2, y: (CANVAS_H - h) / 2, w, h };
    anchor = 'center';
  } else if (opts.fitMode === 'top') {
    const s = Math.min((CANVAS_W - 2 * margin) / iw, biasedMaxH / ih);
    const w = Math.max(1, iw * s);
    const h = Math.max(1, ih * s);
    base = { x: (CANVAS_W - w) / 2, y: edgeMargin, w, h };
    anchor = 'top';
  } else if (opts.fitMode === 'bottom') {
    const s = Math.min((CANVAS_W - 2 * margin) / iw, biasedMaxH / ih);
    const w = Math.max(1, iw * s);
    const h = Math.max(1, ih * s);
    base = { x: (CANVAS_W - w) / 2, y: CANVAS_H - edgeMargin - h, w, h };
    anchor = 'bottom';
  } else {
    // bottom-pip (default)
    let s = computeBottomPipScale(tc, opts);
    if (scaleCapByWidth && scaleCapByWidth.has(iw)) {
      s = Math.min(s, scaleCapByWidth.get(iw));
    }
    const w = Math.max(1, iw * s);
    const h = Math.max(1, ih * s);
    base = { x: (CANVAS_W - w) / 2, y: CANVAS_H - edgeMargin - h, w, h };
    anchor = 'bottom';
  }

  const mul = Math.max(0.25, Math.min(2.5, opts.scaleMul ?? 1));
  const finalW = Math.max(20, Math.round(base.w * mul));
  const finalH = Math.max(20, Math.round(base.h * mul));
  const ox = opts.offsetX || 0;
  const oy = opts.offsetY || 0;
  const cx = (opts.fitMode === 'slide' ? base.x + base.w / 2 : CANVAS_W / 2) + ox;
  const finalX = Math.round(cx - finalW / 2);

  let finalY;
  if (anchor === 'bottom') {
    finalY = Math.round(CANVAS_H - edgeMargin - finalH + oy);
  } else if (anchor === 'top') {
    finalY = Math.round(edgeMargin + oy);
  } else {
    const cy = (opts.fitMode === 'slide' ? base.y + base.h / 2 : CANVAS_H / 2) + oy;
    finalY = Math.round(cy - finalH / 2);
  }

  return {
    base,
    anchor,
    final: {
      x: finalX,
      y: finalY,
      w: finalW,
      h: finalH
    }
  };
}

function boxBlur1DSeparable(src, w, h, radius) {
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);
  const denom = 2 * radius + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    for (let kx = 0; kx <= Math.min(radius, w - 1); kx++) sum += src[row + kx];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum / denom;
      const addIdx = x + radius + 1;
      const subIdx = x - radius;
      if (addIdx < w) sum += src[row + addIdx];
      if (subIdx >= 0) sum -= src[row + subIdx];
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let ky = 0; ky <= Math.min(radius, h - 1); ky++) sum += tmp[ky * w + x];
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = sum / denom;
      const addIdx = y + radius + 1;
      const subIdx = y - radius;
      if (addIdx < h) sum += tmp[addIdx * w + x];
      if (subIdx >= 0) sum -= tmp[subIdx * w + x];
    }
  }
  return dst;
}

export function computeSoftCloudAlphaMap(alphaBytes, width, height, opts = {}) {
  const opacity = Math.max(0, Math.min(1, opts.opacity ?? 0.84));
  const scaleDown = Math.max(1, opts.scaleDown ?? 4);
  const resScale = width / CANVAS_W;
  const sw = Math.max(1, Math.ceil(width / scaleDown));
  const sh = Math.max(1, Math.ceil(height / scaleDown));

  const small = new Uint8Array(sw * sh);
  let anyInk = false;
  for (let y = 0; y < height; y++) {
    const sy = Math.min(sh - 1, (y / scaleDown) | 0);
    const rowOff = y * width;
    const sRow = sy * sw;
    for (let x = 0; x < width; x++) {
      if (alphaBytes[rowOff + x] > 12) {
        small[sRow + Math.min(sw - 1, (x / scaleDown) | 0)] = 1;
        anyInk = true;
      }
    }
  }
  if (!anyInk || opacity <= 0) {
    return { sw, sh, scaleDown, alphaSmall: new Uint8Array(sw * sh) };
  }

  const dilR = Math.max(1, Math.round((24 * resScale) / scaleDown));
  const dilX = new Uint8Array(sw * sh);
  for (let y = 0; y < sh; y++) {
    const row = y * sw;
    let cnt = 0;
    for (let kx = 0; kx <= Math.min(dilR, sw - 1); kx++) cnt += small[row + kx];
    for (let x = 0; x < sw; x++) {
      dilX[row + x] = cnt > 0 ? 1 : 0;
      const addIdx = x + dilR + 1;
      const subIdx = x - dilR;
      if (addIdx < sw) cnt += small[row + addIdx];
      if (subIdx >= 0) cnt -= small[row + subIdx];
    }
  }
  let work = new Float32Array(sw * sh);
  for (let x = 0; x < sw; x++) {
    let cnt = 0;
    for (let ky = 0; ky <= Math.min(dilR, sh - 1); ky++) cnt += dilX[ky * sw + x];
    for (let y = 0; y < sh; y++) {
      work[y * sw + x] = cnt > 0 ? 1.0 : 0.0;
      const addIdx = y + dilR + 1;
      const subIdx = y - dilR;
      if (addIdx < sh) cnt += dilX[addIdx * sw + x];
      if (subIdx >= 0) cnt -= dilX[subIdx * sw + x];
    }
  }

  const sigmaSmall = (34.0 * resScale) / scaleDown;
  const blurR = Math.max(1, Math.round(Math.sqrt(sigmaSmall * sigmaSmall + 0.25) - 0.5));
  for (let p = 0; p < 3; p++) {
    work = boxBlur1DSeparable(work, sw, sh, blurR);
  }

  const alphaSmall = new Uint8Array(sw * sh);
  for (let i = 0; i < sw * sh; i++) {
    let a = Math.min(1.0, Math.max(0.0, work[i] * 1.45));
    a = a * a * (3.0 - 2.0 * a) * opacity;
    alphaSmall[i] = Math.max(0, Math.min(255, Math.round(a * 255.0)));
  }
  return { sw, sh, scaleDown, alphaSmall };
}

function applySoftCloudBackingToCanvas(scoreCanvas, opts) {
  const opacity = Math.max(0, Math.min(1, opts.cloudOpacity ?? 0.84));
  if (opacity <= 0) return scoreCanvas;

  const w = scoreCanvas.width;
  const h = scoreCanvas.height;
  const resScale = w / CANVAS_W;
  const sCtx = scoreCanvas.getContext('2d', { willReadFrequently: true });
  const sImg = sCtx.getImageData(0, 0, w, h).data;
  const alphaBytes = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) alphaBytes[i] = sImg[i * 4 + 3];

  const cloud = computeSoftCloudAlphaMap(alphaBytes, w, h, {
    opacity,
    scaleDown: w <= 960 ? 3 : 4
  });

  const smallCanvas = createCanvas(cloud.sw, cloud.sh);
  const smCtx = smallCanvas.getContext('2d', { willReadFrequently: true });
  const smData = smCtx.createImageData(cloud.sw, cloud.sh);
  const sd = smData.data;
  for (let i = 0; i < cloud.alphaSmall.length; i++) {
    const p = i * 4;
    sd[p] = 255;
    sd[p + 1] = 255;
    sd[p + 2] = 255;
    sd[p + 3] = cloud.alphaSmall[i];
  }
  smCtx.putImageData(smData, 0, 0);

  const backingCanvas = createCanvas(w, h);
  const bCtx = backingCanvas.getContext('2d', { willReadFrequently: true });
  bCtx.imageSmoothingEnabled = true;
  bCtx.imageSmoothingQuality = 'high';
  bCtx.drawImage(smallCanvas, 0, 0, w, h);

  if (opts.fitMode === 'bottom-pip') {
    const pipGap = 20;
    const pipSafeX = Math.round((CANVAS_W - opts.pipMargin - opts.pipWidth - pipGap) * resScale);
    const pipSafeY = Math.round((opts.pipMargin + opts.pipHeight + pipGap - 1) * resScale);
    const featherPx = Math.max(4, Math.round(26 * resScale));
    const x0 = Math.max(0, pipSafeX - featherPx - 4);
    const y1 = Math.min(h, pipSafeY + featherPx + 5);
    if (x0 < w && y1 > 0) {
      const regW = w - x0;
      const patch = bCtx.getImageData(x0, 0, regW, y1);
      const pd = patch.data;
      for (let y = 0; y < y1; y++) {
        const dy = Math.max(0, y - pipSafeY);
        const rowOff = y * regW * 4;
        for (let lx = 0; lx < regW; lx++) {
          const x = x0 + lx;
          if (x >= pipSafeX && y <= pipSafeY) {
            pd[rowOff + lx * 4 + 3] = 0;
          } else {
            const dx = Math.max(0, pipSafeX - x);
            const dist = Math.hypot(dx, dy);
            if (dist < featherPx) {
              const t = dist / featherPx;
              const mult = t * t * (3.0 - 2.0 * t);
              pd[rowOff + lx * 4 + 3] = Math.round(pd[rowOff + lx * 4 + 3] * mult);
            }
          }
        }
      }
      bCtx.putImageData(patch, x0, 0);
    }
  }

  const out = createCanvas(w, h);
  const oCtx = out.getContext('2d');
  oCtx.drawImage(backingCanvas, 0, 0);
  oCtx.drawImage(scoreCanvas, 0, 0);
  return out;
}

export function renderSlideCanvas(slideData, opts, scaleCapByWidth, { fastPreview = false } = {}) {
  const outW = fastPreview ? 960 : CANVAS_W;
  const outH = fastPreview ? 540 : CANVAS_H;
  const resScale = outW / CANVAS_W;

  const out = createCanvas(outW, outH);
  if (slideData.empty) {
    return { canvas: out, rect: { x: 0, y: 0, w: 0, h: 0 }, anchor: 'center' };
  }

  const { final, anchor } = computeLayoutRect(slideData, opts, scaleCapByWidth);
  const ctx = out.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = fastPreview ? 'medium' : 'high';
  ctx.drawImage(
    slideData.trimmedCanvas,
    Math.round(final.x * resScale),
    Math.round(final.y * resScale),
    Math.max(1, Math.round(final.w * resScale)),
    Math.max(1, Math.round(final.h * resScale))
  );

  const cloudOpacity = Math.max(0, Math.min(1, opts.cloudOpacity ?? 0.84));
  const finalCanvas =
    opts.cloudBacking && cloudOpacity > 0
      ? applySoftCloudBackingToCanvas(out, opts)
      : out;

  return { canvas: finalCanvas, rect: final, anchor };
}

export async function canvasToPngBytes(canvas) {
  if (typeof canvas.toBlob === 'function') {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    return new Uint8Array(await blob.arrayBuffer());
  }
  const b = await canvas.convertToBlob({ type: 'image/png' });
  return new Uint8Array(await b.arrayBuffer());
}

// ── ProPresenter 6 XML & .pro6x Builder (Pure Transparent — No BG Cue!) ────
function buildRectGeometryXml(indent) {
  return (
    `${indent}<RVRect3D rvXMLIvarName="position">{0 0 0 ${CANVAS_W} ${CANVAS_H}}</RVRect3D>\n` +
    `${indent}<shadow rvXMLIvarName="shadow">0|0 0 0 0.3333333432674408|{2.82842707633972, -2.82842707633972}</shadow>\n` +
    `${indent}<dictionary rvXMLIvarName="stroke">\n` +
    `${indent}  <NSColor rvXMLDictionaryKey="RVShapeElementStrokeColorKey">0 0 0 1</NSColor>\n` +
    `${indent}  <NSNumber rvXMLDictionaryKey="RVShapeElementStrokeWidthKey" hint="double">0</NSNumber>\n` +
    `${indent}</dictionary>\n`
  );
}

export function buildPro6Xml({ songName, songNumber, pngNames }) {
  const titleEsc = escapeXml(nfc(songName));
  const numEsc = escapeXml(String(songNumber || ''));
  let slidesXml = '';

  pngNames.forEach((pngName, idx) => {
    const slideNum = idx + 1;
    const pngEsc = escapeXml(nfc(pngName));

    slidesXml +=
      `        <RVDisplaySlide backgroundColor="0 0 0 0" highlightColor="0 0 0 0" drawingBackgroundColor="false" enabled="true" hotKey="" label="Slide ${slideNum}" notes="" UUID="${newUuid()}" chordChartPath="">\n` +
      `          <array rvXMLIvarName="cues" />\n` +
      `          <array rvXMLIvarName="displayElements">\n` +
      `            <RVImageElement UUID="${newUuid()}" typeID="0" displayDelay="0" locked="false" persistent="false" fromTemplate="false" opacity="1" source="${pngEsc}" displayName="${pngEsc}" bezelRadius="0" rotation="0" drawingFill="false" drawingShadow="false" drawingStroke="false" fillColor="0 0 0 0" scaleBehavior="0" flippedHorizontally="false" flippedVertically="false" scaleSize="{1, 1}" imageOffset="{0, 0}" manufactureURL="" manufactureName="" format="PNG image">\n` +
      buildRectGeometryXml('              ') +
      `            </RVImageElement>\n` +
      `          </array>\n` +
      `        </RVDisplaySlide>\n`;
  });

  return (
    `<?xml version="1.0" encoding="utf-8"?>\n` +
    `<RVPresentationDocument height="${CANVAS_H}" width="${CANVAS_W}" docType="0" versionNumber="600" usedCount="0" backgroundColor="0 0 0 0" drawingBackgroundColor="false" CCLIDisplay="false" lastDateUsed="" selectedArrangementID="" category="Song" resourcesDirectory="" notes="" CCLIAuthor="" CCLIArtistCredits="" CCLISongTitle="${titleEsc}" CCLIPublisher="" CCLICopyrightYear="" CCLISongNumber="${numEsc}" chordChartPath="" os="2" buildNumber="100991749" uuid="${newUuid()}">\n` +
    `  <RVTimeline timeOffset="0" duration="0" selectedMediaTrackIndex="-1" loop="false" rvXMLIvarName="timeline">\n` +
    `    <array rvXMLIvarName="timeCues" />\n` +
    `    <array rvXMLIvarName="mediaTracks" />\n` +
    `  </RVTimeline>\n` +
    `  <array rvXMLIvarName="groups">\n` +
    `    <RVSlideGrouping name="${titleEsc}" color="0 0 0 0" uuid="${newUuid()}">\n` +
    `      <array rvXMLIvarName="slides">\n` +
    slidesXml +
    `      </array>\n` +
    `    </RVSlideGrouping>\n` +
    `  </array>\n` +
    `  <array rvXMLIvarName="arrangements" />\n` +
    `</RVPresentationDocument>\n`
  );
}

export function buildPro6xBytes({ songName, slides }) {
  const cleanSong = nfc(songName);
  const pngNames = slides.map((s) => s.pngName);
  const xmlStr = buildPro6Xml({
    songName: cleanSong,
    songNumber: extractNumber(cleanSong),
    pngNames
  });
  const zipEntries = [];
  for (const s of slides) {
    zipEntries.push({ name: `${cleanSong}/media/${s.pngName}`, data: s.pngBytes });
  }
  zipEntries.push({ name: `${cleanSong}/${cleanSong}.pro6`, data: textEncoder.encode(xmlStr) });
  return writeZip(zipEntries);
}

export async function parseSongFile(fileRec, opts) {
  const lower = fileRec.name.toLowerCase();
  const parsed = lower.endsWith('.ppt')
    ? await parsePptBinary(fileRec.buffer)
    : await parsePptx(fileRec.buffer);
  const slideArea = Math.max(parsed.slideW * parsed.slideH, 1);

  const slides = [];
  for (let i = 0; i < parsed.slides.length; i++) {
    const data = await prepareSlideData(parsed.slides[i], slideArea, opts);
    slides.push({
      index: i + 1,
      included: true,
      data,
      thumbUrl: ''
    });
  }

  return {
    id: newUuid(),
    sourceName: fileRec.name,
    sourcePath: fileRec.path || '',
    sourceBuffer: fileRec.buffer,
    format: parsed.format,
    warning: parsed.warning,
    songName: computeOutputName(fileRec.name, opts.suffix),
    slides
  };
}

export async function exportSongToPro6xBytes(song, opts) {
  const songName = computeOutputName(song.sourceName, opts.suffix);
  const prefix = makeMediaPrefix(songName);
  const includedSlides = song.slides.filter((s) => s.included);
  if (includedSlides.length === 0) {
    throw new Error('포함된 슬라이드가 없습니다.');
  }

  const pad = song.slides.length >= 100 ? 3 : 2;
  const scaleCap = computeSongScaleCap(
    includedSlides.map((s) => s.data),
    opts
  );

  const outSlides = [];
  for (const sl of includedSlides) {
    const { canvas } = renderSlideCanvas(sl.data, opts, scaleCap, { fastPreview: false });
    const pngBytes = await canvasToPngBytes(canvas);
    const pngName = `${prefix}_slide_${String(sl.index).padStart(pad, '0')}.png`;
    outSlides.push({ pngName, pngBytes });
  }

  return {
    songName,
    fileName: `${songName}.pro6x`,
    bytes: buildPro6xBytes({ songName, slides: outSlides })
  };
}
