import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { apiRequest } from '../api.js';
import { formatDateTimeIST } from '../utils/format.js';
import SignatureBadge from '../components/SignatureBadge.jsx';

export default function MyHistoryPage() {
  const [logs, setLogs] = useState([]);
  const [counts, setCounts] = useState({ VALID: 0, DUPLICATE: 0, INVALID: 0 });
  const [filter, setFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    load();
  }, [filter]);

  async function load() {
    setLoading(true);
    try {
      const qs = filter === 'ALL' ? '' : `&result=${filter}`;
      const data = await apiRequest(`/api/scan/my-history?limit=150${qs}`);
      setLogs(data.logs || []);
      setCounts(data.counts || { VALID: 0, DUPLICATE: 0, INVALID: 0 });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="stack">
      <div className="row-between">
        <div>
          <h2 style={{ fontSize: '1.3rem', fontWeight: 800, color: '#f4d67a' }}>
            My Scan History
          </h2>
          <div className="muted">All tickets scanned under your staff account</div>
        </div>
        <button type="button" className="btn btn-outline btn-sm" onClick={load}>
          <RefreshCw size={15} /> Refresh
        </button>
      </div>

      <div className="stats-grid">
        <div className="stat-card valid">
          <div className="stat-label">Valid Check-ins</div>
          <div className="stat-value text-valid">{counts.VALID}</div>
        </div>
        <div className="stat-card danger">
          <div className="stat-label">Duplicates Blocked</div>
          <div className="stat-value text-danger">{counts.DUPLICATE}</div>
        </div>
        <div className="stat-card danger">
          <div className="stat-label">Invalid Rejected</div>
          <div className="stat-value text-danger">{counts.INVALID}</div>
        </div>
      </div>

      <div className="row">
        {['ALL', 'VALID', 'DUPLICATE', 'INVALID'].map((f) => (
          <button
            key={f}
            type="button"
            className={`btn btn-sm ${filter === f ? 'btn-gold' : 'btn-ghost'}`}
            onClick={() => setFilter(f)}
          >
            {f}
          </button>
        ))}
      </div>

      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        {loading ? (
          <div className="empty-state">Loading scan history...</div>
        ) : logs.length === 0 ? (
          <div className="empty-state">No scans recorded yet.</div>
        ) : (
          <div className="table-wrap" style={{ border: 'none' }}>
            <table>
              <thead>
                <tr>
                  <th>Time (IST)</th>
                  <th>Result</th>
                  <th>Ticket ID</th>
                  <th>Customer</th>
                  <th>Category</th>
                  <th>Verification</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((l) => (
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
                    <td className="mono" style={{ fontSize: '0.8rem' }}>{l.ticket_id || '—'}</td>
                    <td>{l.customer_name || '—'}</td>
                    <td style={{ fontSize: '0.78rem' }}>{l.ticket_category || '—'}</td>
                    <td>
                      <SignatureBadge signature={{ status: l.signature_status }} compact />
                    </td>
                    <td className="muted" style={{ fontSize: '0.78rem' }}>{l.message}</td>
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
