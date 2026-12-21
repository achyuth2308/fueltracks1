import React, { useState, useEffect, useCallback, useMemo } from 'react';
import axiosInstance from '../../api/axios';
import {
  LayoutDashboard,
  Users,
  FileText,
  Receipt,
  Settings,
  Plus,
  Pencil,
  Trash2,
  Search,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  IndianRupee,
  Clock,
  TrendingUp,
  Lightbulb,
  Printer,
  X,
} from 'lucide-react';
import { generateFreightInvoicePdf } from '../../utils/transportDocsPdf';
import { exportWorkbook, buildWhatsAppUrl } from '../../utils/complianceExcel';
import ComplianceExcelModal from '../../components/compliance/ComplianceExcelModal';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
  PieChart,
  Pie,
  Cell,
} from 'recharts';

const PIE_COLORS = ['#6366F1', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6'];

const formatINR = (val) => {
  const num = Number(val || 0);
  return `₹${Math.round(num).toLocaleString('en-IN')}`;
};

const formatDateInput = (val) => {
  if (!val) return new Date().toISOString().slice(0, 10);
  return String(val).slice(0, 10);
};

const formatDateDisplay = (val) => {
  if (!val) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val).slice(0, 10);
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

const PartyLedgerPage = ({ embedded = false }) => {
  const [activeTab, setActiveTab] = useState('dashboard');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');

  const [dashboard, setDashboard] = useState(null);
  const [parties, setParties] = useState([]);
  const [bills, setBills] = useState([]);
  const [receipts, setReceipts] = useState([]);
  const [settings, setSettings] = useState({
    company_name: 'Your Company',
    recent_window_days: 30,
    default_gst_pct: 5,
    custom_field_1_label: 'Custom Field 1',
    custom_field_2_label: 'Custom Field 2',
    receipt_modes: ['Bank transfer', 'UPI', 'Cheque', 'Cash'],
    cities: ['Ahmedabad', 'Bhopal', 'Dewas', 'Indore', 'Mumbai', 'Pithampur', 'Pune', 'Surat'],
  });

  // Filters
  const [partySearch, setPartySearch] = useState('');
  const [importPartiesOpen, setImportPartiesOpen] = useState(false);
  const [billSearch, setBillSearch] = useState('');
  const [billStatusFilter, setBillStatusFilter] = useState('');
  const [receiptModeFilter, setReceiptModeFilter] = useState('');

  // Modals
  const [partyModal, setPartyModal] = useState({ open: false, item: null });
  const [billModal, setBillModal] = useState({ open: false, item: null });
  const [receiptModal, setReceiptModal] = useState({ open: false, item: null });

  // Settings form strings
  const [modesText, setModesText] = useState('');
  const [citiesText, setCitiesText] = useState('');

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3200);
  };

  const fetchAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [dashRes, partiesRes, billsRes, receiptsRes, settingsRes] = await Promise.all([
        axiosInstance.get('/api/party-ledger/dashboard'),
        axiosInstance.get('/api/party-ledger/parties'),
        axiosInstance.get('/api/party-ledger/bills'),
        axiosInstance.get('/api/party-ledger/receipts'),
        axiosInstance.get('/api/party-ledger/settings'),
      ]);
      setDashboard(dashRes.data?.data || null);
      setParties(partiesRes.data?.data || []);
      setBills(billsRes.data?.data || []);
      setReceipts(receiptsRes.data?.data || []);
      const cfg = settingsRes.data?.data;
      if (cfg) {
        setSettings(cfg);
        setModesText((cfg.receipt_modes || []).join('\n'));
        setCitiesText((cfg.cities || []).join('\n'));
      }
    } catch (err) {
      setError(err.response?.data?.error || err.response?.data?.message || 'Failed to load Party Ledger data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const filteredParties = useMemo(() => {
    const q = partySearch.trim().toLowerCase();
    if (!q) return parties;
    return parties.filter(
      (p) =>
        p.party_code?.toLowerCase().includes(q) ||
        p.name?.toLowerCase().includes(q) ||
        (p.city || '').toLowerCase().includes(q)
    );
  }, [parties, partySearch]);

  const filteredBills = useMemo(() => {
    const q = billSearch.trim().toLowerCase();
    return bills.filter((b) => {
      if (billStatusFilter === 'unpaid' && Number(b.balance) <= 0) return false;
      if (billStatusFilter === 'overdue' && b.status !== 'Due date passed') return false;
      if (billStatusFilter === 'paid' && Number(b.balance) > 0) return false;
      if (!q) return true;
      return (
        b.bill_no?.toLowerCase().includes(q) ||
        b.party_name?.toLowerCase().includes(q) ||
        b.party_code?.toLowerCase().includes(q) ||
        (b.trips_lr || '').toLowerCase().includes(q)
      );
    });
  }, [bills, billSearch, billStatusFilter]);

  const filteredReceipts = useMemo(() => {
    if (!receiptModeFilter) return receipts;
    return receipts.filter((r) => r.mode === receiptModeFilter);
  }, [receipts, receiptModeFilter]);

  // ── CRUD Handlers ──────────────────────────────────────────────
  const handleSaveParty = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    const form = new FormData(e.target);
    const payload = {
      party_code: form.get('party_code'),
      name: form.get('name'),
      city: form.get('city'),
      phone: form.get('phone'),
      credit_days: Number(form.get('credit_days') || 30),
      opening_balance: Number(form.get('opening_balance') || 0),
      custom_field_1: form.get('custom_field_1'),
      custom_field_2: form.get('custom_field_2'),
    };
    try {
      if (partyModal.item?.id) {
        await axiosInstance.put(`/api/party-ledger/parties/${partyModal.item.id}`, payload);
        showToast('Party updated');
      } else {
        await axiosInstance.post('/api/party-ledger/parties', payload);
        showToast('Party created');
      }
      setPartyModal({ open: false, item: null });
      await fetchAll();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save party');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteParty = async (party) => {
    if (!window.confirm(`Delete party ${party.party_code} (${party.name}) and all its bills/receipts?`)) return;
    try {
      await axiosInstance.delete(`/api/party-ledger/parties/${party.id}`);
      showToast('Party deleted');
      await fetchAll();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to delete party');
    }
  };

  const handleSaveBill = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    const form = new FormData(e.target);
    const payload = {
      party_id: form.get('party_id'),
      bill_no: form.get('bill_no'),
      bill_date: form.get('bill_date'),
      trips_lr: form.get('trips_lr'),
      freight_amount: Number(form.get('freight_amount') || 0),
      other_amount: Number(form.get('other_amount') || 0),
      gst_pct: Number(form.get('gst_pct') ?? settings.default_gst_pct ?? 5),
      notes: form.get('notes'),
    };
    try {
      if (billModal.item?.id) {
        await axiosInstance.put(`/api/party-ledger/bills/${billModal.item.id}`, payload);
        showToast('Bill updated');
      } else {
        await axiosInstance.post('/api/party-ledger/bills', payload);
        showToast('Bill created');
      }
      setBillModal({ open: false, item: null });
      await fetchAll();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save bill');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteBill = async (bill) => {
    if (!window.confirm(`Delete bill ${bill.bill_no}?`)) return;
    try {
      await axiosInstance.delete(`/api/party-ledger/bills/${bill.id}`);
      showToast('Bill deleted');
      await fetchAll();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to delete bill');
    }
  };

  const handleSaveReceipt = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    const form = new FormData(e.target);
    const payload = {
      bill_id: form.get('bill_id'),
      receipt_date: form.get('receipt_date'),
      received_amount: Number(form.get('received_amount') || 0),
      tds_cut: Number(form.get('tds_cut') || 0),
      mode: form.get('mode'),
      reference: form.get('reference'),
      notes: form.get('notes'),
    };
    try {
      if (receiptModal.item?.id) {
        await axiosInstance.put(`/api/party-ledger/receipts/${receiptModal.item.id}`, payload);
        showToast('Receipt updated');
      } else {
        await axiosInstance.post('/api/party-ledger/receipts', payload);
        showToast('Receipt recorded');
      }
      setReceiptModal({ open: false, item: null });
      await fetchAll();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save receipt');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteReceipt = async (rcpt) => {
    if (!window.confirm(`Delete receipt ${rcpt.reference || rcpt.bill_no}?`)) return;
    try {
      await axiosInstance.delete(`/api/party-ledger/receipts/${rcpt.id}`);
      showToast('Receipt deleted');
      await fetchAll();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to delete receipt');
    }
  };

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload = {
        ...settings,
        receipt_modes: modesText.split('\n').map((s) => s.trim()).filter(Boolean),
        cities: citiesText.split('\n').map((s) => s.trim()).filter(Boolean),
      };
      await axiosInstance.put('/api/party-ledger/settings', payload);
      showToast('Settings & lists saved');
      await fetchAll();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  const kpis = dashboard?.kpis || {};

  const tabs = [
    { id: 'dashboard', label: 'Ledger Dashboard', icon: LayoutDashboard },
    { id: 'parties', label: `Parties (${parties.length})`, icon: Users },
    { id: 'bills', label: `Bills (${bills.length})`, icon: FileText },
    { id: 'receipts', label: `Receipts (${receipts.length})`, icon: Receipt },
    { id: 'settings', label: 'Lists & Settings', icon: Settings },
  ];

  return (
    <div className={embedded ? 'space-y-5' : 'p-4 md:p-6 space-y-5 bg-slate-50 min-h-screen'}>
      {/* Header */}
      {!embedded && (
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <div>
            <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
              <IndianRupee className="w-5 h-5 text-emerald-600" />
              Party Ledger & Payments
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              {settings.company_name} • Freight Billing, GST, TDS & Accounts Receivable Ageing
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setPartyModal({ open: true, item: null })}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-800 text-white hover:bg-slate-700"
            >
              <Plus className="w-3.5 h-3.5" /> Add Party
            </button>
            <button
              onClick={() => setBillModal({ open: true, item: null })}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-500"
            >
              <Plus className="w-3.5 h-3.5" /> New Bill
            </button>
            <button
              onClick={() => setReceiptModal({ open: true, item: null })}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-500"
            >
              <Plus className="w-3.5 h-3.5" /> Record Receipt
            </button>
            <button
              onClick={fetchAll}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
            </button>
          </div>
        </div>
      )}
      {embedded && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            onClick={() => setPartyModal({ open: true, item: null })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-800 text-white hover:bg-slate-700"
          >
            <Plus className="w-3.5 h-3.5" /> Add Party
          </button>
          <button
            onClick={() => setBillModal({ open: true, item: null })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-500"
          >
            <Plus className="w-3.5 h-3.5" /> New Bill
          </button>
          <button
            onClick={() => setReceiptModal({ open: true, item: null })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-500"
          >
            <Plus className="w-3.5 h-3.5" /> Record Receipt
          </button>
          <button
            onClick={fetchAll}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      )}

      {/* Feedback banners */}
      {error && (
        <div className="flex items-center gap-2 p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
          <button onClick={() => setError('')} className="ml-auto text-red-500 hover:text-red-700">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {toast && (
        <div className="flex items-center gap-2 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 bg-white p-1.5 rounded-xl border border-slate-200 shadow-sm">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setActiveTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition ${
                active ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Icon className="w-4 h-4" />
              {t.label}
            </button>
          );
        })}
      </div>

      {loading && !dashboard ? (
        <div className="bg-white rounded-xl p-12 text-center text-slate-500 border border-slate-200">
          Loading Party Ledger...
        </div>
      ) : (
        <>
          {/* ── TAB 1: DASHBOARD ────────────────────────────────── */}
          {activeTab === 'dashboard' && (
            <div className="space-y-5">
              {/* 6 KPI Cards */}
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
                {[
                  { label: 'Billed (All Time)', value: formatINR(kpis.billed), sub: `${kpis.total_bills_count || 0} bills`, color: 'text-slate-900' },
                  { label: 'Received + TDS', value: formatINR(kpis.received), sub: `${kpis.total_receipts_count || 0} receipts`, color: 'text-emerald-700' },
                  { label: 'Outstanding', value: formatINR(kpis.outstanding), sub: `${kpis.party_count || 0} parties`, color: 'text-indigo-700' },
                  { label: 'Due in 7 Days', value: formatINR(kpis.due_in_7_days), sub: 'Upcoming', color: 'text-amber-600' },
                  { label: 'Over 30 Days', value: formatINR(kpis.over_30_days), sub: 'Aged unpaid', color: 'text-red-600' },
                  { label: 'TDS Cut', value: formatINR(kpis.tds_cut), sub: 'All time', color: 'text-purple-700' },
                ].map((c) => (
                  <div key={c.label} className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                    <div className="text-xs text-slate-500 font-medium">{c.label}</div>
                    <div className={`text-lg font-bold mt-1 ${c.color}`}>{c.value}</div>
                    <div className="text-[11px] text-slate-400 mt-0.5">{c.sub}</div>
                  </div>
                ))}
              </div>

              {/* Insights */}
              {(dashboard?.insights || []).length > 0 && (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-1.5">
                  <div className="text-xs font-bold text-amber-800 flex items-center gap-1.5 uppercase tracking-wide">
                    <Lightbulb className="w-4 h-4" /> Insights
                  </div>
                  <ul className="text-xs text-amber-900 space-y-1 list-disc list-inside">
                    {dashboard.insights.map((line, i) => (
                      <li key={i}>{line}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Charts Row */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm lg:col-span-2">
                  <h3 className="text-sm font-semibold text-slate-800 mb-3 flex items-center gap-1.5">
                    <TrendingUp className="w-4 h-4 text-indigo-600" /> Billed vs Received (Last 6 Months)
                  </h3>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={dashboard?.billed_vs_received || []}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                        <XAxis dataKey="month_label" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip formatter={(v) => formatINR(v)} />
                        <Legend />
                        <Bar dataKey="billed" name="Billed" fill="#4F46E5" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="received" name="Received + TDS" fill="#10B981" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                  <h3 className="text-sm font-semibold text-slate-800 mb-3 flex items-center gap-1.5">
                    <Clock className="w-4 h-4 text-amber-600" /> Outstanding by Age
                  </h3>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={(dashboard?.outstanding_by_age || []).filter((d) => Number(d.amount) > 0)}
                          dataKey="amount"
                          nameKey="bucket"
                          cx="50%"
                          cy="50%"
                          outerRadius={78}
                          label={(e) => e.bucket}
                        >
                          {(dashboard?.outstanding_by_age || []).map((_, idx) => (
                            <Cell key={idx} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                          ))}
                        </Pie>
                        <Tooltip formatter={(v) => formatINR(v)} />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>

              {/* Bottom Tables: Biggest Balances + Received by Mode */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                  <h3 className="text-sm font-semibold text-slate-800 mb-3">Biggest Balances (Top 8)</h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500 text-left">
                          <th className="py-2">Party</th>
                          <th className="py-2 text-right">Balance</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(dashboard?.biggest_balances || []).length === 0 ? (
                          <tr><td colSpan={2} className="py-4 text-center text-slate-400">No outstanding balances</td></tr>
                        ) : (
                          dashboard.biggest_balances.map((b) => (
                            <tr key={b.id} className="border-b border-slate-100">
                              <td className="py-2 font-medium text-slate-800">{b.party_code} • {b.name}</td>
                              <td className="py-2 text-right font-semibold text-indigo-700">{formatINR(b.balance)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                  <h3 className="text-sm font-semibold text-slate-800 mb-3">Received by Mode</h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500 text-left">
                          <th className="py-2">Mode</th>
                          <th className="py-2 text-right">Receipts</th>
                          <th className="py-2 text-right">Total Credited</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(dashboard?.received_by_mode || []).length === 0 ? (
                          <tr><td colSpan={3} className="py-4 text-center text-slate-400">No receipts recorded</td></tr>
                        ) : (
                          dashboard.received_by_mode.map((m) => (
                            <tr key={m.mode} className="border-b border-slate-100">
                              <td className="py-2 font-medium text-slate-800">{m.mode}</td>
                              <td className="py-2 text-right text-slate-600">{m.count}</td>
                              <td className="py-2 text-right font-semibold text-emerald-700">{formatINR(m.total)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ── TAB 2: PARTIES ──────────────────────────────────── */}
          {activeTab === 'parties' && (
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="relative w-full sm:w-72">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    value={partySearch}
                    onChange={(e) => setPartySearch(e.target.value)}
                    placeholder="Search party ID, name, city..."
                    className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      exportWorkbook(
                        [
                          {
                            name: 'Party Ageing',
                            rows: parties.map((p) => ({
                              Code: p.party_code,
                              Party: p.party_name,
                              City: p.city || '',
                              Phone: p.phone || '',
                              GSTIN: p.gstin || '',
                              'Opening Balance': p.opening_balance,
                              Billed: p.billed,
                              'Received + TDS': p.received_tds,
                              Outstanding: p.balance,
                              '0-30d': p.age_0_30,
                              '31-60d': p.age_31_60,
                              '61-90d': p.age_61_90,
                              '90+d': p.age_over_90,
                              Status: p.status,
                            })),
                          },
                        ],
                        'party-ledger-ageing.xlsx'
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                  >
                    Export Excel
                  </button>
                  <button
                    type="button"
                    onClick={() => setImportPartiesOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                  >
                    Import Excel
                  </button>
                  <button
                    onClick={() => setPartyModal({ open: true, item: null })}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-500"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Party
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-y border-slate-200 text-slate-600 text-left">
                      <th className="p-2">Code</th>
                      <th className="p-2">Party</th>
                      <th className="p-2">City</th>
                      <th className="p-2 text-right">Credit</th>
                      <th className="p-2 text-right">Opening</th>
                      <th className="p-2 text-right">Billed</th>
                      <th className="p-2 text-right">Received+TDS</th>
                      <th className="p-2 text-right">Balance</th>
                      <th className="p-2 text-right">0-30d</th>
                      <th className="p-2 text-right">31-60d</th>
                      <th className="p-2 text-right">61-90d</th>
                      <th className="p-2 text-right">90+d</th>
                      <th className="p-2">Status</th>
                      <th className="p-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredParties.length === 0 ? (
                      <tr><td colSpan={14} className="p-6 text-center text-slate-400">No parties found.</td></tr>
                    ) : (
                      filteredParties.map((p) => (
                        <tr key={p.id} className="border-b border-slate-100 hover:bg-slate-50">
                          <td className="p-2 font-mono text-slate-600">{p.party_code}</td>
                          <td className="p-2 font-semibold text-slate-900">{p.name}</td>
                          <td className="p-2 text-slate-600">{p.city || '—'}</td>
                          <td className="p-2 text-right">{p.credit_days}d</td>
                          <td className="p-2 text-right">{formatINR(p.opening_balance)}</td>
                          <td className="p-2 text-right">{formatINR(p.billed)}</td>
                          <td className="p-2 text-right text-emerald-700">{formatINR(p.received_tds)}</td>
                          <td className="p-2 text-right font-bold text-indigo-700">{formatINR(p.balance)}</td>
                          <td className="p-2 text-right">{formatINR(p.age_0_30)}</td>
                          <td className="p-2 text-right">{formatINR(p.age_31_60)}</td>
                          <td className="p-2 text-right">{formatINR(p.age_61_90)}</td>
                          <td className="p-2 text-right">{formatINR(p.age_over_90)}</td>
                          <td className="p-2">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                                p.status === 'Clear'
                                  ? 'bg-emerald-100 text-emerald-700'
                                  : p.status === 'Old bills open'
                                  ? 'bg-red-100 text-red-700'
                                  : 'bg-amber-100 text-amber-700'
                              }`}
                            >
                              {p.status}
                            </span>
                          </td>
                          <td className="p-2 text-right space-x-1 whitespace-nowrap">
                            {Number(p.balance || 0) > 0 && (
                              <a
                                href={buildWhatsAppUrl(
                                  p.phone,
                                  `Hello ${p.party_name},\nPayment reminder from ${settings?.company_name || 'our transport office'}: Outstanding balance is ${formatINR(p.balance)} (Billed: ${formatINR(p.billed)}, Received: ${formatINR(p.received_tds)}). Please share payment status.`
                                )}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 hover:bg-emerald-100 text-[11px] font-medium inline-block"
                                title="Send WhatsApp payment reminder"
                              >
                                WA
                              </a>
                            )}
                            <button
                              onClick={() => setPartyModal({ open: true, item: p })}
                              className="p-1 text-slate-500 hover:text-indigo-600"
                              title="Edit"
                            >
                              <Pencil className="w-3.5 h-3.5 inline" />
                            </button>
                            <button
                              onClick={() => handleDeleteParty(p)}
                              className="p-1 text-slate-500 hover:text-red-600"
                              title="Delete"
                            >
                              <Trash2 className="w-3.5 h-3.5 inline" />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ── TAB 3: BILLS ────────────────────────────────────── */}
          {activeTab === 'bills' && (
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative w-64">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                    <input
                      value={billSearch}
                      onChange={(e) => setBillSearch(e.target.value)}
                      placeholder="Search bill no, party, LR..."
                      className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <select
                    value={billStatusFilter}
                    onChange={(e) => setBillStatusFilter(e.target.value)}
                    className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">All Statuses</option>
                    <option value="unpaid">Unpaid</option>
                    <option value="overdue">Overdue</option>
                    <option value="paid">Paid</option>
                  </select>
                </div>
                <button
                  onClick={() => setBillModal({ open: true, item: null })}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-500"
                >
                  <Plus className="w-3.5 h-3.5" /> New Bill
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-y border-slate-200 text-slate-600 text-left">
                      <th className="p-2">Bill No.</th>
                      <th className="p-2">Date</th>
                      <th className="p-2">Party</th>
                      <th className="p-2">Trips / LRs</th>
                      <th className="p-2 text-right">Freight</th>
                      <th className="p-2 text-right">Other</th>
                      <th className="p-2 text-right">GST</th>
                      <th className="p-2 text-right">Total</th>
                      <th className="p-2">Due Date</th>
                      <th className="p-2 text-right">Received+TDS</th>
                      <th className="p-2 text-right">Balance</th>
                      <th className="p-2">Status</th>
                      <th className="p-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredBills.length === 0 ? (
                      <tr><td colSpan={13} className="p-6 text-center text-slate-400">No bills found.</td></tr>
                    ) : (
                      filteredBills.map((b) => (
                        <tr key={b.id} className="border-b border-slate-100 hover:bg-slate-50">
                          <td className="p-2 font-mono font-semibold text-slate-800">{b.bill_no}</td>
                          <td className="p-2">{formatDateDisplay(b.bill_date)}</td>
                          <td className="p-2 font-medium text-slate-900">{b.party_name}</td>
                          <td className="p-2 text-slate-600">{b.trips_lr || '—'}</td>
                          <td className="p-2 text-right">{formatINR(b.freight_amount)}</td>
                          <td className="p-2 text-right">{formatINR(b.other_amount)}</td>
                          <td className="p-2 text-right">{Number(b.gst_pct)}%</td>
                          <td className="p-2 text-right font-semibold">{formatINR(b.bill_total)}</td>
                          <td className="p-2">{formatDateDisplay(b.due_date)}</td>
                          <td className="p-2 text-right text-emerald-700">{formatINR(b.received_tds)}</td>
                          <td className="p-2 text-right font-bold text-indigo-700">{formatINR(b.balance)}</td>
                          <td className="p-2">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                                b.status === 'Paid'
                                  ? 'bg-emerald-100 text-emerald-700'
                                  : b.status === 'Due date passed'
                                  ? 'bg-red-100 text-red-700'
                                  : 'bg-amber-100 text-amber-700'
                              }`}
                            >
                              {b.status}
                            </span>
                          </td>
                          <td className="p-2 text-right space-x-1 whitespace-nowrap">
                            {Number(b.balance) > 0 && (
                              <button
                                onClick={() => setReceiptModal({ open: true, item: { bill_id: b.id, received_amount: b.balance } })}
                                className="px-2 py-0.5 text-[11px] rounded bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100"
                                title="Record Receipt"
                              >
                                Pay
                              </button>
                            )}
                            <button
                              onClick={() => {
                                const partyObj = parties.find((p) => Number(p.id) === Number(b.party_id)) || null;
                                generateFreightInvoicePdf(b, partyObj, settings);
                              }}
                              className="p-1 text-slate-500 hover:text-indigo-600"
                              title="Print Freight Invoice PDF"
                            >
                              <Printer className="w-3.5 h-3.5 inline" />
                            </button>
                            <button
                              onClick={() => setBillModal({ open: true, item: b })}
                              className="p-1 text-slate-500 hover:text-indigo-600"
                              title="Edit"
                            >
                              <Pencil className="w-3.5 h-3.5 inline" />
                            </button>
                            <button
                              onClick={() => handleDeleteBill(b)}
                              className="p-1 text-slate-500 hover:text-red-600"
                              title="Delete"
                            >
                              <Trash2 className="w-3.5 h-3.5 inline" />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ── TAB 4: RECEIPTS ─────────────────────────────────── */}
          {activeTab === 'receipts' && (
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <select
                  value={receiptModeFilter}
                  onChange={(e) => setReceiptModeFilter(e.target.value)}
                  className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white w-48"
                >
                  <option value="">All Payment Modes</option>
                  {(settings.receipt_modes || []).map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
                <button
                  onClick={() => setReceiptModal({ open: true, item: null })}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-500"
                >
                  <Plus className="w-3.5 h-3.5" /> Record Receipt
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-y border-slate-200 text-slate-600 text-left">
                      <th className="p-2">Date</th>
                      <th className="p-2">Bill No.</th>
                      <th className="p-2">Party</th>
                      <th className="p-2 text-right">Received</th>
                      <th className="p-2 text-right">TDS Cut</th>
                      <th className="p-2 text-right">Credited</th>
                      <th className="p-2">Mode</th>
                      <th className="p-2">Reference</th>
                      <th className="p-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredReceipts.length === 0 ? (
                      <tr><td colSpan={9} className="p-6 text-center text-slate-400">No receipts recorded.</td></tr>
                    ) : (
                      filteredReceipts.map((r) => (
                        <tr key={r.id} className="border-b border-slate-100 hover:bg-slate-50">
                          <td className="p-2">{formatDateDisplay(r.receipt_date)}</td>
                          <td className="p-2 font-mono font-semibold">{r.bill_no}</td>
                          <td className="p-2 font-medium text-slate-900">{r.party_name}</td>
                          <td className="p-2 text-right text-emerald-700 font-semibold">{formatINR(r.received_amount)}</td>
                          <td className="p-2 text-right text-purple-700">{formatINR(r.tds_cut)}</td>
                          <td className="p-2 text-right font-bold">{formatINR(r.credited_amount)}</td>
                          <td className="p-2">{r.mode}</td>
                          <td className="p-2 text-slate-600">{r.reference || '—'}</td>
                          <td className="p-2 text-right space-x-1 whitespace-nowrap">
                            {Number(p.balance || 0) > 0 && (
                              <a
                                href={buildWhatsAppUrl(
                                  p.phone,
                                  `Hello ${p.party_name},\nPayment reminder from ${settings?.company_name || 'our transport office'}: Outstanding balance is ${formatINR(p.balance)} (Billed: ${formatINR(p.billed)}, Received: ${formatINR(p.received_tds)}). Please share payment status.`
                                )}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 hover:bg-emerald-100 text-[11px] font-medium inline-block"
                                title="Send WhatsApp payment reminder"
                              >
                                WA
                              </a>
                            )}
                            <button
                              onClick={() => setReceiptModal({ open: true, item: r })}
                              className="p-1 text-slate-500 hover:text-indigo-600"
                              title="Edit"
                            >
                              <Pencil className="w-3.5 h-3.5 inline" />
                            </button>
                            <button
                              onClick={() => handleDeleteReceipt(r)}
                              className="p-1 text-slate-500 hover:text-red-600"
                              title="Delete"
                            >
                              <Trash2 className="w-3.5 h-3.5 inline" />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ── TAB 5: LISTS & SETTINGS ─────────────────────────── */}
          {activeTab === 'settings' && (
            <form onSubmit={handleSaveSettings} className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4 max-w-3xl">
              <h3 className="text-sm font-bold text-slate-800">Ledger Settings & Dropdown Lists</h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Company Name</label>
                  <input
                    value={settings.company_name || ''}
                    onChange={(e) => setSettings({ ...settings, company_name: e.target.value })}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Recent Window (Days)</label>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={settings.recent_window_days || 30}
                    onChange={(e) => setSettings({ ...settings, recent_window_days: Number(e.target.value) })}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Default GST (%)</label>
                  <input
                    type="number"
                    step="0.5"
                    min={0}
                    max={100}
                    value={settings.default_gst_pct ?? 5}
                    onChange={(e) => setSettings({ ...settings, default_gst_pct: Number(e.target.value) })}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Receipt Modes (one per line)</label>
                  <textarea
                    rows={5}
                    value={modesText}
                    onChange={(e) => setModesText(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Cities (one per line)</label>
                  <textarea
                    rows={5}
                    value={citiesText}
                    onChange={(e) => setCitiesText(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save Settings & Lists'}
              </button>
            </form>
          )}
        </>
      )}

      {/* ── MODAL: PARTY ────────────────────────────────────────── */}
      {partyModal.open && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form onSubmit={handleSaveParty} className="bg-white rounded-xl shadow-xl max-w-md w-full p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">{partyModal.item ? 'Edit Party' : 'Add Party'}</h3>
              <button type="button" onClick={() => setPartyModal({ open: false, item: null })}><X className="w-4 h-4 text-slate-400" /></button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Party ID (optional)</label>
                <input name="party_code" defaultValue={partyModal.item?.party_code || ''} placeholder="PT-01" className="w-full px-3 py-1.5 text-xs border rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Party Name *</label>
                <input name="name" required defaultValue={partyModal.item?.name || ''} className="w-full px-3 py-1.5 text-xs border rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">City</label>
                <input name="city" list="ledger-cities" defaultValue={partyModal.item?.city || ''} className="w-full px-3 py-1.5 text-xs border rounded-lg" />
                <datalist id="ledger-cities">
                  {(settings.cities || []).map((c) => <option key={c} value={c} />)}
                </datalist>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Phone</label>
                <input name="phone" defaultValue={partyModal.item?.phone || ''} className="w-full px-3 py-1.5 text-xs border rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Credit Days</label>
                <input name="credit_days" type="number" min={0} defaultValue={partyModal.item?.credit_days ?? 30} className="w-full px-3 py-1.5 text-xs border rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Opening Balance (₹)</label>
                <input name="opening_balance" type="number" step="0.01" defaultValue={partyModal.item?.opening_balance ?? 0} className="w-full px-3 py-1.5 text-xs border rounded-lg" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setPartyModal({ open: false, item: null })} className="px-3 py-1.5 text-xs border rounded-lg">Cancel</button>
              <button type="submit" disabled={saving} className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-indigo-600 text-white">{saving ? 'Saving...' : 'Save'}</button>
            </div>
          </form>
        </div>
      )}

      {/* ── MODAL: BILL ─────────────────────────────────────────── */}
      {billModal.open && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form onSubmit={handleSaveBill} className="bg-white rounded-xl shadow-xl max-w-md w-full p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">{billModal.item ? 'Edit Bill' : 'New Freight Bill'}</h3>
              <button type="button" onClick={() => setBillModal({ open: false, item: null })}><X className="w-4 h-4 text-slate-400" /></button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label className="block text-xs font-medium text-slate-600 mb-1">Party *</label>
                <select name="party_id" required defaultValue={billModal.item?.party_id || ''} className="w-full px-3 py-1.5 text-xs border rounded-lg bg-white">
                  <option value="">Select party...</option>
                  {parties.map((p) => (
                    <option key={p.id} value={p.id}>{p.party_code} • {p.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Bill No. (optional)</label>
                <input name="bill_no" defaultValue={billModal.item?.bill_no || ''} placeholder="FB-0201" className="w-full px-3 py-1.5 text-xs border rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Bill Date *</label>
                <input name="bill_date" type="date" required defaultValue={formatDateInput(billModal.item?.bill_date)} className="w-full px-3 py-1.5 text-xs border rounded-lg" />
              </div>
              <div className="col-span-2">
                <label className="block text-xs font-medium text-slate-600 mb-1">Trips / LRs</label>
                <input name="trips_lr" defaultValue={billModal.item?.trips_lr || ''} placeholder="LR-3101, to Mumbai" className="w-full px-3 py-1.5 text-xs border rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Freight (₹) *</label>
                <input name="freight_amount" type="number" step="0.01" min={0} required defaultValue={billModal.item?.freight_amount ?? 0} className="w-full px-3 py-1.5 text-xs border rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Other Charges (₹)</label>
                <input name="other_amount" type="number" step="0.01" min={0} defaultValue={billModal.item?.other_amount ?? 0} className="w-full px-3 py-1.5 text-xs border rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">GST (%)</label>
                <input name="gst_pct" type="number" step="0.5" min={0} max={100} defaultValue={billModal.item?.gst_pct ?? settings.default_gst_pct ?? 5} className="w-full px-3 py-1.5 text-xs border rounded-lg" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setBillModal({ open: false, item: null })} className="px-3 py-1.5 text-xs border rounded-lg">Cancel</button>
              <button type="submit" disabled={saving} className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-indigo-600 text-white">{saving ? 'Saving...' : 'Save Bill'}</button>
            </div>
          </form>
        </div>
      )}

      {/* ── MODAL: RECEIPT ──────────────────────────────────────── */}
      {receiptModal.open && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form onSubmit={handleSaveReceipt} className="bg-white rounded-xl shadow-xl max-w-md w-full p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">{receiptModal.item?.id ? 'Edit Receipt' : 'Record Receipt'}</h3>
              <button type="button" onClick={() => setReceiptModal({ open: false, item: null })}><X className="w-4 h-4 text-slate-400" /></button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label className="block text-xs font-medium text-slate-600 mb-1">Bill *</label>
                <select name="bill_id" required defaultValue={receiptModal.item?.bill_id || ''} className="w-full px-3 py-1.5 text-xs border rounded-lg bg-white">
                  <option value="">Select bill...</option>
                  {bills.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.bill_no} • {b.party_name} (Bal: {formatINR(b.balance)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Receipt Date *</label>
                <input name="receipt_date" type="date" required defaultValue={formatDateInput(receiptModal.item?.receipt_date)} className="w-full px-3 py-1.5 text-xs border rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Mode</label>
                <select name="mode" defaultValue={receiptModal.item?.mode || (settings.receipt_modes?.[0] || 'Bank transfer')} className="w-full px-3 py-1.5 text-xs border rounded-lg bg-white">
                  {(settings.receipt_modes || ['Bank transfer', 'UPI', 'Cheque', 'Cash']).map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Received (₹) *</label>
                <input name="received_amount" type="number" step="0.01" min={0} required defaultValue={receiptModal.item?.received_amount ?? 0} className="w-full px-3 py-1.5 text-xs border rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">TDS Cut (₹)</label>
                <input name="tds_cut" type="number" step="0.01" min={0} defaultValue={receiptModal.item?.tds_cut ?? 0} className="w-full px-3 py-1.5 text-xs border rounded-lg" />
              </div>
              <div className="col-span-2">
                <label className="block text-xs font-medium text-slate-600 mb-1">Reference (UTR / Cheque No.)</label>
                <input name="reference" defaultValue={receiptModal.item?.reference || ''} placeholder="Ref 6100" className="w-full px-3 py-1.5 text-xs border rounded-lg" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setReceiptModal({ open: false, item: null })} className="px-3 py-1.5 text-xs border rounded-lg">Cancel</button>
              <button type="submit" disabled={saving} className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 text-white">{saving ? 'Saving...' : 'Save Receipt'}</button>
            </div>
          </form>
        </div>
      )}
      <ComplianceExcelModal
        open={importPartiesOpen}
        onClose={() => setImportPartiesOpen(false)}
        title="Import Parties (Excel / CSV)"
        sampleFilename="parties-template.xlsx"
        sampleRows={[
          {
            party_name: 'ABC Logistics Pvt Ltd',
            city: 'Pune',
            phone: '9876543210',
            gstin: '27ABCDE1234F1Z5',
            credit_days: 30,
            opening_balance: 0,
          },
        ]}
        onImportRows={async (parsedRows) => {
          let successCount = 0;
          let failedCount = 0;
          for (const r of parsedRows) {
            const name = String(r.party_name || r['Party Name'] || r.name || '').trim();
            if (!name) {
              failedCount++;
              continue;
            }
            try {
              await axiosInstance.post('/api/party-ledger/parties', {
                party_name: name,
                city: r.city || r.City || '',
                phone: String(r.phone || r.Phone || ''),
                gstin: r.gstin || r.GSTIN || '',
                credit_days: Number(r.credit_days || 30),
                opening_balance: Number(r.opening_balance || 0),
              });
              successCount++;
            } catch {
              failedCount++;
            }
          }
          await loadAll();
          return {
            successCount,
            failedCount,
            message: `Imported ${successCount} parties${failedCount ? ` (${failedCount} skipped)` : ''}.`,
          };
        }}
      />
    </div>
  );
};

export default PartyLedgerPage;
