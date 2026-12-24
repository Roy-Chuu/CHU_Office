import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Pure Node.js PNG generator (zero external dependencies)
// Renders a crisp 1024x1024 RGBA icon for CHU_Office.

const SIZE = 1024;
const OUT_DIR = path.resolve(__dirname, '..', 'build');
const OUT_PNG = path.join(OUT_DIR, 'icon.png');
const OUT_SVG = path.join(OUT_DIR, 'icon.svg');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  const combined = Buffer.concat([typeBuf, data]);
  crcBuf.writeUInt32BE(crc32(combined), 0);
  return Buffer.concat([lenBuf, combined, crcBuf]);
}

function writePng(filePath, width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter type None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  const png = Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
  fs.writeFileSync(filePath, png);
}

// Signed distance to rounded rectangle centered at (cx, cy)
function sdRoundedBox(x, y, cx, cy, hw, hh, r) {
  const dx = Math.abs(x - cx) - (hw - r);
  const dy = Math.abs(y - cy) - (hh - r);
  const ox = Math.max(dx, 0);
  const oy = Math.max(dy, 0);
  return Math.sqrt(ox * ox + oy * oy) + Math.min(Math.max(dx, dy), 0) - r;
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function blend(buf, idx, r, g, b, a) {
  const sa = clamp01(a);
  if (sa <= 0) return;
  const da = buf[idx + 3] / 255;
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return;
  buf[idx] = Math.round((r * sa + buf[idx] * da * (1 - sa)) / outA);
  buf[idx + 1] = Math.round((g * sa + buf[idx + 1] * da * (1 - sa)) / outA);
  buf[idx + 2] = Math.round((b * sa + buf[idx + 2] * da * (1 - sa)) / outA);
  buf[idx + 3] = Math.round(outA * 255);
}

function drawRoundedRect(buf, cx, cy, hw, hh, r, colorFn) {
  const x0 = Math.max(0, Math.floor(cx - hw - 2));
  const x1 = Math.min(SIZE - 1, Math.ceil(cx + hw + 2));
  const y0 = Math.max(0, Math.floor(cy - hh - 2));
  const y1 = Math.min(SIZE - 1, Math.ceil(cy + hh + 2));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d = sdRoundedBox(x, y, cx, cy, hw, hh, r);
      if (d < 1.5) {
        const cov = clamp01(0.5 - d);
        const [cr, cg, cb, ca] = colorFn(x, y, d);
        blend(buf, (y * SIZE + x) * 4, cr, cg, cb, ca * cov);
      }
    }
  }
}

