import React, { useEffect, useState, useMemo } from 'react';
import {
  Ticket,
  Plus,
  Search,
  Send,
  Paperclip,
  X,
  Clock,
  CheckCircle2,
  AlertCircle,
  MessageSquare,
  Truck,
  Film,
  Image as ImageIcon,
} from 'lucide-react';
import axiosInstance from '../../api/axios';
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

export default function SupportTicketsPage({ vehicles = [] }) {
  const [tickets, setTickets] = useState([]);
  const [summary, setSummary] = useState({});
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');

  // Raise Ticket Modal
  const [showCreate, setShowCreate] = useState(false);
  const [vehicleList, setVehicleList] = useState(vehicles);
  const [category, setCategory] = useState('gps_offline');
  const [priority, setPriority] = useState('medium');
  const [vehicleId, setVehicleId] = useState('');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [files, setFiles] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [formError, setFormError] = useState('');

  // Detail Drawer
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [replyFiles, setReplyFiles] = useState([]);
  const [replying, setReplying] = useState(false);
  const [replyProgress, setReplyProgress] = useState(0);
  const [replyError, setReplyError] = useState('');

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (showCreate) setShowCreate(false);
        else if (selectedId) {
          setSelectedId(null);
          setDetail(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showCreate, selectedId]);

  const loadTickets = async () => {
    setLoading(true);
    try {
      const res = await ticketsApi.list({
        status: statusFilter,
        search: search.trim() || undefined,
      });
      setTickets(res.tickets || []);
      setSummary(res.summary || {});
    } catch (err) {
      console.error('Failed to load tickets:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTickets();
  }, [statusFilter]);

  useEffect(() => {
    if (vehicles && vehicles.length > 0) {
      setVehicleList(vehicles);
      return;
    }
    axiosInstance
      .get('/api/vehicles')
      .then((res) => {
        const list = res.data?.vehicles || res.data?.data || res.data || [];
        if (Array.isArray(list)) setVehicleList(list);
      })
      .catch(() => {});
  }, [vehicles]);

  const openDetail = async (id) => {
    setSelectedId(id);
    setDetailLoading(true);
    try {
      const res = await ticketsApi.getById(id);
      setDetail(res);
    } catch (err) {
      console.error('Failed to load ticket detail:', err);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleFilePick = (e, setter) => {
    const picked = Array.from(e.target.files || []);
    const valid = picked.filter((f) => f.size <= 50 * 1024 * 1024);
    if (valid.length < picked.length) {
      setFormError('Some files were skipped because they exceed the 50 MB limit.');
    } else {
      setFormError('');
    }
    setter((prev) => [...prev, ...valid].slice(0, 5));
    e.target.value = '';
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setFormError('');
    if (!subject.trim() || !description.trim()) {
      setFormError('Please enter both a subject and description.');
      return;
    }
    setSubmitting(true);
    setUploadProgress(0);
    try {
      const fd = new FormData();
      fd.append('category', category);
      fd.append('priority', priority);
      fd.append('subject', subject.trim());
      fd.append('description', description.trim());
      fd.append('source_platform', 'web');
      if (vehicleId) fd.append('vehicle_id', vehicleId);
      files.forEach((f) => fd.append('attachments', f));

      await ticketsApi.create(fd, (evt) => {
        if (evt.total) {
          setUploadProgress(Math.round((evt.loaded * 100) / evt.total));
        }
      });

      setShowCreate(false);
      setSubject('');
      setDescription('');
      setVehicleId('');
      setFiles([]);
      setUploadProgress(0);
      await loadTickets();
    } catch (err) {
      setFormError(err.response?.data?.error || 'Failed to submit ticket.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReply = async (e) => {
    e.preventDefault();
    if (!replyText.trim() && replyFiles.length === 0) return;
    setReplyError('');
    setReplying(true);
    setReplyProgress(0);
    try {
      const fd = new FormData();
      fd.append('message', replyText.trim());
      replyFiles.forEach((f) => fd.append('attachments', f));

      await ticketsApi.addMessage(selectedId, fd, (evt) => {
        if (evt.total) {
          setReplyProgress(Math.round((evt.loaded * 100) / evt.total));
        }
      });
      setReplyText('');
      setReplyFiles([]);
      setReplyProgress(0);
      await Promise.all([openDetail(selectedId), loadTickets()]);
    } catch (err) {
      setReplyError(err.response?.data?.error || 'Failed to send reply.');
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
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Ticket className="w-6 h-6 text-blue-600" />
            Support Tickets
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Raise a ticket with screenshots or short videos and track replies from our support team.
          </p>
        </div>
        <button
          onClick={() => setShowCreate(true)}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold shadow-sm transition"
        >
          <Plus className="w-4 h-4" />
          Raise Ticket
        </button>
      </div>

      {/* Summary Pills */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          { key: 'all', label: 'All Tickets', count: summary.total || 0 },
          { key: 'open', label: 'Open', count: summary.open || 0 },
          { key: 'in_progress', label: 'In Progress', count: summary.in_progress || 0 },
          { key: 'waiting_on_customer', label: 'Needs Reply', count: summary.waiting_on_customer || 0 },
          { key: 'resolved', label: 'Resolved', count: summary.resolved || 0 },
        ].map((item) => (
          <button
            key={item.key}
            onClick={() => setStatusFilter(item.key)}
            className={`p-3 rounded-xl border text-left transition ${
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

      {/* Search */}
      <div className="flex gap-2 w-full">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && loadTickets()}
            placeholder="Search by ticket #, subject, or vehicle..."
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <button
          onClick={loadTickets}
          className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          Search
        </button>
      </div>

      {/* Ticket List */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-sm text-slate-500">Loading tickets...</div>
        ) : tickets.length === 0 ? (
          <div className="p-12 text-center">
            <Ticket className="w-10 h-10 text-slate-300 mx-auto mb-2" />
            <p className="text-sm font-medium text-slate-700">No tickets found</p>
            <p className="text-xs text-slate-500 mt-1">
              Click "Raise Ticket" to report an issue to our support team.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {tickets.map((t) => (
              <div
                key={t.id}
                onClick={() => openDetail(t.id)}
                className="p-4 hover:bg-slate-50 cursor-pointer transition flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-mono font-bold text-blue-600 bg-blue-50 px-2 py-0.5 rounded">
                      {t.ticket_number}
                    </span>
                    <span
                      className={`text-xs px-2 py-0.5 rounded-full border font-medium ${
                        STATUS_BADGE[t.status] || STATUS_BADGE.open
                      }`}
                    >
                      {statusLabel(t.status)}
                    </span>
                    <span
                      className={`text-xs px-2 py-0.5 rounded-full capitalize ${
                        PRIORITY_BADGE[t.priority] || PRIORITY_BADGE.medium
                      }`}
                    >
                      {t.priority}
                    </span>
                    <span className="text-xs text-slate-500">{categoryLabel(t.category)}</span>
                  </div>
                  <div className="text-sm font-semibold text-slate-900 truncate">{t.subject}</div>
                  <div className="flex items-center gap-3 text-xs text-slate-500 flex-wrap">
                    {t.vehicle_number && (
                      <span className="inline-flex items-center gap-1">
                        <Truck className="w-3.5 h-3.5" />
                        {t.vehicle_number}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5" />
                      {new Date(t.created_at).toLocaleString()}
                    </span>
                    {t.attachment_count > 0 && (
                      <span className="inline-flex items-center gap-1">
                        <Paperclip className="w-3.5 h-3.5" />
                        {t.attachment_count}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1">
                      <MessageSquare className="w-3.5 h-3.5" />
                      {t.message_count || 0} replies
                    </span>
                  </div>
                </div>
                <div className="text-xs text-blue-600 font-semibold shrink-0">View Details →</div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Raise Ticket Modal */}
      {showCreate && (
        <div
          className="fixed inset-0 z-[9999] bg-black/50 flex items-center justify-center p-4"
          onClick={() => setShowCreate(false)}
        >
          <div
            className="bg-white rounded-2xl max-w-xl w-full max-h-[90vh] overflow-y-auto shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <h2 className="text-lg font-bold text-slate-900">Raise Support Ticket</h2>
              <button
                onClick={() => setShowCreate(false)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="p-5 space-y-4">
              {formError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Category</label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
                  >
                    {TICKET_CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Priority</label>
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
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
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Related Vehicle (Optional)
                </label>
                <select
                  value={vehicleId}
                  onChange={(e) => setVehicleId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
                >
                  <option value="">-- Not specific to a vehicle --</option>
                  {vehicleList.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.plate || v.vehicle_number || v.name} {v.imei ? `(${v.imei})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Subject</label>
                <input
                  type="text"
                  required
                  maxLength={255}
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Brief summary of the issue"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Description</label>
                <textarea
                  required
                  rows={4}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe what happened, when it started, and any steps to reproduce..."
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Photos or Videos (Optional — max 5 files, 50 MB each)
                </label>
                <label className="flex items-center justify-center gap-2 border-2 border-dashed border-slate-200 rounded-xl p-4 cursor-pointer hover:bg-slate-50 text-sm text-slate-600">
                  <Paperclip className="w-4 h-4" />
                  <span>Click to attach screenshots or MP4/MOV/WEBM videos</span>
                  <input
                    type="file"
                    multiple
                    accept="image/*,video/mp4,video/quicktime,video/webm,video/3gpp"
                    onChange={(e) => handleFilePick(e, setFiles)}
                    className="hidden"
                  />
                </label>
                {files.length > 0 && (
                  <div className="mt-2 space-y-1.5">
                    {files.map((f, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between text-xs bg-slate-50 px-3 py-1.5 rounded-lg border border-slate-200"
                      >
                        <span className="flex items-center gap-1.5 truncate">
                          {f.type.startsWith('video/') ? (
                            <Film className="w-3.5 h-3.5 text-indigo-600" />
                          ) : (
                            <ImageIcon className="w-3.5 h-3.5 text-sky-600" />
                          )}
                          <span className="truncate">{f.name}</span>
                          <span className="text-slate-400">
                            ({(f.size / (1024 * 1024)).toFixed(1)} MB)
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => setFiles((prev) => prev.filter((_, i) => i !== idx))}
                          className="text-slate-400 hover:text-red-500"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {submitting && uploadProgress > 0 && (
                <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                  <div
                    className="bg-blue-600 h-2 transition-all"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold"
                >
                  {submitting ? `Submitting${uploadProgress ? ` (${uploadProgress}%)` : '...'}` : 'Submit Ticket'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Ticket Detail Drawer */}
      {selectedId && (
        <div
          className="fixed inset-0 z-[9999] bg-black/40 flex justify-end"
          onClick={() => {
            setSelectedId(null);
            setDetail(null);
          }}
        >
          <div
            className="bg-white w-full max-w-2xl h-full flex flex-col shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <div>
                <div className="text-xs font-mono font-bold text-blue-600">
                  {detail?.ticket?.ticket_number || 'Loading...'}
                </div>
                <h2 className="text-base font-bold text-slate-900">
                  {detail?.ticket?.subject || ''}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedId(null);
                  setDetail(null);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900"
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
                <div className="flex-1 overflow-y-auto p-5 space-y-5">
                  <div className="flex flex-wrap gap-2 items-center">
                    <span
                      className={`text-xs px-2.5 py-1 rounded-full border font-medium ${
                        STATUS_BADGE[detail.ticket.status] || STATUS_BADGE.open
                      }`}
                    >
                      {statusLabel(detail.ticket.status)}
                    </span>
                    <span className="text-xs px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 capitalize">
                      Priority: {detail.ticket.priority}
                    </span>
                    <span className="text-xs px-2.5 py-1 rounded-full bg-slate-100 text-slate-700">
                      {categoryLabel(detail.ticket.category)}
                    </span>
                    {detail.ticket.vehicle_number && (
                      <span className="text-xs px-2.5 py-1 rounded-full bg-blue-50 text-blue-700">
                        Vehicle: {detail.ticket.vehicle_number}
                      </span>
                    )}
                  </div>

                  <div className="bg-slate-50 rounded-xl p-4 border border-slate-200">
                    <div className="text-xs text-slate-500 mb-1">
                      Raised on {new Date(detail.ticket.created_at).toLocaleString()}
                    </div>
                    <p className="text-sm text-slate-800 whitespace-pre-wrap">
                      {detail.ticket.description}
                    </p>
                    <TicketMediaViewer attachments={rootAttachments} />
                  </div>

                  {/* Conversation */}
                  <div className="space-y-3">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      Updates & Replies
                    </h3>
                    {detail.messages.length === 0 ? (
                      <p className="text-xs text-slate-400">
                        No replies yet. Our support team will respond shortly.
                      </p>
                    ) : (
                      detail.messages.map((m) => {
                        const isSupport =
                          m.sender_role === 'superadmin' ||
                          m.sender_role === 'dealer' ||
                          m.sender_role === 'support';
                        return (
                          <div
                            key={m.id}
                            className={`p-3.5 rounded-xl border ${
                              isSupport
                                ? 'bg-blue-50/60 border-blue-200'
                                : 'bg-white border-slate-200'
                            }`}
                          >
                            <div className="flex items-center justify-between text-xs mb-1">
                              <span className="font-semibold text-slate-900">
                                {m.sender_name || m.sender_role}{' '}
                                {isSupport && (
                                  <span className="ml-1 text-[10px] px-1.5 py-0.5 rounded bg-blue-600 text-white">
                                    Support
                                  </span>
                                )}
                              </span>
                              <span className="text-slate-400">
                                {new Date(m.created_at).toLocaleString()}
                              </span>
                            </div>
                            <p className="text-sm text-slate-800 whitespace-pre-wrap">{m.message}</p>
                            <TicketMediaViewer attachments={attachmentsByMessage[m.id] || []} />
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Reply Box */}
                {detail.ticket.status !== 'closed' && (
                  <form
                    onSubmit={handleReply}
                    className="p-4 border-t border-slate-200 bg-slate-50 space-y-2"
                  >
                    {replyError && (
                      <div className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-1.5">
                        {replyError}
                      </div>
                    )}
                    {replyFiles.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {replyFiles.map((f, i) => (
                          <span
                            key={i}
                            className="inline-flex items-center gap-1 text-xs bg-white border border-slate-200 px-2 py-1 rounded-lg"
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
                      <label className="p-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 cursor-pointer text-slate-600">
                        <Paperclip className="w-4 h-4" />
                        <input
                          type="file"
                          multiple
                          accept="image/*,video/mp4,video/quicktime,video/webm,video/3gpp"
                          onChange={(e) => handleFilePick(e, setReplyFiles)}
                          className="hidden"
                        />
                      </label>
                      <textarea
                        rows={2}
                        value={replyText}
                        onChange={(e) => setReplyText(e.target.value)}
                        placeholder="Write a reply or attach a photo/video..."
                        className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm resize-none"
                      />
                      <button
                        type="submit"
                        disabled={replying}
                        className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center gap-1.5"
                      >
                        <Send className="w-4 h-4" />
                        {replying && replyProgress ? `${replyProgress}%` : 'Send'}
                      </button>
                    </div>
                  </form>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
