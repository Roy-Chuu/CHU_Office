// Decodes bytes as UTF-8 with strict validation, falling back to EUC-KR for legacy Korean files.
export function decodeTextSmart(uint8) {
  if (!uint8 || uint8.length === 0) {
    return { text: '', encoding: 'utf-8' };
  }

  // UTF-8 BOM
  if (uint8.length >= 3 && uint8[0] === 0xef && uint8[1] === 0xbb && uint8[2] === 0xbf) {
    return {
      text: new TextDecoder('utf-8').decode(uint8.subarray(3)),
      encoding: 'utf-8-bom'
    };
  }
  // UTF-16LE BOM
  if (uint8.length >= 2 && uint8[0] === 0xff && uint8[1] === 0xfe) {
    return {
      text: new TextDecoder('utf-16le').decode(uint8.subarray(2)),
      encoding: 'utf-16le'
    };
  }
  // UTF-16BE BOM
  if (uint8.length >= 2 && uint8[0] === 0xfe && uint8[1] === 0xff) {
    return {
      text: new TextDecoder('utf-16be').decode(uint8.subarray(2)),
      encoding: 'utf-16be'
    };
  }

  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(uint8);
    return { text, encoding: 'utf-8' };
  } catch (_err) {
    try {
      const text = new TextDecoder('euc-kr').decode(uint8);
      return { text, encoding: 'euc-kr' };
    } catch (_err2) {
      return { text: new TextDecoder('utf-8').decode(uint8), encoding: 'utf-8' };
    }
  }
}

export function sanitizeHtml(html) {
  const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
  doc.querySelectorAll('script, iframe, object, embed, link[rel="import"]').forEach((el) => el.remove());
  doc.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name);
      } else if ((name === 'href' || name === 'src') && /^\s*javascript:/i.test(attr.value)) {
        el.removeAttribute(attr.name);
      }
    }
  });
  return doc.body.innerHTML;
}
