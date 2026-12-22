import React, { useContext, useEffect, useMemo, useState } from 'react';
import {
  Ticket,
  Search,
  Send,
  Paperclip,
  X,
  User,
  Building2,
  Phone,
  Mail,
  Truck,
  Lock,
  Smartphone,
  Globe,
  Clock,
  AlertTriangle,
  BellRing,
  Trash2,
  Plus,
} from 'lucide-react';
import { SocketContext } from '../../context/SocketContext';
import {
  ticketsApi,
  TICKET_CATEGORIES,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
} from '../../api/tickets';
import TicketMediaViewer from '../../components/support/TicketMediaViewer';

const STATUS_BADGE = {
  open: 'bg-blue-50 text-blue-700 border-blue-200',
  in_progress: 'bg-amber-50 text-amber-700 border-amber-200',
  waiting_on_customer: 'bg-purple-50 text-purple-700 border-purple-200',
  resolved: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  closed: 'bg-slate-100 text-slate-600 border-slate-200',
};

const PRIORITY_BADGE = {
  low: 'bg-slate-100 text-slate-600',
  medium: 'bg-sky-50 text-sky-700',
  high: 'bg-orange-50 text-orange-700',
  critical: 'bg-red-50 text-red-700 font-semibold',
};

function statusLabel(val) {
  return TICKET_STATUSES.find((s) => s.value === val)?.label || val;
}

function categoryLabel(val) {
  return TICKET_CATEGORIES.find((c) => c.value === val)?.label || val;
}

function getSlaBadge(ticket) {
  if (!ticket || ticket.status === 'resolved' || ticket.status === 'closed') {
    return null;
  }
  const dueMs = ticket.sla_due_at
    ? new Date(ticket.sla_due_at).getTime()
    : new Date(ticket.created_at).getTime() + 24 * 60 * 60 * 1000;
  const diffMs = dueMs - Date.now();
  const absHours = Math.floor(Math.abs(diffMs) / (1000 * 60 * 60));
  const absMins = Math.floor((Math.abs(diffMs) % (1000 * 60 * 60)) / (1000 * 60));

  if (diffMs <= 0) {
    return {
      text: `OVERDUE ${absHours}h ${absMins}m`,
      cls: 'bg-red-100 text-red-700 border-red-300 font-bold',
      overdue: true,
    };
  }
  if (diffMs <= 4 * 60 * 60 * 1000) {
    return {
      text: `${absHours}h ${absMins}m left`,
      cls: 'bg-amber-100 text-amber-800 border-amber-300 font-semibold',
      overdue: false,
    };
  }
  return {
    text: `${absHours}h left`,
    cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    overdue: false,
  };
}

