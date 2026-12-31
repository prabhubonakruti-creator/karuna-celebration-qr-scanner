import { useEffect, useState } from 'react';
import { Volume2, VolumeX, Search, ShieldAlert, CheckCircle2, AlertTriangle, XCircle } from 'lucide-react';
import { apiRequest } from '../api.js';
import QrScanner from '../components/QrScanner.jsx';
import ResultOverlay from '../components/ResultOverlay.jsx';
import { playResultFeedback } from '../utils/sound.js';
import { formatTimeIST } from '../utils/format.js';

export default function ScannerPage({ signatureStatus, pendingManualPayload, onClearPendingPayload }) {
  const [manualInput, setManualInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [scanResult, setScanResult] = useState(null);
  const [lastPayload, setLastPayload] = useState({ text: '', source: 'qr_scan' });
  const [muted, setMuted] = useState(false);
  const [recent, setRecent] = useState([]);
  const [apiError, setApiError] = useState('');

  useEffect(() => {
    loadMyRecent();
  }, []);

  useEffect(() => {
    if (pendingManualPayload) {
      handleVerify(pendingManualPayload, 'manual_entry');
      onClearPendingPayload?.();
    }
  }, [pendingManualPayload]);

  async function loadMyRecent() {
    try {
      const data = await apiRequest('/api/scan/my-history?limit=6');
      setRecent(data.logs || []);
    } catch {
      // silent
    }
  }

  async function handleVerify(rawText, source = 'qr_scan') {
    const payload = String(rawText || '').trim();
    if (!payload) return;
    setBusy(true);
    setApiError('');
    setLastPayload({ text: payload, source });
    try {
      const res = await apiRequest('/api/scan', {
        method: 'POST',
        body: { payload, source },
      });
      setScanResult(res);
      playResultFeedback(res.result, muted);
      if (source === 'manual_entry') setManualInput('');
      loadMyRecent();
    } catch (err) {
      setApiError(err.message || 'Verification failed. Check network connection.');
    } finally {
      setBusy(false);
    }
  }

  function handleManualSubmit(e) {
    e.preventDefault();
    if (!manualInput.trim()) return;
    handleVerify(manualInput.trim(), manualInput.includes(':') ? 'qr_scan' : 'manual_entry');
  }

  return (
    <div className="scanner-layout">
      <div className="row-between">
        <div>
          <h2 style={{ fontSize: '1.35rem', fontWeight: 800, color: '#f4d67a' }}>
            Gate QR Ticket Scanner
          </h2>
          <div className="muted">
            Instant validation with atomic single-entry protection
          </div>
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => setMuted((m) => !m)}
          title={muted ? 'Unmute scan sound' : 'Mute scan sound'}
        >
          {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
          {muted ? 'Muted' : 'Sound On'}
        </button>
      </div>

      {signatureStatus && !signatureStatus.configured && (
        <div className="notice-banner">
          <ShieldAlert size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            <strong>Register Match Mode:</strong> Original QR signing secret is not configured on this server. Valid 5-part <span className="mono">KC27:KC2027:...</span> QR payloads are verified against the imported Excel register (and stored exact tokens when available), clearly distinguished from cryptographic authenticity verification.
          </div>
        </div>
      )}

      {apiError && (
        <div className="notice-banner error">{apiError}</div>
      )}

      <div className="card card-gold">
        <QrScanner onDecode={handleVerify} disabled={busy} />
      </div>

      <div className="card">
        <div className="card-title" style={{ marginBottom: 10, fontSize: '0.98rem' }}>
          <Search size={18} /> Manual Ticket ID / QR Payload Check-in
        </div>
        <form onSubmit={handleManualSubmit} className="row" style={{ flexWrap: 'nowrap' }}>
          <input
            className="input mono"
            placeholder="KC27-0019-01-9AC2 or paste full QR payload"
            value={manualInput}
            onChange={(e) => setManualInput(e.target.value)}
            disabled={busy}
          />
          <button type="submit" className="btn btn-purple" disabled={busy || !manualInput.trim()}>
            {busy ? 'Checking...' : 'Verify'}
          </button>
        </form>
        <div className="muted" style={{ marginTop: 8, fontSize: '0.76rem' }}>
          Supports individual pass Ticket IDs for Stag Entry (₹399), Couple Entry (₹699), and Family Group (5) (₹1,799).
        </div>
      </div>

      {recent.length > 0 && (
        <div className="card">
          <div className="card-title" style={{ marginBottom: 10, fontSize: '0.95rem' }}>
            Your Latest Scans
          </div>
          <div className="stack-sm">
            {recent.map((log) => (
              <div
                key={log.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  padding: '9px 12px',
                  borderRadius: 10,
                  background: 'rgba(255,255,255,0.03)',
                  border: '1px solid rgba(255,255,255,0.06)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  {log.result === 'VALID' && <CheckCircle2 size={18} color="#10b981" />}
                  {log.result === 'DUPLICATE' && <AlertTriangle size={18} color="#ef4444" />}
                  {log.result === 'INVALID' && <XCircle size={18} color="#f43f5e" />}
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: '0.86rem', fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {log.customer_name || log.ticket_id || 'Unknown QR'}
                    </div>
                    <div className="muted mono" style={{ fontSize: '0.73rem' }}>
                      {log.ticket_id || log.reason_code}
                    </div>
                  </div>
                </div>
                <div style={{ textAlign: 'right', flexShrink: 0 }}>
                  <span
                    className={`badge ${
                      log.result === 'VALID' ? 'badge-valid' : log.result === 'DUPLICATE' ? 'badge-dup' : 'badge-invalid'
                    }`}
                  >
                    {log.result}
                  </span>
                  <div className="muted" style={{ fontSize: '0.7rem', marginTop: 2 }}>
                    {formatTimeIST(log.scanned_at)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <ResultOverlay
        scanResult={scanResult}
        onNext={() => setScanResult(null)}
        onRescanSame={
          lastPayload.text
            ? () => handleVerify(lastPayload.text, lastPayload.source)
            : null
        }
      />
    </div>
  );
}
