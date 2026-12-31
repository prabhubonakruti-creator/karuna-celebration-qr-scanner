import { useEffect, useState } from 'react';
import { RefreshCw, Upload, Download, QrCode, ShieldAlert, ShieldCheck, Database } from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../../api.js';
import { formatDateTimeIST, formatINR } from '../../utils/format.js';

export default function AdminOverview({ onNavigate }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    load();
  }, []);

  async function load() {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest('/api/admin/stats');
      setData(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  if (loading && !data) {
    return <div className="card empty-state">Loading dashboard metrics...</div>;
  }
  if (error && !data) {
    return <div className="notice-banner error">{error}</div>;
  }

  const t = data.totals;
  const sig = data.signatureStatus;

  return (
    <div className="stack">
      <div className="row-between">
        <div>
          <h2 style={{ fontSize: '1.35rem', fontWeight: 800, color: '#f4d67a' }}>
            Admin Command Center
          </h2>
          <div className="muted">
            Live gate statistics · Database: <strong style={{ color: '#ddd6fe' }}>{data.databaseDialect === 'postgres' ? 'PostgreSQL' : 'SQLite WAL (Persistent)'}</strong>
          </div>
        </div>
        <div className="row">
          <button type="button" className="btn btn-gold btn-sm" onClick={() => onNavigate('scanner')}>
            <QrCode size={15} /> Open Scanner
          </button>
          <button type="button" className="btn btn-purple btn-sm" onClick={() => onNavigate('import')}>
            <Upload size={15} /> Import Excel
          </button>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => downloadProtectedFile('/api/admin/export/tickets', 'Karuna_2027_Master_Register.xlsx')}
          >
            <Download size={15} /> Download Excel
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={load}>
            <RefreshCw size={15} />
          </button>
        </div>
      </div>

      {/* Signature Verification Status Banner */}
      <div className={`notice-banner ${sig.configured ? 'ok' : ''}`}>
        {sig.configured ? <ShieldCheck size={20} style={{ flexShrink: 0, marginTop: 2 }} /> : <ShieldAlert size={20} style={{ flexShrink: 0, marginTop: 2 }} />}
        <div>
          <strong>QR Signature Verification:</strong> {sig.label}
          {sig.limitationNote && (
            <div style={{ marginTop: 4, opacity: 0.9, fontSize: '0.8rem' }}>{sig.limitationNote}</div>
          )}
        </div>
      </div>

      {/* Primary KPIs */}
      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">Total Imported Tickets</div>
          <div className="stat-value">{t.totalImportedTickets}</div>
          <div className="stat-sub">{t.totalIneligibleTickets} ineligible / cancelled</div>
        </div>
        <div className="stat-card valid">
          <div className="stat-label">Total Valid Tickets</div>
          <div className="stat-value text-valid">{t.totalValidTickets}</div>
          <div className="stat-sub">Eligible for entry</div>
        </div>
        <div className="stat-card valid">
          <div className="stat-label">Entries Completed</div>
          <div className="stat-value text-gold">{t.totalEntriesCompleted}</div>
          <div className="stat-sub">
            {t.totalValidTickets > 0
              ? `${Math.round((t.totalEntriesCompleted / t.totalValidTickets) * 100)}% arrived`
              : '0% arrived'}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Remaining Registered</div>
          <div className="stat-value">{t.remainingRegisteredTickets}</div>
          <div className="stat-sub">Yet to check in</div>
        </div>
        <div className="stat-card danger">
          <div className="stat-label">Duplicate Attempts</div>
          <div className="stat-value text-danger">{t.totalDuplicateAttempts}</div>
          <div className="stat-sub">Blocked re-entry scans</div>
        </div>
        <div className="stat-card danger">
          <div className="stat-label">Invalid Scans</div>
          <div className="stat-value text-danger">{t.totalInvalidScans}</div>
          <div className="stat-sub">Not found / malformed / rejected</div>
        </div>
      </div>

      {/* Category-wise Entry Statistics */}
      <div className="card card-gold">
        <div className="card-header">
          <div className="card-title">Category-wise Entry Statistics</div>
        </div>
        <div className="grid-3">
          {data.categories.map((cat) => {
            const pct = cat.eligible > 0 ? Math.min(100, Math.round((cat.checkedIn / cat.eligible) * 100)) : 0;
            return (
              <div
                key={cat.key}
                style={{
                  background: 'rgba(255,255,255,0.03)',
                  border: '1px solid rgba(255,255,255,0.08)',
                  borderRadius: 14,
                  padding: 16,
                }}
              >
                <div className="row-between">
                  <div style={{ fontWeight: 700, fontSize: '0.96rem' }}>{cat.shortLabel}</div>
                  {cat.unitPrice > 0 && <span className="badge badge-gold">{formatINR(cat.unitPrice)}</span>}
                </div>
                <div style={{ marginTop: 12, display: 'flex', alignItems: 'baseline', gap: 6 }}>
                  <span style={{ fontFamily: 'Outfit', fontSize: '1.8rem', fontWeight: 800, color: '#f4d67a' }}>
                    {cat.checkedIn}
                  </span>
                  <span className="muted">/ {cat.eligible} valid entered ({pct}%)</span>
                </div>
                <div className="progress-track" style={{ marginTop: 8 }}>
                  <div className="progress-fill" style={{ width: `${pct}%` }} />
                </div>
                <div className="row-between muted" style={{ marginTop: 8, fontSize: '0.76rem' }}>
                  <span>Total: {cat.total}</span>
                  <span>Remaining: {cat.remaining}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="grid-2">
        {/* Recent Scans */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">Recent Gate Activity</div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onNavigate('history')}>
              View All
            </button>
          </div>
          {data.recentScans.length === 0 ? (
            <div className="empty-state" style={{ padding: 24 }}>No scans recorded yet.</div>
          ) : (
            <div className="stack-sm">
              {data.recentScans.map((s) => (
                <div
                  key={s.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                    padding: '8px 10px',
                    borderRadius: 10,
                    background: 'rgba(255,255,255,0.03)',
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: '0.85rem', fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {s.customer_name || s.ticket_id || 'Malformed QR'}
                    </div>
                    <div className="muted mono" style={{ fontSize: '0.72rem' }}>
                      {s.ticket_id || s.reason_code} · by {s.scanned_by_name}
                    </div>
                  </div>
                  <span
                    className={`badge ${
                      s.result === 'VALID' ? 'badge-valid' : s.result === 'DUPLICATE' ? 'badge-dup' : 'badge-invalid'
                    }`}
                  >
                    {s.result}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Last Import Info */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Database size={18} /> Register &amp; System Status
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onNavigate('backup')}>
              Backup
            </button>
          </div>
          {data.lastImport ? (
            <div className="stack-sm" style={{ fontSize: '0.88rem' }}>
              <div className="row-between">
                <span className="muted">Last Excel File</span>
                <strong className="mono" style={{ fontSize: '0.8rem' }}>{data.lastImport.filename}</strong>
              </div>
              <div className="row-between">
                <span className="muted">Imported At</span>
                <span>{formatDateTimeIST(data.lastImport.created_at)}</span>
              </div>
              <div className="row-between">
                <span className="muted">Imported By</span>
                <span>{data.lastImport.imported_by_name}</span>
              </div>
              <div className="row-between">
                <span className="muted">Added / Updated / Preserved Check-ins</span>
                <span>
                  <span className="text-valid">+{data.lastImport.inserted_count}</span> /{' '}
                  <span className="text-gold">{data.lastImport.updated_count}</span> /{' '}
                  <strong style={{ color: '#ddd6fe' }}>{data.lastImport.preserved_checkins_count}</strong>
                </span>
              </div>
            </div>
          ) : (
            <div className="empty-state" style={{ padding: 20 }}>
              No Excel register imported yet.
              <div style={{ marginTop: 12 }}>
                <button type="button" className="btn btn-gold btn-sm" onClick={() => onNavigate('import')}>
                  <Upload size={15} /> Import Excel Workbook
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
