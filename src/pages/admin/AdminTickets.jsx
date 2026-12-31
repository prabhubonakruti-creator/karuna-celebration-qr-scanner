import { useEffect, useState } from 'react';
import { Search, Download, Edit3, RotateCcw, X } from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../../api.js';
import { formatCategoryLabel, formatDateTimeIST, formatINR } from '../../utils/format.js';

export default function AdminTickets() {
  const [tickets, setTickets] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, total: 0, totalPages: 1 });
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('ALL');
  const [checkin, setCheckin] = useState('all');
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(null);
  const [resetting, setResetting] = useState(null);
  const [toast, setToast] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    load(1);
  }, [category, checkin]);

  async function load(page = 1, queryOverride = q) {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: '40',
        category,
        checkin,
        q: queryOverride.trim(),
      });
      const data = await apiRequest(`/api/admin/tickets?${qs}`);
      setTickets(data.tickets || []);
      setPagination(data.pagination || { page: 1, total: 0, totalPages: 1 });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleSaveEdit(e) {
    e.preventDefault();
    setError('');
    try {
      const res = await apiRequest(`/api/admin/tickets/${encodeURIComponent(editing.ticketId)}`, {
        method: 'PATCH',
        body: editing,
      });
      setToast(res.message);
      setEditing(null);
      load(pagination.page);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleResetCheckin(e) {
    e.preventDefault();
    setError('');
    try {
      const res = await apiRequest(`/api/admin/tickets/${encodeURIComponent(resetting.ticketId)}/reset-checkin`, {
        method: 'POST',
        body: { reason: resetting.reason },
      });
      setToast(res.message);
      setResetting(null);
      load(pagination.page);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="stack">
      <div className="row-between">
        <div>
          <h2 style={{ fontSize: '1.35rem', fontWeight: 800, color: '#f4d67a' }}>
            Registered Tickets ({pagination.total})
          </h2>
          <div className="muted">Master register with authorized admin corrections &amp; audit logging</div>
        </div>
        <button
          type="button"
          className="btn btn-outline btn-sm"
          onClick={() => downloadProtectedFile('/api/admin/export/tickets', 'Karuna_2027_Master_Register.xlsx')}
        >
          <Download size={15} /> Download Excel
        </button>
      </div>

      {toast && <div className="notice-banner ok">{toast}</div>}
      {error && <div className="notice-banner error">{error}</div>}

      <div className="card">
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <form
            style={{ flex: 1, minWidth: 240, display: 'flex', gap: 8 }}
            onSubmit={(e) => {
              e.preventDefault();
              load(1, q);
            }}
          >
            <input
              className="input"
              placeholder="Search ticket ID, customer, mobile, email, ref, UTR..."
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <button type="submit" className="btn btn-gold">
              <Search size={17} />
            </button>
          </form>

          <select className="select" style={{ width: 'auto' }} value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="ALL">All Categories</option>
            <option value="STAG">Stag Entry (₹399)</option>
            <option value="COUPLE">Couple Entry (₹699)</option>
            <option value="FAMILY">Family Group (5) (₹1,799)</option>
          </select>

          <select className="select" style={{ width: 'auto' }} value={checkin} onChange={(e) => setCheckin(e.target.value)}>
            <option value="all">All Entry States</option>
            <option value="checked_in">Checked In</option>
            <option value="pending">Not Checked In</option>
          </select>
        </div>
      </div>

      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        {loading ? (
          <div className="empty-state">Loading tickets...</div>
        ) : tickets.length === 0 ? (
          <div className="empty-state">No tickets match the current filter.</div>
        ) : (
          <div className="table-wrap" style={{ border: 'none' }}>
            <table>
              <thead>
                <tr>
                  <th>Ticket ID</th>
                  <th>Booking Ref</th>
                  <th>Customer</th>
                  <th>Category</th>
                  <th>Amount</th>
                  <th>Payment / Booking</th>
                  <th>Check-in</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {tickets.map((t) => (
                  <tr key={t.ticketId}>
                    <td className="mono" style={{ fontSize: '0.79rem', whiteSpace: 'nowrap' }}>
                      {t.ticketId}
                      {t.totalPasses > 1 && (
                        <div className="muted" style={{ fontSize: '0.7rem' }}>
                          Pass {t.passNumber}/{t.totalPasses}
                        </div>
                      )}
                    </td>
                    <td className="mono" style={{ fontSize: '0.78rem' }}>{t.bookingRef || '—'}</td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{t.customerName || '—'}</div>
                      <div className="muted" style={{ fontSize: '0.74rem' }}>{t.mobileNumber || t.email || ''}</div>
                    </td>
                    <td style={{ fontSize: '0.79rem', whiteSpace: 'nowrap' }}>
                      {formatCategoryLabel(t.categoryKey, t.ticketCategory)}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>{formatINR(t.totalAmount)}</td>
                    <td style={{ fontSize: '0.76rem' }}>
                      <span className={`badge ${t.eligible ? 'badge-valid' : 'badge-invalid'}`}>
                        {t.isRevoked ? 'REVOKED' : t.paymentStatus || '—'} / {t.bookingStatus || '—'}
                      </span>
                    </td>
                    <td style={{ fontSize: '0.76rem', whiteSpace: 'nowrap' }}>
                      {t.checkedIn ? (
                        <div>
                          <span className="badge badge-purple">Checked In</span>
                          <div className="muted" style={{ fontSize: '0.7rem', marginTop: 2 }}>
                            {formatDateTimeIST(t.checkedInAt)} · {t.checkedInBy}
                          </div>
                        </div>
                      ) : (
                        <span className="badge badge-neutral">Pending</span>
                      )}
                    </td>
                    <td>
                      <div className="row" style={{ flexWrap: 'nowrap', gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          title="Edit / Correct Ticket"
                          onClick={() =>
                            setEditing({
                              ticketId: t.ticketId,
                              customerName: t.customerName,
                              mobileNumber: t.mobileNumber,
                              email: t.email,
                              ticketCategory: t.ticketCategory,
                              paymentStatus: t.paymentStatus,
                              bookingStatus: t.bookingStatus,
                              isRevoked: t.isRevoked,
                              notes: t.notes,
                              reason: '',
                            })
                          }
                        >
                          <Edit3 size={14} />
                        </button>
                        {t.checkedIn && (
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            title="Reset Check-in (Admin Only)"
                            onClick={() => setResetting({ ticketId: t.ticketId, customerName: t.customerName, reason: '' })}
                          >
                            <RotateCcw size={14} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {pagination.totalPages > 1 && (
        <div className="row-between">
          <div className="muted">
            Page {pagination.page} of {pagination.totalPages} ({pagination.total} tickets)
          </div>
          <div className="row">
            <button className="btn btn-ghost btn-sm" disabled={pagination.page <= 1} onClick={() => load(pagination.page - 1)}>
              Previous
            </button>
            <button
              className="btn btn-ghost btn-sm"
              disabled={pagination.page >= pagination.totalPages}
              onClick={() => load(pagination.page + 1)}
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* Edit Modal */}
      {editing && (
        <div className="modal-backdrop">
          <div className="modal-box">
            <div className="row-between" style={{ marginBottom: 14 }}>
              <h3 style={{ color: '#f4d67a' }}>Correct Ticket: <span className="mono">{editing.ticketId}</span></h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setEditing(null)}>
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="stack-sm">
              <div className="grid-2">
                <div className="field">
                  <label>Customer Name</label>
                  <input className="input" value={editing.customerName} onChange={(e) => setEditing({ ...editing, customerName: e.target.value })} />
                </div>
                <div className="field">
                  <label>Mobile Number</label>
                  <input className="input" value={editing.mobileNumber} onChange={(e) => setEditing({ ...editing, mobileNumber: e.target.value })} />
                </div>
                <div className="field">
                  <label>Email</label>
                  <input className="input" value={editing.email} onChange={(e) => setEditing({ ...editing, email: e.target.value })} />
                </div>
                <div className="field">
                  <label>Ticket Category</label>
                  <select className="select" value={editing.ticketCategory} onChange={(e) => setEditing({ ...editing, ticketCategory: e.target.value })}>
                    <option value="Stag Entry">Stag Entry – ₹399</option>
                    <option value="Couple Entry">Couple Entry – ₹699</option>
                    <option value="Family Group (5)">Family Group (5) – ₹1,799</option>
                  </select>
                </div>
                <div className="field">
                  <label>Payment Status</label>
                  <input className="input" value={editing.paymentStatus} onChange={(e) => setEditing({ ...editing, paymentStatus: e.target.value })} />
                </div>
                <div className="field">
                  <label>Booking Status</label>
                  <input className="input" value={editing.bookingStatus} onChange={(e) => setEditing({ ...editing, bookingStatus: e.target.value })} />
                </div>
              </div>
              <label className="row" style={{ fontSize: '0.88rem', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={editing.isRevoked}
                  onChange={(e) => setEditing({ ...editing, isRevoked: e.target.checked })}
                />
                Revoke this ticket (blocks entry at gate)
              </label>
              <div className="field">
                <label>Notes</label>
                <input className="input" value={editing.notes} onChange={(e) => setEditing({ ...editing, notes: e.target.value })} />
              </div>
              <div className="field">
                <label>Audit Reason (Required) *</label>
                <textarea
                  className="textarea"
                  required
                  placeholder="Why is this record being changed?"
                  value={editing.reason}
                  onChange={(e) => setEditing({ ...editing, reason: e.target.value })}
                />
              </div>
              <div className="row" style={{ justifyContent: 'flex-end', marginTop: 6 }}>
                <button type="button" className="btn btn-ghost" onClick={() => setEditing(null)}>Cancel</button>
                <button type="submit" className="btn btn-gold">Save &amp; Log Audit</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reset Check-in Modal */}
      {resetting && (
        <div className="modal-backdrop">
          <div className="modal-box">
            <div className="row-between" style={{ marginBottom: 12 }}>
              <h3 style={{ color: '#fca5a5' }}>Reset Check-in Status</h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setResetting(null)}>
                <X size={16} />
              </button>
            </div>
            <p className="muted" style={{ marginBottom: 12 }}>
              Resetting <strong className="mono">{resetting.ticketId}</strong> ({resetting.customerName}) will allow it to be scanned again as VALID. This sensitive action is permanently recorded in the audit log.
            </p>
            <form onSubmit={handleResetCheckin} className="stack-sm">
              <div className="field">
                <label>Reason for Reset (Required) *</label>
                <textarea
                  className="textarea"
                  required
                  minLength={5}
                  placeholder="e.g. Accidental test scan before event gates opened"
                  value={resetting.reason}
                  onChange={(e) => setResetting({ ...resetting, reason: e.target.value })}
                />
              </div>
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-ghost" onClick={() => setResetting(null)}>Cancel</button>
                <button type="submit" className="btn btn-danger">Confirm Reset Check-in</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
