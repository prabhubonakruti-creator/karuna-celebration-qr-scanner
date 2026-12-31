import { useEffect, useState } from 'react';
import { Download, Search, RefreshCw } from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../../api.js';
import { formatDateTimeIST } from '../../utils/format.js';
import SignatureBadge from '../../components/SignatureBadge.jsx';

export default function AdminHistory() {
  const [tab, setTab] = useState('scans'); // scans | audit
  const [scanLogs, setScanLogs] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [resultFilter, setResultFilter] = useState('ALL');
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    load();
  }, [tab, resultFilter]);

  async function load(queryOverride = q) {
    setLoading(true);
    try {
      if (tab === 'scans') {
        const qs = new URLSearchParams({
          limit: '300',
          result: resultFilter === 'ALL' ? '' : resultFilter,
          q: queryOverride.trim(),
        });
        const data = await apiRequest(`/api/admin/scan-logs?${qs}`);
        setScanLogs(data.logs || []);
      } else {
        const data = await apiRequest('/api/admin/audit-logs?limit=300');
        setAuditLogs(data.logs || []);
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="stack">
      <div className="row-between">
        <div>
          <h2 style={{ fontSize: '1.35rem', fontWeight: 800, color: '#f4d67a' }}>
            Scan History &amp; Audit Log
          </h2>
          <div className="muted">Complete record of every scan attempt, duplicate block, import, and admin edit</div>
        </div>
        <div className="row">
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => downloadProtectedFile('/api/admin/export/history?format=xlsx', 'Karuna_2027_Checkin_History.xlsx')}
          >
            <Download size={15} /> Export XLSX
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => downloadProtectedFile('/api/admin/export/history?format=csv', 'Karuna_2027_Checkin_History.csv')}
          >
            <Download size={15} /> Export CSV
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => load()}>
            <RefreshCw size={15} />
          </button>
        </div>
      </div>

      <div className="row">
        <button className={`btn btn-sm ${tab === 'scans' ? 'btn-gold' : 'btn-ghost'}`} onClick={() => setTab('scans')}>
          Scan History
        </button>
        <button className={`btn btn-sm ${tab === 'audit' ? 'btn-gold' : 'btn-ghost'}`} onClick={() => setTab('audit')}>
          Full Audit Log
        </button>
      </div>

      {tab === 'scans' && (
        <div className="card">
          <div className="row">
            <form
              style={{ flex: 1, minWidth: 220, display: 'flex', gap: 8 }}
              onSubmit={(e) => {
                e.preventDefault();
                load(q);
              }}
            >
              <input
                className="input"
                placeholder="Search ticket ID, customer, booking ref, or staff..."
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
              <button type="submit" className="btn btn-gold"><Search size={16} /></button>
            </form>
            {['ALL', 'VALID', 'DUPLICATE', 'INVALID'].map((f) => (
              <button
                key={f}
                className={`btn btn-sm ${resultFilter === f ? 'btn-purple' : 'btn-ghost'}`}
                onClick={() => setResultFilter(f)}
              >
                {f}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        {loading ? (
          <div className="empty-state">Loading logs...</div>
        ) : tab === 'scans' ? (
          scanLogs.length === 0 ? (
            <div className="empty-state">No scan logs recorded yet.</div>
          ) : (
            <div className="table-wrap" style={{ border: 'none' }}>
              <table>
                <thead>
                  <tr>
                    <th>Time (IST)</th>
                    <th>Result</th>
                    <th>Ticket ID</th>
                    <th>Customer</th>
                    <th>Staff</th>
                    <th>Verification</th>
                    <th>Message / Previous Entry</th>
                  </tr>
                </thead>
                <tbody>
                  {scanLogs.map((l) => (
                    <tr key={l.id}>
                      <td style={{ whiteSpace: 'nowrap', fontSize: '0.78rem' }}>{formatDateTimeIST(l.scanned_at)}</td>
                      <td>
                        <span
                          className={`badge ${
                            l.result === 'VALID' ? 'badge-valid' : l.result === 'DUPLICATE' ? 'badge-dup' : 'badge-invalid'
                          }`}
                        >
                          {l.result}
                        </span>
                      </td>
                      <td className="mono" style={{ fontSize: '0.79rem' }}>{l.ticket_id || '—'}</td>
                      <td>{l.customer_name || '—'}</td>
                      <td style={{ fontSize: '0.8rem' }}>{l.scanned_by_name}</td>
                      <td><SignatureBadge signature={{ status: l.signature_status }} compact /></td>
                      <td className="muted" style={{ fontSize: '0.77rem' }}>
                        {l.message}
                        {l.previous_checkin_at && (
                          <div>Prev: {formatDateTimeIST(l.previous_checkin_at)} ({l.previous_checkin_by})</div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : auditLogs.length === 0 ? (
          <div className="empty-state">No audit logs found.</div>
        ) : (
          <div className="table-wrap" style={{ border: 'none' }}>
            <table>
              <thead>
                <tr>
                  <th>Time (IST)</th>
                  <th>Actor</th>
                  <th>Role</th>
                  <th>Action</th>
                  <th>Entity</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {auditLogs.map((a) => (
                  <tr key={a.id}>
                    <td style={{ whiteSpace: 'nowrap', fontSize: '0.78rem' }}>{formatDateTimeIST(a.created_at)}</td>
                    <td style={{ fontWeight: 600 }}>{a.actor_name}</td>
                    <td>
                      <span className={`role-chip ${a.actor_role === 'staff' ? 'staff' : ''}`}>
                        {a.actor_role}
                      </span>
                    </td>
                    <td className="mono" style={{ fontSize: '0.76rem', color: '#f4d67a' }}>{a.action}</td>
                    <td className="mono" style={{ fontSize: '0.76rem' }}>
                      {a.entity_type}{a.entity_id ? `: ${a.entity_id}` : ''}
                    </td>
                    <td className="muted mono" style={{ fontSize: '0.72rem', maxWidth: 340, wordBreak: 'break-word' }}>
                      {a.details_json || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
