'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const APP_BUNDLE_ID = 'com.chuoffice.app';
const LSREGISTER_PATH =
  '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';

const SUPPORTED_EXT_META = [
  {
    ext: 'hwp',
    label: 'HWP 한글 문서',
    category: '한글',
    recommended: true,
    utis: ['com.hancom.hwp', 'com.haansoft.hwp']
  },
  {
    ext: 'hwpx',
    label: 'HWPX 한글 문서',
    category: '한글',
    recommended: true,
    utis: ['com.hancom.hwpx', 'org.hwpx.document']
  },
  {
    ext: 'pdf',
    label: 'PDF 문서',
    category: 'PDF',
    recommended: false,
    utis: ['com.adobe.pdf']
  },
  {
    ext: 'pptx',
    label: 'PowerPoint 프레젠테이션',
    category: '발표',
    recommended: true,
    utis: ['org.openxmlformats.presentationml.presentation']
  },
  {
    ext: 'ppt',
    label: 'PowerPoint 97-2003',
    category: '발표',
    recommended: true,
    utis: ['com.microsoft.powerpoint.ppt']
  },
  {
    ext: 'docx',
    label: 'Word 문서',
    category: '워드',
    recommended: true,
    utis: ['org.openxmlformats.wordprocessingml.document']
  },
  {
    ext: 'doc',
    label: 'Word 97-2003 문서',
    category: '워드',
    recommended: true,
    utis: ['com.microsoft.word.doc']
  },
  {
    ext: 'xlsx',
    label: 'Excel 통합 문서',
    category: '엑셀',
    recommended: true,
    utis: ['org.openxmlformats.spreadsheetml.sheet']
  },
  {
    ext: 'xls',
    label: 'Excel 97-2003 통합 문서',
    category: '엑셀',
    recommended: true,
    utis: ['com.microsoft.excel.xls']
  },
  {
    ext: 'csv',
    label: 'CSV 표 데이터',
    category: '엑셀',
    recommended: false,
    utis: ['public.comma-separated-values-text']
  },
  {
    ext: 'md',
    label: 'Markdown 문서',
    category: '텍스트',
    recommended: false,
    utis: ['net.daringfireball.markdown', 'public.markdown']
  },
  {
    ext: 'txt',
    label: '일반 텍스트 문서',
    category: '텍스트',
    recommended: false,
    utis: ['public.plain-text']
  }
];

function execFileAsync(cmd, args, timeoutMs = 15000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        stdout: (stdout || '').trim(),
        stderr: (stderr || '').trim(),
        error: err ? err.message : ''
      });
    });
  });
}

