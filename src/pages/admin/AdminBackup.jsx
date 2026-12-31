import { useState } from 'react';
import { Download, Upload, Database, ShieldAlert, ShieldCheck, CheckCircle2 } from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../../api.js';

export default function AdminBackup({ signatureStatus }) {
  const [restoreFile, setRestoreFile] = useState(null);
  const [mode, setMode] = useState('merge_preserve_checkins');
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  async function handleRestore(e) {
    e.preventDefault();
    if (!restoreFile) return;
    if (
      mode === 'replace' &&
      !window.confirm('Full replace will overwrite tickets, check-ins, and scan logs with the backup file. Continue?')
    ) {
      return;
    }
    setLoading(true);
    setErr('');
    setMsg('');
    try {
      const form = new FormData();
      form.append('file', restoreFile);
      form.append('mode', mode);
      const res = await apiRequest('/api/admin/backup/restore', {
        method: 'POST',
        body: form,
      });
      setMsg(res.message);
      setRestoreFile(null);
    } catch (error) {
      setErr(error.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="stack" style={{ maxWidth: 920 }}>
      <div>
        <h2 style={{ fontSize: '1.35rem', fontWeight: 800, color: '#f4d67a' }}>
          Database Backup, Restore &amp; Security
        </h2>
        <div className="muted">Protect event check-in records and verify QR signature configuration</div>
      </div>

      {msg && (
        <div className="notice-banner ok">
          <CheckCircle2 size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>{msg}</div>
        </div>
      )}
      {err && <div className="notice-banner error">{err}</div>}

      <div className="card card-gold">
        <div className="card-header">
          <div className="card-title"><Database size={18} /> Export Persistent Backup</div>
        </div>
        <p className="muted" style={{ marginBottom: 14 }}>
          Download a complete snapshot of all registered tickets, durable check-in records, scan history, import batches, and audit logs. Works with both local SQLite WAL and managed PostgreSQL.
        </p>
        <div className="row">
          <button
            type="button"
            className="btn btn-gold"
            onClick={() => downloadProtectedFile('/api/admin/backup/download', 'karuna-scanner-backup.json')}
          >
            <Download size={17} /> Download Full JSON Backup
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() =>
              downloadProtectedFile('/api/admin/backup/sqlite-file', 'karuna_scanner.db').catch((e) => setErr(e.message))
            }
          >
            <Download size={17} /> Download Raw SQLite File
          </button>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div className="card-title"><Upload size={18} /> Restore from JSON Backup</div>
        </div>
        <form onSubmit={handleRestore} className="stack-sm">
          <div className="field">
            <label>Backup JSON File</label>
            <input
              type="file"
              accept=".json"
              className="input"
              onChange={(e) => setRestoreFile(e.target.files?.[0] || null)}
            />
          </div>
          <div className="field">
            <label>Restore Strategy</label>
            <select className="select" value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="merge_preserve_checkins">Safe Merge (Add missing tickets &amp; preserve existing check-ins)</option>
              <option value="replace">Full Replace (Overwrite all tickets, check-ins, and scan logs)</option>
            </select>
          </div>
          <div>
            <button type="submit" className="btn btn-purple" disabled={!restoreFile || loading}>
              <Upload size={16} /> {loading ? 'Restoring...' : 'Restore Backup'}
            </button>
          </div>
        </form>
      </div>

      <div className="card">
        <div className="card-header">
          <div className="card-title">
            {signatureStatus?.configured ? <ShieldCheck size={18} color="#10b981" /> : <ShieldAlert size={18} color="#f59e0b" />}
            QR Cryptographic Signature Verification Status
          </div>
        </div>
        <div className={`notice-banner ${signatureStatus?.configured ? 'ok' : ''}`}>
          <div>
            <strong>{signatureStatus?.label || 'Checking...'}</strong>
            {signatureStatus?.limitationNote && (
              <div style={{ marginTop: 6, fontSize: '0.82rem' }}>{signatureStatus.limitationNote}</div>
            )}
            <div style={{ marginTop: 8, fontSize: '0.8rem', opacity: 0.9 }}>
              Observed existing QR structure: <span className="mono">KC27:KC2027:&lt;TICKET_ID&gt;:&lt;12-HEX-NONCE&gt;:&lt;20-HEX-SIG&gt;</span>. Signing secrets are strictly server-side environment variables (<code>QR_SIGNING_SECRET</code> &amp; <code>QR_SIGNATURE_MODE</code>) and are never sent to the browser.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