export default function SupportTicketsAdminPage() {
  const [tickets, setTickets] = useState([]);
  const [summary, setSummary] = useState({});
  const [agents, setAgents] = useState([]);
  const [loading, setLoading] = useState(true);

  const [statusFilter, setStatusFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [search, setSearch] = useState('');

  // Selected Ticket Detail
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Reply / Note
  const [replyText, setReplyText] = useState('');
  const [isInternal, setIsInternal] = useState(false);
  const [replyFiles, setReplyFiles] = useState([]);
  const [replying, setReplying] = useState(false);
  const [replyProgress, setReplyProgress] = useState(0);
  const { socket } = useContext(SocketContext) || {};
  const [liveAlert, setLiveAlert] = useState(null);
  const [customAssignee, setCustomAssignee] = useState('');
  const [useCustomAssignee, setUseCustomAssignee] = useState(false);

  // Alert Contacts Modal
  const [showContactsModal, setShowContactsModal] = useState(false);
  const [contacts, setContacts] = useState([]);
  const [contactsLoading, setContactsLoading] = useState(false);
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactError, setContactError] = useState('');
  const [savingContact, setSavingContact] = useState(false);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && selectedId) {
        setSelectedId(null);
        setDetail(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedId]);

  const loadTickets = async () => {
    setLoading(true);
    try {
      const res = await ticketsApi.list({
        status: statusFilter,
        priority: priorityFilter,
        category: categoryFilter,
        search: search.trim() || undefined,
      });
      setTickets(res.tickets || []);
      setSummary(res.summary || {});
    } catch (err) {
      console.error('Failed to load support tickets:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTickets();
  }, [statusFilter, priorityFilter, categoryFilter]);

  useEffect(() => {
    ticketsApi
      .getSupportAgents()
      .then((res) => setAgents(res.agents || []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!socket) return;
    const onTicketEvent = (payload) => {
      setLiveAlert(payload);
      loadTickets();
    };
    socket.on('ticket:new', onTicketEvent);
    socket.on('ticket:sla_warning', onTicketEvent);
    socket.on('ticket:sla_breach', onTicketEvent);
    return () => {
      socket.off('ticket:new', onTicketEvent);
      socket.off('ticket:sla_warning', onTicketEvent);
      socket.off('ticket:sla_breach', onTicketEvent);
    };
  }, [socket]);

  const loadContacts = async () => {
    setContactsLoading(true);
    try {
      const res = await ticketsApi.listAlertContacts();
      setContacts(res.contacts || []);
    } catch (err) {
      console.error('Failed to load alert contacts:', err);
    } finally {
      setContactsLoading(false);
    }
  };

  const handleAddContact = async (e) => {
    e.preventDefault();
    setContactError('');
    if (!contactName.trim() || (!contactPhone.trim() && !contactEmail.trim())) {
      setContactError('Name and at least a phone number or email are required.');
      return;
    }
    setSavingContact(true);
    try {
      await ticketsApi.createAlertContact({
        name: contactName.trim(),
        phone: contactPhone.trim() || null,
        email: contactEmail.trim() || null,
      });
      setContactName('');
      setContactPhone('');
      setContactEmail('');
      await loadContacts();
    } catch (err) {
      setContactError(err.response?.data?.error || 'Failed to add contact.');
    } finally {
      setSavingContact(false);
    }
  };

  const handleToggleContact = async (c) => {
    try {
      await ticketsApi.toggleAlertContact(c.id, !c.is_active);
      await loadContacts();
    } catch (_) {}
  };

  const handleDeleteContact = async (id) => {
    try {
      await ticketsApi.deleteAlertContact(id);
      await loadContacts();
    } catch (_) {}
  };

  const openDetail = async (id) => {
    setSelectedId(id);
    setDetailLoading(true);
    try {
      const res = await ticketsApi.getById(id);
      setDetail(res);
      const t = res?.ticket;
      if (t && !t.assigned_to && t.assigned_to_name) {
        setUseCustomAssignee(true);
        setCustomAssignee(t.assigned_to_name);
      } else {
        setUseCustomAssignee(false);
        setCustomAssignee('');
      }
    } catch (err) {
      console.error('Failed to load ticket:', err);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleFieldUpdate = async (patch) => {
    if (!selectedId) return;
    try {
      await ticketsApi.update(selectedId, patch);
      await Promise.all([openDetail(selectedId), loadTickets()]);
    } catch (err) {
      console.error('Update failed:', err);
    }
  };

  const handleFilePick = (e) => {
    const picked = Array.from(e.target.files || []).filter((f) => f.size <= 50 * 1024 * 1024);
    setReplyFiles((prev) => [...prev, ...picked].slice(0, 5));
    e.target.value = '';
  };

  const handleSendReply = async (e) => {
    e.preventDefault();
    if (!replyText.trim() && replyFiles.length === 0) return;
    setReplying(true);
    setReplyProgress(0);
    try {
      const fd = new FormData();
      fd.append('message', replyText.trim());
      fd.append('is_internal', String(isInternal));
      replyFiles.forEach((f) => fd.append('attachments', f));

      await ticketsApi.addMessage(selectedId, fd, (evt) => {
        if (evt.total) setReplyProgress(Math.round((evt.loaded * 100) / evt.total));
      });
      setReplyText('');
      setReplyFiles([]);
      setIsInternal(false);
      setReplyProgress(0);
      await Promise.all([openDetail(selectedId), loadTickets()]);
    } catch (err) {
      console.error('Failed to send reply:', err);
    } finally {
      setReplying(false);
    }
  };

  const rootAttachments = useMemo(
    () => (detail?.attachments || []).filter((a) => !a.message_id),
    [detail]
  );

  const attachmentsByMessage = useMemo(() => {
    const map = {};
    for (const att of detail?.attachments || []) {
      if (att.message_id) {
        if (!map[att.message_id]) map[att.message_id] = [];
        map[att.message_id].push(att);
      }
    }
    return map;
  }, [detail]);

  return (
    <div className="p-4 sm:p-6 w-full min-h-full space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Ticket className="w-6 h-6 text-blue-600" />
            Customer Support Queue
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            View, assign, and resolve customer tickets raised from Web &amp; Mobile apps (24h SLA).
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setShowContactsModal(true);
            loadContacts();
          }}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-sm font-semibold text-slate-700 shadow-sm shrink-0"
        >
          <BellRing className="w-4 h-4 text-blue-600" />
          Alert Numbers &amp; Emails
        </button>
      </div>

      {liveAlert && (
        <div
          className={`p-3.5 rounded-xl border flex items-center justify-between gap-3 text-sm ${
            liveAlert.type === 'sla_breach'
              ? 'bg-red-50 border-red-300 text-red-800'
              : liveAlert.type === 'sla_warning'
                ? 'bg-amber-50 border-amber-300 text-amber-800'
                : 'bg-blue-50 border-blue-300 text-blue-800'
          }`}
        >
          <div className="flex items-center gap-2 font-medium">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{liveAlert.message}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {liveAlert.ticketId && (
              <button
                type="button"
                onClick={() => openDetail(liveAlert.ticketId)}
                className="px-2.5 py-1 rounded-lg bg-white border border-current text-xs font-semibold"
              >
                Open
              </button>
            )}
            <button
              type="button"
              onClick={() => setLiveAlert(null)}
              className="p-1 opacity-70 hover:opacity-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          { key: 'all', label: 'All Tickets', count: summary.total || 0 },
          { key: 'open', label: 'Open', count: summary.open || 0 },
          { key: 'in_progress', label: 'In Progress', count: summary.in_progress || 0 },
          { key: 'waiting_on_customer', label: 'Waiting Customer', count: summary.waiting_on_customer || 0 },
          { key: 'resolved', label: 'Resolved', count: summary.resolved || 0 },
        ].map((item) => (
          <button
            key={item.key}
            onClick={() => setStatusFilter(item.key)}
            className={`p-3.5 rounded-xl border text-left transition ${
              statusFilter === item.key
                ? 'border-blue-500 bg-blue-50/70 shadow-sm'
                : 'border-slate-200 bg-white hover:bg-slate-50'
            }`}
          >
            <div className="text-xs font-medium text-slate-500">{item.label}</div>
            <div className="text-xl font-bold text-slate-900 mt-0.5">{item.count}</div>
          </button>
        ))}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-2.5 items-center w-full">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && loadTickets()}
            placeholder="Search ticket #, customer, org, vehicle, IMEI..."
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-sm bg-white"
          />
        </div>
        <select
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value)}
          className="rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
        >
          <option value="all">All Priorities</option>
          {TICKET_PRIORITIES.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </select>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
        >
          <option value="all">All Categories</option>
          {TICKET_CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
        <button
          onClick={loadTickets}
          className="px-4 py-2 rounded-xl bg-slate-900 text-white text-sm font-medium hover:bg-slate-800"
        >
          Filter
        </button>
      </div>

      {/* Table */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
        {loading ? (
          <div className="p-10 text-center text-sm text-slate-500">Loading tickets...</div>
        ) : tickets.length === 0 ? (
          <div className="p-12 text-center text-sm text-slate-500">
            No support tickets match the current filters.
          </div>
        ) : (
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500 uppercase">
                <th className="py-3 px-4">Ticket</th>
                <th className="py-3 px-4">Customer / Org</th>
                <th className="py-3 px-4">Subject &amp; Vehicle</th>
                <th className="py-3 px-4">Priority</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">24h SLA</th>
                <th className="py-3 px-4">Assigned</th>
                <th className="py-3 px-4">Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {tickets.map((t) => (
                <tr
                  key={t.id}
                  onClick={() => openDetail(t.id)}
                  className="hover:bg-blue-50/40 cursor-pointer transition"
                >
                  <td className="py-3 px-4 align-top">
                    <div className="font-mono font-bold text-blue-600 text-xs">
                      {t.ticket_number}
                    </div>
                    <div className="text-[11px] text-slate-400 flex items-center gap-1 mt-0.5 uppercase">
                      {t.source_platform === 'web' ? (
                        <Globe className="w-3 h-3" />
                      ) : (
                        <Smartphone className="w-3 h-3" />
                      )}
                      {t.source_platform}
                    </div>
                  </td>
                  <td className="py-3 px-4 align-top">
                    <div className="font-medium text-slate-900">{t.customer_name || 'Unknown'}</div>
                    <div className="text-xs text-slate-500">{t.org_name || '—'}</div>
                  </td>
                  <td className="py-3 px-4 align-top max-w-xs">
                    <div className="font-medium text-slate-900 truncate">{t.subject}</div>
                    <div className="text-xs text-slate-500 flex items-center gap-2 mt-0.5">
                      <span>{categoryLabel(t.category)}</span>
                      {t.vehicle_number && (
                        <span className="text-blue-600 font-medium">• {t.vehicle_number}</span>
                      )}
                      {t.attachment_count > 0 && (
                        <span className="inline-flex items-center gap-0.5">
                          • <Paperclip className="w-3 h-3" /> {t.attachment_count}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="py-3 px-4 align-top">
                    <span
                      className={`text-xs px-2 py-0.5 rounded-full capitalize ${
                        PRIORITY_BADGE[t.priority] || PRIORITY_BADGE.medium
                      }`}
                    >
                      {t.priority}
                    </span>
                  </td>
                  <td className="py-3 px-4 align-top">
                    <span
                      className={`text-xs px-2.5 py-0.5 rounded-full border font-medium whitespace-nowrap ${
                        STATUS_BADGE[t.status] || STATUS_BADGE.open
                      }`}
                    >
                      {statusLabel(t.status)}
                    </span>
                  </td>
                  <td className="py-3 px-4 align-top">
                    {(() => {
                      const sla = getSlaBadge(t);
                      if (!sla) return <span className="text-xs text-slate-400">—</span>;
                      return (
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full border whitespace-nowrap ${sla.cls}`}
                        >
                          <Clock className="w-3 h-3" />
                          {sla.text}
                        </span>
                      );
                    })()}
                  </td>
                  <td className="py-3 px-4 align-top text-xs text-slate-600">
                    {t.assigned_to_name || <span className="text-slate-400">Unassigned</span>}
                  </td>
                  <td className="py-3 px-4 align-top text-xs text-slate-500 whitespace-nowrap">
                    {new Date(t.updated_at).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Support Alert Contacts Modal */}
      {showContactsModal && (
        <div
          className="fixed inset-0 z-[9999] bg-black/50 flex items-center justify-center p-4"
          onClick={() => setShowContactsModal(false)}
        >
          <div
            className="bg-white rounded-2xl max-w-xl w-full max-h-[90vh] overflow-y-auto shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <div>
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <BellRing className="w-4 h-4 text-blue-600" />
                  Support Alert Recipients
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Receive WhatsApp &amp; Email alerts on new tickets, 4h SLA warnings, and 24h breaches.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowContactsModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <form onSubmit={handleAddContact} className="space-y-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                {contactError && (
                  <div className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-1.5">
                    {contactError}
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <input
                    type="text"
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    placeholder="Staff Name *"
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                  />
                  <input
                    type="text"
                    value={contactPhone}
                    onChange={(e) => setContactPhone(e.target.value)}
                    placeholder="WhatsApp / Phone (e.g. 9198...)"
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                  />
                  <input
                    type="email"
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    placeholder="Email (optional)"
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingContact}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {savingContact ? 'Adding...' : 'Add Contact'}
                  </button>
                </div>
              </form>

              <div className="space-y-2">
                {contactsLoading ? (
                  <div className="text-xs text-slate-500 text-center py-6">Loading contacts...</div>
                ) : contacts.length === 0 ? (
                  <div className="text-xs text-slate-500 text-center py-6">
                    No custom alert contacts yet. Alerts fall back to active Superadmin/Support users.
                  </div>
                ) : (
                  contacts.map((c) => (
                    <div
                      key={c.id}
                      className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 bg-white"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                          <span>{c.name}</span>
                          {!c.is_active && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">
                              Paused
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 flex flex-wrap gap-3 mt-0.5">
                          {c.phone && <span>WhatsApp: {c.phone}</span>}
                          {c.email && <span>Email: {c.email}</span>}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleToggleContact(c)}
                          className={`px-2.5 py-1 rounded-lg text-xs font-semibold border ${
                            c.is_active
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'border-slate-200 bg-slate-50 text-slate-600'
                          }`}
                        >
                          {c.is_active ? 'Active' : 'Paused'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteContact(c.id)}
                          className="p-1.5 text-slate-400 hover:text-red-600"
                          title="Delete"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Support Ticket Detail Drawer */}
      {selectedId && (
        <div
          className="fixed inset-0 z-[9999] bg-slate-900/50 backdrop-blur-[1px] flex justify-end"
          onClick={() => {
            setSelectedId(null);
            setDetail(null);
          }}
        >
          <div
            className="bg-slate-50 w-full max-w-5xl h-full flex flex-col shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="bg-white flex items-start justify-between gap-4 px-6 py-4 border-b border-slate-200">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap mb-1">
                  <span className="text-xs font-mono font-bold text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-md">
                    {detail?.ticket?.ticket_number || 'Loading...'}
                  </span>
                  {detail?.ticket && (
                    <>
                      <span
                        className={`text-xs px-2.5 py-0.5 rounded-full border font-semibold ${
                          STATUS_BADGE[detail.ticket.status] || STATUS_BADGE.open
                        }`}
                      >
                        {statusLabel(detail.ticket.status)}
                      </span>
                      <span
                        className={`text-xs px-2.5 py-0.5 rounded-full capitalize font-medium ${
                          PRIORITY_BADGE[detail.ticket.priority] || PRIORITY_BADGE.medium
                        }`}
                      >
                        {detail.ticket.priority}
                      </span>
                      {(() => {
                        const sla = getSlaBadge(detail.ticket);
                        if (!sla) return null;
                        return (
                          <span
                            className={`inline-flex items-center gap-1 text-[11px] px-2.5 py-0.5 rounded-full border ${sla.cls}`}
                          >
                            <Clock className="w-3 h-3" />
                            {sla.text}
                          </span>
                        );
                      })()}
                    </>
                  )}
                </div>
                <h2 className="text-lg font-bold text-slate-900 truncate">
                  {detail?.ticket?.subject || ''}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedId(null);
                  setDetail(null);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900 shrink-0"
              >
                <X className="w-4 h-4" />
                Close
              </button>
            </div>

            {detailLoading || !detail ? (
              <div className="flex-1 flex items-center justify-center text-sm text-slate-500">
                Loading ticket details...
              </div>
            ) : (
              <>
                <div className="flex-1 overflow-y-auto p-5">
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                    {/* Left Column: Issue + Conversation */}
                    <div className="lg:col-span-7 space-y-4">
                      {/* Original Issue */}
                      <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm">
                        <div className="flex items-center justify-between text-xs text-slate-500 pb-2.5 mb-3 border-b border-slate-100">
                          <span className="font-semibold text-slate-700 bg-slate-100 px-2.5 py-0.5 rounded-full">
                            {categoryLabel(detail.ticket.category)}
                          </span>
                          <span>
                            Raised {new Date(detail.ticket.created_at).toLocaleString()}
                          </span>
                        </div>
                        <p className="text-sm text-slate-800 leading-relaxed whitespace-pre-wrap">
                          {detail.ticket.description}
                        </p>
                        <TicketMediaViewer attachments={rootAttachments} />
                      </div>

                      {/* Conversation */}
                      <div className="space-y-3">
                        <div className="flex items-center justify-between px-1">
                          <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                            Conversation &amp; Internal Notes ({detail.messages.length})
                          </h3>
                        </div>
                        {detail.messages.length === 0 ? (
                          <div className="bg-white rounded-2xl p-6 border border-dashed border-slate-200 text-center text-xs text-slate-400">
                            No replies yet. Use the box below to reply to the customer or add an internal note.
                          </div>
                        ) : (
                          detail.messages.map((m) => (
                            <div
                              key={m.id}
                              className={`p-4 rounded-2xl border shadow-sm ${
                                m.is_internal
                                  ? 'bg-amber-50/90 border-amber-300'
                                  : m.sender_role === 'customer'
                                    ? 'bg-white border-slate-200'
                                    : 'bg-blue-50/70 border-blue-200'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 text-xs mb-1.5">
                                <span className="font-bold text-slate-900 flex items-center gap-1.5">
                                  {m.sender_name || m.sender_role}
                                  {m.is_internal ? (
                                    <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-amber-200/80 text-amber-900 font-semibold">
                                      <Lock className="w-2.5 h-2.5" /> Internal Note
                                    </span>
                                  ) : m.sender_role !== 'customer' ? (
                                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-600 text-white font-semibold">
                                      Support
                                    </span>
                                  ) : (
                                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-semibold">
                                      Customer
                                    </span>
                                  )}
                                </span>
                                <span className="text-[11px] text-slate-400">
                                  {new Date(m.created_at).toLocaleString()}
                                </span>
                              </div>
                              <p className="text-sm text-slate-800 leading-relaxed whitespace-pre-wrap">
                                {m.message}
                              </p>
                              <TicketMediaViewer attachments={attachmentsByMessage[m.id] || []} />
                            </div>
                          ))
                        )}
                      </div>
                    </div>

                    {/* Right Column: Customer & Triage */}
                    <div className="lg:col-span-5 space-y-4">
                      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-2.5 text-xs">
                        <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                          Customer Details
                        </div>
                        <div className="flex items-center gap-2.5 text-slate-900 font-semibold text-sm">
                          <div className="w-7 h-7 rounded-full bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                            <User className="w-3.5 h-3.5" />
                          </div>
                          <span className="truncate">{detail.ticket.customer_name || 'N/A'}</span>
                        </div>
                        <div className="flex items-center gap-2 text-slate-600">
                          <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span>{detail.ticket.org_name || 'No Organization'}</span>
                        </div>
                        {detail.ticket.customer_phone && (
                          <div className="flex items-center gap-2 text-slate-600">
                            <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span>{detail.ticket.customer_phone}</span>
                          </div>
                        )}
                        {detail.ticket.customer_email && (
                          <div className="flex items-center gap-2 text-slate-600">
                            <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="truncate">{detail.ticket.customer_email}</span>
                          </div>
                        )}
                        {(detail.ticket.vehicle_number || detail.ticket.imei) && (
                          <div className="mt-2 pt-2.5 border-t border-slate-100 flex items-center gap-2 text-blue-700 font-semibold">
                            <Truck className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              {detail.ticket.vehicle_number || 'Vehicle'}{' '}
                              {detail.ticket.imei ? `(${detail.ticket.imei})` : ''}
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-3 text-xs">
                        <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                          Triage &amp; Assignment
                        </div>
                        <div className="grid grid-cols-2 gap-2.5">
                          <div>
                            <label className="block text-slate-500 font-medium mb-1">Status</label>
                            <select
                              value={detail.ticket.status}
                              onChange={(e) => handleFieldUpdate({ status: e.target.value })}
                              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-semibold text-slate-800"
                            >
                              {TICKET_STATUSES.map((s) => (
                                <option key={s.value} value={s.value}>
                                  {s.label}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-slate-500 font-medium mb-1">Priority</label>
                            <select
                              value={detail.ticket.priority}
                              onChange={(e) => handleFieldUpdate({ priority: e.target.value })}
                              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-semibold text-slate-800"
                            >
                              {TICKET_PRIORITIES.map((p) => (
                                <option key={p.value} value={p.value}>
                                  {p.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="text-slate-500 font-medium">Assigned To</label>
                            {detail.ticket.assigned_to_name && (
                              <span className="text-[11px] font-semibold text-blue-600">
                                {detail.ticket.assigned_to_name}
                              </span>
                            )}
                          </div>
                          <select
                            value={useCustomAssignee ? '__custom__' : (detail.ticket.assigned_to || '')}
                            onChange={(e) => {
                              const val = e.target.value;
                              if (val === '__custom__') {
                                setUseCustomAssignee(true);
                                setCustomAssignee(detail.ticket.assigned_to_name || '');
                              } else {
                                setUseCustomAssignee(false);
                                setCustomAssignee('');
                                handleFieldUpdate({ assigned_to: val || null });
                              }
                            }}
                            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-semibold text-slate-800"
                          >
                            <option value="">-- Unassigned --</option>
                            <option value="__custom__">+ Type Custom Name...</option>
                            {agents.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.name} ({a.role})
                              </option>
                            ))}
                          </select>
                          {useCustomAssignee && (
                            <div className="flex gap-1.5 mt-2">
                              <input
                                type="text"
                                value={customAssignee}
                                onChange={(e) => setCustomAssignee(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleFieldUpdate({ assigned_to_name: customAssignee.trim() || null });
                                  }
                                }}
                                placeholder="Enter staff / technician name"
                                className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  handleFieldUpdate({ assigned_to_name: customAssignee.trim() || null })
                                }
                                className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
                              >
                                Save
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Reply / Internal Note Form */}
                <form
                  onSubmit={handleSendReply}
                  className="p-4 border-t border-slate-200 bg-white space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs font-semibold">
                      <button
                        type="button"
                        onClick={() => setIsInternal(false)}
                        className={`px-3 py-1 rounded-lg transition ${
                          !isInternal
                            ? 'bg-white text-blue-600 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Public Reply
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsInternal(true)}
                        className={`inline-flex items-center gap-1 px-3 py-1 rounded-lg transition ${
                          isInternal
                            ? 'bg-amber-500 text-white shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Lock className="w-3 h-3" />
                        Internal Note
                      </button>
                    </div>
                    {replyFiles.length > 0 && (
                      <span className="text-xs text-slate-500">
                        {replyFiles.length} file(s) attached
                      </span>
                    )}
                  </div>

                  {replyFiles.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {replyFiles.map((f, i) => (
                        <span
                          key={i}
                          className="inline-flex items-center gap-1 text-xs bg-slate-50 border border-slate-200 px-2.5 py-1 rounded-lg"
                        >
                          {f.name}
                          <button
                            type="button"
                            onClick={() =>
                              setReplyFiles((prev) => prev.filter((_, idx) => idx !== i))
                            }
                          >
                            <X className="w-3 h-3 text-slate-400" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="flex items-end gap-2">
                    <label className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 cursor-pointer text-slate-600">
                      <Paperclip className="w-4 h-4" />
                      <input
                        type="file"
                        multiple
                        accept="image/*,video/mp4,video/quicktime,video/webm,video/3gpp"
                        onChange={handleFilePick}
                        className="hidden"
                      />
                    </label>
                    <textarea
                      rows={2}
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      placeholder={
                        isInternal
                          ? 'Write an internal note (only visible to support team)...'
                          : 'Write a reply to the customer...'
                      }
                      className={`flex-1 rounded-xl border px-3.5 py-2 text-sm resize-none focus:outline-none focus:ring-2 ${
                        isInternal
                          ? 'border-amber-300 bg-amber-50/40 focus:ring-amber-400'
                          : 'border-slate-200 bg-slate-50 focus:ring-blue-500'
                      }`}
                    />
                    <button
                      type="submit"
                      disabled={replying}
                      className={`px-4 py-2.5 rounded-xl text-white text-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-60 ${
                        isInternal
                          ? 'bg-amber-600 hover:bg-amber-700'
                          : 'bg-blue-600 hover:bg-blue-700'
                      }`}
                    >
                      <Send className="w-4 h-4" />
                      {replying && replyProgress
                        ? `${replyProgress}%`
                        : isInternal
                          ? 'Add Note'
                          : 'Send Reply'}
                    </button>
                  </div>
                </form>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
