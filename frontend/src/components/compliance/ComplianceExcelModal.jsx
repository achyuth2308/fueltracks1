import React, { useState } from 'react';
import * as XLSX from 'xlsx';
import { exportWorkbook } from '../../utils/complianceExcel';

export default function ComplianceExcelModal({
  open,
  onClose,
  title = 'Bulk Import from Excel / CSV',
  sampleRows = [],
  sampleFilename = 'sample-template.xlsx',
  onImportRows,
}) {
  const [rows, setRows] = useState([]);
  const [fileName, setFileName] = useState('');
  const [importing, setImporting] = useState(false);
  const [resultMsg, setResultMsg] = useState('');
  const [errMsg, setErrMsg] = useState('');

  if (!open) return null;

  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrMsg('');
    setResultMsg('');
    setFileName(file.name);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const firstSheet = wb.SheetNames[0];
      const parsed = XLSX.utils.sheet_to_json(wb.Sheets[firstSheet], { defval: '' });
      setRows(parsed);
      if (parsed.length === 0) {
        setErrMsg('No data rows found in the uploaded file.');
      }
    } catch (err) {
      setErrMsg('Failed to read file. Please upload a valid .xlsx or .csv file.');
      setRows([]);
    }
  };

  const handleImport = async () => {
    if (!rows.length || importing) return;
    setImporting(true);
    setErrMsg('');
    setResultMsg('');
    try {
      const res = await onImportRows(rows);
      setResultMsg(
        res?.message || `Imported ${res?.successCount ?? rows.length} of ${rows.length} rows.`
      );
      if ((res?.failedCount || 0) === 0) {
        setRows([]);
        setFileName('');
      }
    } catch (err) {
      setErrMsg(err?.message || 'Bulk import failed.');
    } finally {
      setImporting(false);
    }
  };

  const headers = rows[0] ? Object.keys(rows[0]).slice(0, 6) : [];

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-xl max-w-2xl w-full p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h3 className="text-base font-bold text-slate-900">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 text-lg font-bold px-2"
          >
            ×
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3">
          <div className="text-xs text-slate-600">
            Download the sample template, fill in your rows, and upload `.xlsx` or `.csv`.
          </div>
          <button
            type="button"
            onClick={() => exportWorkbook([{ name: 'Template', rows: sampleRows }], sampleFilename)}
            className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-medium text-slate-800 hover:bg-slate-100"
          >
            Download Sample Template
          </button>
        </div>

        <label className="block border-2 border-dashed border-slate-300 rounded-xl p-4 text-center cursor-pointer hover:border-blue-400">
          <input type="file" accept=".xlsx,.xls,.csv" onChange={handleFile} className="hidden" />
          <div className="text-xs font-medium text-slate-700">
            {fileName ? `Selected: ${fileName} (${rows.length} rows)` : 'Click to choose .xlsx or .csv file'}
          </div>
        </label>

        {errMsg && <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5">{errMsg}</div>}
        {resultMsg && <div className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg p-2.5">{resultMsg}</div>}

        {rows.length > 0 && (
          <div className="border border-slate-200 rounded-xl overflow-x-auto max-h-48">
            <table className="w-full text-[11px]">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  {headers.map((h) => (
                    <th key={h} className="p-2 text-left">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 5).map((r, i) => (
                  <tr key={i} className="border-t border-slate-100">
                    {headers.map((h) => (
                      <td key={h} className="p-2 truncate max-w-[140px]">{String(r[h] ?? '')}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Close
          </button>
          <button
            type="button"
            disabled={rows.length === 0 || importing}
            onClick={handleImport}
            className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50"
          >
            {importing ? 'Importing...' : `Import ${rows.length} Rows`}
          </button>
        </div>
      </div>
    </div>
  );
}
