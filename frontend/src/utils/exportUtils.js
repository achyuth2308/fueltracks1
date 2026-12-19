import { formatLocalTime } from './dateUtils';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

let cachedLogoDataUrl = null;
const loadCompanyLogoDataUrl = async () => {
  if (cachedLogoDataUrl) return cachedLogoDataUrl;
  try {
    const res = await fetch('/logo.png');
    if (!res.ok) return null;
    const blob = await res.blob();
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
    cachedLogoDataUrl = dataUrl;
    return dataUrl;
  } catch {
    return null;
  }
};

/**
 * Export data to Excel
 * @param {Array} data - Array of objects
 * @param {string} fileName - Base filename
 */
export const exportToExcel = (data, fileName, title = null, summaryRows = null) => {
  if (!data || data.length === 0) return;

  const keys = Object.keys(data[0] || {});
  const readableTitle = title || String(fileName || 'Report')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase());

  const aoa = [
    [`FUEL TRACKS - ${readableTitle}`],
    [`Generated on: ${formatLocalTime(new Date())}`],
  ];

  if (Array.isArray(summaryRows) && summaryRows.length > 0) {
    aoa.push([]);
    for (let i = 0; i < summaryRows.length; i += 2) {
      const left = summaryRows[i];
      const right = summaryRows[i + 1];
      aoa.push([
        `${left.label ?? left[0] ?? ''}:`,
        String(left.value ?? left[1] ?? '-'),
        right ? `${right.label ?? right[0] ?? ''}:` : '',
        right ? String(right.value ?? right[1] ?? '-') : '',
      ]);
    }
  }

  aoa.push([]);
  const headerRowIdx = aoa.length;
  aoa.push(keys);
  data.forEach(row => {
    aoa.push(keys.map(k => (row[k] !== undefined && row[k] !== null ? row[k] : '-')));
  });

  const worksheet = XLSX.utils.aoa_to_sheet(aoa);

  // Convert Map / Link URLs into clickable "Open Map" hyperlinks
  keys.forEach((key, colIdx) => {
    if (!/map|link/i.test(key)) return;
    for (let r = 0; r < data.length; r++) {
      const raw = String(data[r][key] || '');
      if (/^https?:\/\//i.test(raw)) {
        const cellRef = XLSX.utils.encode_cell({ r: headerRowIdx + 1 + r, c: colIdx });
        if (worksheet[cellRef]) {
          worksheet[cellRef].v = 'Open Map';
          worksheet[cellRef].l = { Target: raw, Tooltip: raw };
        }
      }
    }
  });

  // Auto-fit column widths
  const colWidths = keys.map(key => {
    const isMapCol = /map|link/i.test(key);
    const maxValLen = isMapCol
      ? 12
      : data.reduce((max, r) => Math.max(max, String(r[key] || '').length), key.length);
    return { wch: Math.min(Math.max(maxValLen + 2, 12), 50) };
  });
  worksheet['!cols'] = colWidths;

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Report');
  XLSX.writeFile(workbook, `${fileName}_${new Date().toISOString().split('T')[0]}.xlsx`);
};

/**
 * Export data to CSV
 * @param {Array} data - Array of objects
 * @param {string} fileName - Base filename
 */
export const exportToCSV = (data, fileName) => {
  if (!data || data.length === 0) return;
  const worksheet = XLSX.utils.json_to_sheet(data);
  const csv = XLSX.utils.sheet_to_csv(worksheet);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `${fileName}_${new Date().toISOString().split('T')[0]}.csv`;
  link.click();
};

/**
 * Export data to PDF
 * @param {Array} columns - Array of column header strings
 * @param {Array} data - Array of objects
 * @param {string} title - Document title
 * @param {string} fileName - Base filename
 */
