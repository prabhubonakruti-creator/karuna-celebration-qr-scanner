import { useState } from 'react';
import { Search, CheckCircle2, Clock, Ban, QrCode } from 'lucide-react';
import { apiRequest } from '../api.js';
import { formatCategoryLabel, formatDateTimeIST } from '../utils/format.js';

export default function SearchPage({ onSendToScanner }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSearch(e) {
    e.preventDefault();
    const q = query.trim();
    if (q.length < 2) return;
    setLoading(true);
    setError('');
    try {
      const data = await apiRequest(`/api/scan/search?q=${encodeURIComponent(q)}`);
      setResults(data.tickets || []);
      setSearched(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="stack" style={{ maxWidth: 960, margin: '0 auto' }}>
      <div>
        <h2 style={{ fontSize: '1.3rem', fontWeight: 800, color: '#f4d67a' }}>
          Search Ticket Register
        </h2>
        <div className="muted">
          Read-only lookup by Ticket ID, Booking Reference, Customer Name, or Mobile Number.
        </div>
      </div>

      <form onSubmit={handleSearch} className="card card-gold row" style={{ flexWrap: 'nowrap' }}>
        <input
          className="input"
          placeholder="Search e.g. KC27-0019-01-9AC2, name, mobile, or booking ref..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button type="submit" className="btn btn-gold" disabled={loading || query.trim().length < 2}>
          <Search size={18} /> {loading ? 'Searching...' : 'Search'}
        </button>
      </form>

      {error && <div className="notice-banner error">{error}</div>}

      {searched && results.length === 0 && (
        <div className="card empty-state">
          No matching ticket found in the register for &ldquo;{query}&rdquo;.
        </div>
      )}

      {results.length > 0 && (
        <div className="stack-sm">
          {results.map((t) => (
            <div key={t.ticketId} className="card" style={{ padding: 16 }}>
              <div className="row-between">
                <div>
                  <div style={{ fontWeight: 800, fontSize: '1.05rem' }}>{t.customerName || 'Unnamed Holder'}</div>
                  <div className="mono muted" style={{ marginTop: 2 }}>
                    {t.ticketId} · Ref: {t.bookingRef || '—'}
                  </div>
                </div>
                <div className="row">
                  {t.checkedIn ? (
                    <span className="badge badge-dup">
                      <CheckCircle2 size={13} /> Used / Checked In
                    </span>
                  ) : !t.eligible ? (
                    <span className="badge badge-invalid">
                      <Ban size={13} /> Not Eligible
                    </span>
                  ) : (
                    <span className="badge badge-valid">
                      <Clock size={13} /> Ready for Entry
                    </span>
                  )}
                </div>
              </div>

              <div className="grid-3" style={{ marginTop: 12, fontSize: '0.84rem' }}>
                <div>
                  <div className="muted" style={{ fontSize: '0.72rem' }}>CATEGORY</div>
                  <div>{formatCategoryLabel(t.categoryKey, t.ticketCategory)}</div>
                </div>
                <div>
                  <div className="muted" style={{ fontSize: '0.72rem' }}>PASS / PAYMENT</div>
                  <div>
                    Pass {t.passNumber} of {t.totalPasses} · {t.paymentStatus || '—'}
                  </div>
                </div>
                <div>
                  <div className="muted" style={{ fontSize: '0.72rem' }}>MOBILE</div>
                  <div>{t.mobileNumber || '—'}</div>
                </div>
              </div>

              {t.checkedIn && (
                <div className="notice-banner error" style={{ marginTop: 12, padding: '8px 12px', fontSize: '0.8rem' }}>
                  Already checked in on {formatDateTimeIST(t.checkedInAt)} by <strong>{t.checkedInBy || 'Staff'}</strong>.
                </div>
              )}

              {!t.eligible && t.eligibilityReason && (
                <div className="notice-banner" style={{ marginTop: 12, padding: '8px 12px', fontSize: '0.8rem' }}>
                  {t.eligibilityReason}
                </div>
              )}

              <div style={{ marginTop: 12, display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => onSendToScanner(t.ticketId)}
                >
                  <QrCode size={15} /> {t.checkedIn ? 'Verify Status in Scanner' : 'Open & Check In'}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