function findRunningAppBundle() {
  let dir = path.dirname(process.execPath);
  for (let i = 0; i < 6; i++) {
    if (dir.endsWith('.app') && fs.existsSync(dir)) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function buildFriendlyHandlerName(bundleId) {
  if (!bundleId) return '미지정';
  if (bundleId === APP_BUNDLE_ID) return 'CHU_Office';
  const low = bundleId.toLowerCase();
  if (low.includes('preview')) return '미리보기';
  if (low.includes('textedit')) return '텍스트 편집기';
  if (low.includes('hancom') || low.includes('hwp') || low.includes('haansoft')) return '한컴오피스';
  if (low.includes('microsoft.word')) return 'Microsoft Word';
  if (low.includes('microsoft.excel')) return 'Microsoft Excel';
  if (low.includes('microsoft.powerpoint')) return 'Microsoft PowerPoint';
  if (low.includes('libreoffice')) return 'LibreOffice';
  if (low.includes('iwork.pages')) return 'Pages';
  if (low.includes('iwork.numbers')) return 'Numbers';
  if (low.includes('iwork.keynote')) return 'Keynote';
  if (low.includes('acrobat') || low.includes('adobe')) return 'Adobe Acrobat';
  const parts = bundleId.split('.');
  return parts[parts.length - 1] || bundleId;
}

async function getDefaultAppStatus() {
  if (process.platform !== 'darwin') {
    return {
      supported: false,
      platform: process.platform,
      bundleId: APP_BUNDLE_ID,
      items: SUPPORTED_EXT_META.map((m) => ({
        ...m,
        uti: m.utis[0] || '',
        currentHandler: '',
        currentHandlerName: 'macOS 전용',
        isDefault: false
      }))
    };
  }

  const payloadJson = JSON.stringify(SUPPORTED_EXT_META);
  const jxa = `
ObjC.import('CoreServices');
ObjC.import('Foundation');

function getHandlerForUti(uti) {
  if (!uti) return '';
  var res = $.LSCopyDefaultRoleHandlerForContentType($(uti), 0xFFFFFFFF);
  if (!res || res.isNil()) {
    res = $.LSCopyDefaultRoleHandlerForContentType($(uti), 0x00000002);
  }
  if (!res || res.isNil()) return '';
  try { return ObjC.unwrap(res) || ''; } catch (e) { return ''; }
}

var meta = ${payloadJson};
var out = meta.map(function (m) {
  var prefRef = $.UTTypeCreatePreferredIdentifierForTag($('public.filename-extension'), $(m.ext), $());
  var uti = '';
  if (prefRef && !prefRef.isNil()) {
    try { uti = ObjC.unwrap(prefRef) || ''; } catch (e) {}
  }
  var candidates = [];
  if (uti) candidates.push(uti);
  m.utis.forEach(function (u) { if (candidates.indexOf(u) === -1) candidates.push(u); });

  var handler = '';
  var chosenUti = uti || m.utis[0] || '';
  for (var i = 0; i < candidates.length; i++) {
    var h = getHandlerForUti(candidates[i]);
    if (h) {
      handler = h;
      chosenUti = candidates[i];
      if (h === '${APP_BUNDLE_ID}') break;
    }
  }
  return {
    ext: m.ext,
    uti: chosenUti,
    currentHandler: handler,
    isDefault: handler === '${APP_BUNDLE_ID}'
  };
});
JSON.stringify(out);
`;

  const res = await execFileAsync('osascript', ['-l', 'JavaScript', '-e', jxa]);
  const map = new Map();
  if (res.ok && res.stdout) {
    try {
      const parsed = JSON.parse(res.stdout);
      for (const row of parsed) map.set(row.ext, row);
    } catch (_err) {
      // ignore parse failure
    }
  }

  return {
    supported: true,
    platform: process.platform,
    bundleId: APP_BUNDLE_ID,
    error: res.ok ? '' : (res.stderr || res.error),
    items: SUPPORTED_EXT_META.map((m) => {
      const found = map.get(m.ext) || {};
      const handler = found.currentHandler || '';
      return {
        ...m,
        uti: found.uti || m.utis[0] || '',
        currentHandler: handler,
        currentHandlerName: buildFriendlyHandlerName(handler),
        isDefault: Boolean(found.isDefault)
      };
    })
  };
}

async function setDefaultApps(requestedExts) {
  if (process.platform !== 'darwin') {
    return {
      ok: false,
      message: '기본 프로그램 자동 등록은 macOS에서만 실행됩니다.',
      succeeded: [],
      failed: [],
      status: await getDefaultAppStatus()
    };
  }

  const validSet = new Set(SUPPORTED_EXT_META.map((m) => m.ext));
  const exts = Array.isArray(requestedExts)
    ? Array.from(new Set(requestedExts.map((e) => String(e || '').toLowerCase().replace(/^\./, '')).filter((e) => validSet.has(e))))
    : [];

  if (exts.length === 0) {
    return {
      ok: false,
      message: '설정할 확장자를 하나 이상 선택해 주세요.',
      succeeded: [],
      failed: [],
      status: await getDefaultAppStatus()
    };
  }

  // Ensure macOS LaunchServices knows about the running .app bundle & its UTIs
  const bundlePath = findRunningAppBundle();
  if (bundlePath && fs.existsSync(LSREGISTER_PATH)) {
    await execFileAsync(LSREGISTER_PATH, ['-f', bundlePath], 15000);
  }

  const targetMeta = SUPPORTED_EXT_META.filter((m) => exts.includes(m.ext));
  const payloadJson = JSON.stringify(targetMeta);

  const jxa = `
ObjC.import('CoreServices');
ObjC.import('Foundation');

var targets = ${payloadJson};
var bundleId = '${APP_BUNDLE_ID}';
var results = [];

for (var i = 0; i < targets.length; i++) {
  var m = targets[i];
  var utis = [];
  function addUti(u) {
    if (u && utis.indexOf(u) === -1) utis.push(u);
  }

  try {
    var pref = $.UTTypeCreatePreferredIdentifierForTag($('public.filename-extension'), $(m.ext), $());
    if (pref && !pref.isNil()) addUti(ObjC.unwrap(pref));
  } catch (e) {}

  try {
    var allRef = $.UTTypeCreateAllIdentifiersForTag($('public.filename-extension'), $(m.ext), $());
    if (allRef && !allRef.isNil()) {
      var arr = ObjC.unwrap(allRef) || [];
      for (var k = 0; k < arr.length; k++) {
        try { addUti(ObjC.unwrap(arr[k])); } catch (e2) { addUti(String(arr[k])); }
      }
    }
  } catch (e) {}

  m.utis.forEach(addUti);

  var okCount = 0;
  var lastStatus = -1;
  for (var j = 0; j < utis.length; j++) {
    var st = $.LSSetDefaultRoleHandlerForContentType($(utis[j]), 0xFFFFFFFF, $(bundleId));
    if (st === 0) {
      okCount++;
    } else {
      var stView = $.LSSetDefaultRoleHandlerForContentType($(utis[j]), 0x00000002, $(bundleId));
      if (stView === 0) okCount++;
      lastStatus = st;
    }
  }
  results.push({ ext: m.ext, ok: okCount > 0, utis: utis, lastStatus: lastStatus });
}
JSON.stringify(results);
`;

  const res = await execFileAsync('osascript', ['-l', 'JavaScript', '-e', jxa], 20000);
  const succeeded = [];
  const failed = [];

  if (res.ok && res.stdout) {
    try {
      const parsed = JSON.parse(res.stdout);
      for (const r of parsed) {
        if (r.ok) succeeded.push(r.ext);
        else failed.push({ ext: r.ext, code: r.lastStatus });
      }
    } catch (_err) {
      // fall through
    }
  }

  const status = await getDefaultAppStatus();
  const ok = succeeded.length > 0;
  let message = '';
  if (ok && failed.length === 0) {
    message = `${succeeded.length}개 확장자(.${succeeded.join(', .')})의 기본 앱으로 CHU_Office를 설정했습니다.`;
  } else if (ok) {
    message = `${succeeded.length}개 설정 완료, ${failed.length}개 실패 (.${failed.map((f) => f.ext).join(', .')}).`;
  } else {
    message = res.stderr || res.error || '기본 프로그램 설정에 실패했습니다. (CHU_Office.app이 응용 프로그램 폴더에 있는지 확인해 주세요.)';
  }

  return { ok, message, succeeded, failed, status };
}

module.exports = {
  APP_BUNDLE_ID,
  SUPPORTED_EXT_META,
  getDefaultAppStatus,
  setDefaultApps
};
