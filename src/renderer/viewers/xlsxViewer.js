import * as XLSX from 'xlsx';
import { decodeTextSmart } from './encoding.js';

const MAX_RENDER_ROWS = 1000;
const MAX_RENDER_COLS = 100;

function colIndexToName(idx) {
  let name = '';
  let n = idx + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    name = String.fromCharCode(65 + rem) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

export async function renderSpreadsheet({ bytes, ext, container, onStatus, onToast }) {
  onStatus?.('표 데이터 분석 중...');
  const u8 = new Uint8Array(bytes);
  let workbook;
  let detectedEncoding = '';

  if (ext === 'csv') {
    const decoded = decodeTextSmart(u8);
    detectedEncoding = decoded.encoding;
    workbook = XLSX.read(decoded.text, { type: 'string' });
  } else {
    workbook = XLSX.read(u8, { type: 'array' });
  }

  const sheetNames = workbook.SheetNames || [];
  let activeSheetName = sheetNames[0] || '';
  let currentScale = 1;

  const wrapper = document.createElement('div');
  wrapper.className = 'sheet-viewer';

  const tabBar = document.createElement('div');
  tabBar.className = 'sheet-tabs-bar';

  const scrollArea = document.createElement('div');
  scrollArea.className = 'sheet-table-scroll';

  const truncNote = document.createElement('div');
  truncNote.className = 'sheet-trunc-note';
  truncNote.hidden = true;

  wrapper.append(tabBar, scrollArea, truncNote);
  container.replaceChildren(wrapper);

  let currentTable = null;

  function getSheetRows(name) {
    const sheet = workbook.Sheets[name];
    if (!sheet) return [];
    return XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false });
  }

  function getSheetTsv(name) {
    const rows = getSheetRows(name);
    return rows.map((row) => row.map((cell) => String(cell ?? '').replace(/\r?\n/g, ' ')).join('\t')).join('\n');
  }

  function renderActiveSheet() {
    scrollArea.replaceChildren();
    truncNote.hidden = true;

    if (!activeSheetName) {
      scrollArea.textContent = '시트가 없습니다.';
      onStatus?.('빈 문서');
      return;
    }

    const rows = getSheetRows(activeSheetName);
    const totalRows = rows.length;
    const totalCols = rows.reduce((max, r) => Math.max(max, r.length), 0);
    const shownRows = Math.min(totalRows, MAX_RENDER_ROWS);
    const shownCols = Math.min(Math.max(totalCols, 1), MAX_RENDER_COLS);

    const table = document.createElement('table');
    table.className = 'sheet-table';
    table.style.transform = `scale(${currentScale})`;
    table.style.transformOrigin = 'top left';

    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    const corner = document.createElement('th');
    corner.textContent = '';
    headRow.appendChild(corner);
    for (let c = 0; c < shownCols; c++) {
      const th = document.createElement('th');
      th.textContent = colIndexToName(c);
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    const frag = document.createDocumentFragment();
    for (let r = 0; r < shownRows; r++) {
      const tr = document.createElement('tr');
      const rIdx = document.createElement('th');
      rIdx.className = 'row-idx';
      rIdx.textContent = String(r + 1);
      tr.appendChild(rIdx);

      const row = rows[r] || [];
      for (let c = 0; c < shownCols; c++) {
        const td = document.createElement('td');
        td.textContent = row[c] !== undefined && row[c] !== null ? String(row[c]) : '';
        tr.appendChild(td);
      }
      frag.appendChild(tr);
    }
    tbody.appendChild(frag);
    table.appendChild(tbody);

    currentTable = table;
    scrollArea.appendChild(table);

    if (totalRows > MAX_RENDER_ROWS || totalCols > MAX_RENDER_COLS) {
      truncNote.hidden = false;
      truncNote.textContent = `성능 유지를 위해 처음 ${shownRows}행 × ${shownCols}열만 표시됩니다. (전체: ${totalRows}행 × ${totalCols}열 — '전체 텍스트 복사'는 전체 시트 데이터를 복사합니다.)`;
    }

    const encLabel = detectedEncoding ? ` · ${detectedEncoding.toUpperCase()}` : '';
    onStatus?.(`${sheetNames.length}개 시트 · ${totalRows}행 × ${totalCols}열${encLabel}`);
  }

  for (const name of sheetNames) {
    const btn = document.createElement('button');
    btn.className = `sheet-tab-btn${name === activeSheetName ? ' active' : ''}`;
    btn.textContent = name;
    btn.addEventListener('click', () => {
      activeSheetName = name;
      tabBar.querySelectorAll('.sheet-tab-btn').forEach((b) => {
        b.classList.toggle('active', b.textContent === name);
      });
      renderActiveSheet();
    });
    tabBar.appendChild(btn);
  }

  renderActiveSheet();

  return {
    extraActions: [
      {
        label: '현재 시트 복사 (TSV)',
        onClick: async (api) => {
          const tsv = getSheetTsv(activeSheetName);
          await api.writeClipboardText(tsv);
          onToast?.(`'${activeSheetName}' 시트를 TSV 형식으로 복사했습니다.`);
        }
      }
    ],
    getAllText() {
      return getSheetTsv(activeSheetName);
    },
    setZoom(scale) {
      currentScale = scale;
      if (currentTable) {
        currentTable.style.transform = `scale(${scale})`;
      }
    }
  };
}