function generate() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const rgba = Buffer.alloc(SIZE * SIZE * 4);

  // Outer macOS-style squircle shadow
  drawRoundedRect(rgba, 512, 536, 412, 412, 184, (_x, _y, d) => {
    const a = d < 0 ? 0.22 : clamp01(1 - d / 2) * 0.22;
    return [10, 14, 38, a];
  });

  // Main indigo-to-blue gradient rounded square
  drawRoundedRect(rgba, 512, 512, 412, 412, 184, (x, y) => {
    const t = clamp01((x - 100) / 824 * 0.45 + (y - 100) / 824 * 0.65);
    // Deep sapphire -> vibrant indigo -> sky accent
    const r = lerp(42, 79, t);
    const g = lerp(74, 52, t);
    const b = lerp(196, 178, t);
    // Subtle top sheen
    const sheen = clamp01(1 - (y - 100) / 420) * 0.14;
    return [
      Math.min(255, r + sheen * 160),
      Math.min(255, g + sheen * 175),
      Math.min(255, b + sheen * 255),
      1
    ];
  });

  // Subtle back stacked document sheet (rotated/offset effect approximated as layered card)
  drawRoundedRect(rgba, 548, 492, 232, 290, 34, (x, y) => {
    const t = clamp01((y - 202) / 580);
    return [lerp(205, 175, t), lerp(224, 200, t), lerp(255, 248, t), 0.36];
  });

  // Middle stacked sheet
  drawRoundedRect(rgba, 522, 504, 232, 290, 34, () => [226, 236, 255, 0.56]);

  // Front crisp white document card
  drawRoundedRect(rgba, 488, 516, 236, 296, 36, (_x, y) => {
    const t = clamp01((y - 220) / 592);
    return [lerp(255, 242, t), lerp(255, 245, t), lerp(255, 252, t), 0.99];
  });

  // Colored format indicator bars on the card (representing HWP / PDF / PPT / XLS)
  // Top accent badge strip ("CHU" emblem bar)
  drawRoundedRect(rgba, 412, 344, 98, 40, 18, (x) => {
    const t = clamp01((x - 314) / 196);
    return [lerp(56, 99, t), lerp(110, 102, t), lerp(246, 241, t), 1];
  });

  // Small colored format dots on right top of card
  const dotColors = [
    [59, 130, 246],  // HWP blue
    [239, 68, 68],   // PDF red
    [249, 115, 22],  // PPT orange
    [16, 185, 129]   // XLS emerald
  ];
  for (let i = 0; i < dotColors.length; i++) {
    const [r, g, b] = dotColors[i];
    drawRoundedRect(rgba, 558 + i * 32, 344, 11, 11, 11, () => [r, g, b, 0.95]);
  }

  // Document text lines (clean crisp horizontal bars)
  const lines = [
    { cx: 488, cy: 454, hw: 170, hh: 13, color: [51, 65, 85, 0.85] },
    { cx: 456, cy: 504, hw: 138, hh: 11, color: [100, 116, 139, 0.55] },
    { cx: 488, cy: 550, hw: 170, hh: 11, color: [100, 116, 139, 0.45] },
    { cx: 440, cy: 596, hw: 122, hh: 11, color: [100, 116, 139, 0.45] },
    // Highlighted copy/selection band simulating easy drag-copy!
    { cx: 472, cy: 658, hw: 158, hh: 28, color: [59, 130, 246, 0.22] },
    { cx: 468, cy: 658, hw: 148, hh: 11, color: [37, 99, 235, 0.88] },
    { cx: 450, cy: 716, hw: 132, hh: 11, color: [100, 116, 139, 0.35] }
  ];
  for (const ln of lines) {
    drawRoundedRect(rgba, ln.cx, ln.cy, ln.hw, ln.hh, Math.min(ln.hh, 12), () => ln.color);
  }

  // Simple bold "C" glyph inside the top-left badge so the icon has crisp CHU identity
  const badgeCx = 368;
  const badgeCy = 344;
  drawRoundedRect(rgba, badgeCx, badgeCy, 16, 18, 12, () => [255, 255, 255, 0.96]);
  drawRoundedRect(rgba, badgeCx + 4, badgeCy, 9, 10, 6, () => [58, 110, 245, 1]);
  drawRoundedRect(rgba, badgeCx + 11, badgeCy, 8, 7, 2, () => [58, 110, 245, 1]);
  // "H"
  drawRoundedRect(rgba, 404, badgeCy, 4, 17, 2, () => [255, 255, 255, 0.96]);
  drawRoundedRect(rgba, 424, badgeCy, 4, 17, 2, () => [255, 255, 255, 0.96]);
  drawRoundedRect(rgba, 414, badgeCy, 12, 3.5, 1.5, () => [255, 255, 255, 0.96]);
  // "U"
  drawRoundedRect(rgba, 452, badgeCy + 1, 14, 16, 10, () => [255, 255, 255, 0.96]);
  drawRoundedRect(rgba, 452, badgeCy - 2, 7.5, 11, 5, () => [76, 105, 243, 1]);
  drawRoundedRect(rgba, 452, badgeCy - 10, 14, 7, 1, () => [76, 105, 243, 1]);

  // Subtle corner glass rim highlight on main icon
  const borderR = 184;
  const x0 = 96;
  const x1 = 928;
  for (let y = 96; y <= 928; y++) {
    for (let x = x0; x <= x1; x++) {
      const d = sdRoundedBox(x, y, 512, 512, 412, 412, borderR);
      if (d <= 0 && d > -5) {
        const rim = clamp01(1 - Math.abs(d + 2) / 2.5);
        const topBias = clamp01(1 - (y - 100) / 500);
        blend(rgba, (y * SIZE + x) * 4, 255, 255, 255, rim * (0.06 + topBias * 0.22));
      }
    }
  }

  writePng(OUT_PNG, SIZE, SIZE, rgba);

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#2a4ac4"/>
      <stop offset="100%" stop-color="#4f34b2"/>
    </linearGradient>
    <linearGradient id="badge" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#386ef6"/>
      <stop offset="100%" stop-color="#6366f1"/>
    </linearGradient>
  </defs>
  <rect x="100" y="100" width="824" height="824" rx="184" fill="url(#bg)"/>
  <rect x="316" y="202" width="464" height="580" rx="34" fill="#cddcff" opacity="0.36"/>
  <rect x="290" y="214" width="464" height="580" rx="34" fill="#e2ecff" opacity="0.56"/>
  <rect x="252" y="220" width="472" height="592" rx="36" fill="#ffffff"/>
  <rect x="314" y="304" width="196" height="80" rx="18" fill="url(#badge)"/>
  <text x="412" y="357" text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, sans-serif" font-weight="800" font-size="40" fill="#ffffff">CHU</text>
  <circle cx="558" cy="344" r="11" fill="#3b82f6"/>
  <circle cx="590" cy="344" r="11" fill="#ef4444"/>
  <circle cx="622" cy="344" r="11" fill="#f97316"/>
  <circle cx="654" cy="344" r="11" fill="#10b981"/>
  <rect x="318" y="441" width="340" height="26" rx="12" fill="#334155" opacity="0.85"/>
  <rect x="318" y="493" width="276" height="22" rx="11" fill="#64748b" opacity="0.55"/>
  <rect x="318" y="539" width="340" height="22" rx="11" fill="#64748b" opacity="0.45"/>
  <rect x="318" y="585" width="244" height="22" rx="11" fill="#64748b" opacity="0.45"/>
  <rect x="314" y="630" width="316" height="56" rx="12" fill="#3b82f6" opacity="0.22"/>
  <rect x="320" y="647" width="296" height="22" rx="11" fill="#2563eb" opacity="0.88"/>
  <rect x="318" y="705" width="264" height="22" rx="11" fill="#64748b" opacity="0.35"/>
</svg>
`;
  fs.writeFileSync(OUT_SVG, svg, 'utf8');

  const stat = fs.statSync(OUT_PNG);
  console.log(`Generated ${OUT_PNG} (${stat.size} bytes) and ${OUT_SVG}`);
}

generate();
