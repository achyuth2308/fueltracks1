import * as XLSX from 'xlsx';

export function exportWorkbook(sheets = [], filename = 'fueltracks-export.xlsx') {
  const wb = XLSX.utils.book_new();
  for (const sheet of sheets) {
    const rows = Array.isArray(sheet.rows) && sheet.rows.length > 0 ? sheet.rows : [{ Info: 'No data' }];
    const ws = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, String(sheet.name || 'Sheet1').slice(0, 31));
  }
  XLSX.writeFile(wb, filename);
}

export function buildWhatsAppUrl(phone, message) {
  const raw = String(phone || '').replace(/\D/g, '');
  let target = '';
  if (raw.length === 10) target = `91${raw}`;
  else if (raw.length >= 11) target = raw;
  return `https://wa.me/${target}?text=${encodeURIComponent(message || '')}`;
}