export const exportToPDF = async (columns, data, title, fileName, summaryRows = null) => {
  // Normalize legacy caller argument orders:
  // 1) exportToPDF(rowsArrayOfObjects, title, fileName)
  // 2) exportToPDF(titleString, headersArray, rowsArrayOfArrays)
  if (typeof columns === 'string' && Array.isArray(data) && Array.isArray(title)) {
    const legacyTitle = columns;
    const legacyHeaders = data;
    const legacyRows = title;
    const legacyFileName = typeof fileName === 'string' ? fileName : legacyTitle;
    columns = legacyHeaders;
    data = legacyRows.map((r) =>
      Array.isArray(r)
        ? Object.fromEntries(legacyHeaders.map((h, idx) => [h, r[idx]]))
        : r
    );
    title = legacyTitle;
    fileName = legacyFileName;
  } else if (Array.isArray(columns) && columns.length > 0 && typeof columns[0] === 'object' && !Array.isArray(columns[0])) {
    const legacyRows = columns;
    const legacyTitle = typeof data === 'string' ? data : 'Report';
    const legacyFileName = typeof title === 'string' ? title : legacyTitle;
    summaryRows = fileName && Array.isArray(fileName) ? fileName : summaryRows;
    columns = Object.keys(legacyRows[0] || {});
    data = legacyRows;
    title = legacyTitle;
    fileName = legacyFileName;
  }

  if (!data || data.length === 0) return;
  const isWide = columns.length > 14;
  const doc = new jsPDF({ orientation: 'landscape', format: isWide ? 'a3' : 'a4' });
  const logoDataUrl = await loadCompanyLogoDataUrl();

  let headerTextX = 14;
  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, 'PNG', 14, 8, 34, 12);
      headerTextX = 52;
    } catch {
      headerTextX = 14;
    }
  }

  doc.setFontSize(14);
  doc.setTextColor(15, 23, 42); // Slate 900
  doc.text(title, headerTextX, 14);
  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139); // Slate 500
  doc.text(`Generated on: ${formatLocalTime(new Date())}`, headerTextX, 20);
  doc.setDrawColor(226, 232, 240); // Slate 200
  doc.line(14, 23, isWide ? 406 : 283, 23);

  let startY = 27;
  if (Array.isArray(summaryRows) && summaryRows.length > 0) {
    const metaBody = [];
    for (let i = 0; i < summaryRows.length; i += 2) {
      const left = summaryRows[i];
      const right = summaryRows[i + 1];
      metaBody.push([
        `${left.label ?? left[0] ?? ''} :`,
        String(left.value ?? left[1] ?? '-'),
        right ? `${right.label ?? right[0] ?? ''} :` : '',
        right ? String(right.value ?? right[1] ?? '-') : '',
      ]);
    }
    autoTable(doc, {
      body: metaBody,
      startY,
      theme: 'grid',
      styles: { fontSize: 11, cellPadding: 4, textColor: [15, 23, 42], lineColor: [209, 250, 229], lineWidth: 0.4 },
      columnStyles: {
        0: { fillColor: [236, 253, 245], textColor: [6, 78, 59], fontStyle: 'bold', cellWidth: isWide ? 60 : 44 },
        1: { fillColor: [247, 253, 249], cellWidth: isWide ? 136 : 90 },
        2: { fillColor: [236, 253, 245], textColor: [6, 78, 59], fontStyle: 'bold', cellWidth: isWide ? 60 : 44 },
        3: { fillColor: [247, 253, 249], cellWidth: isWide ? 136 : 91 },
      },
      margin: { left: 14, right: 14 },
    });
    startY = (doc.lastAutoTable?.finalY || startY) + 4;
  }

  // Map data to match columns layout
  const tableData = data.map(row => {
    return columns.map(col => {
      // Find the key in the row that loosely matches the column name
      const key = Object.keys(row).find(k => k.toLowerCase().replace(/_/g, ' ') === col.toLowerCase());
      return row[key] !== undefined && row[key] !== null ? String(row[key]) : '-';
    });
  });

  autoTable(doc, {
    head: [columns],
    body: tableData,
    startY,
    styles: {
      fontSize: isWide ? 7.5 : 9,
      cellPadding: isWide ? 2 : 3.2,
      textColor: [30, 41, 59],
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: isWide ? 7.5 : 9,
    },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    margin: { left: isWide ? 8 : 14, right: isWide ? 8 : 14 },
    // Map columns: show a short blue "Open Map" label that is a real clickable link in the PDF
    didParseCell: (hook) => {
      if (hook.section !== 'body') return;
      const colName = String(columns[hook.column.index] || '');
      const raw = String(hook.cell.raw || '');
      if (/map|link/i.test(colName) && /^https?:\/\//i.test(raw)) {
        hook.cell.text = ['Open Map'];
        hook.cell.styles.textColor = [37, 99, 235];
        hook.cell.styles.fontStyle = 'bold';
      }
    },
    didDrawCell: (hook) => {
      if (hook.section !== 'body') return;
      const colName = String(columns[hook.column.index] || '');
      const raw = String(hook.cell.raw || '');
      if (/map|link/i.test(colName) && /^https?:\/\//i.test(raw)) {
        doc.link(hook.cell.x, hook.cell.y, hook.cell.width, hook.cell.height, { url: raw });
      }
    }
  });

  doc.save(`${(fileName || title).replace(/\s+/g, '_')}_${new Date().toISOString().split('T')[0]}.pdf`);
};
