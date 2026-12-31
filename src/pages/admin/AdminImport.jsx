import { useEffect, useState } from 'react';
import { Upload, FileSpreadsheet, CheckCircle2, AlertTriangle, ShieldCheck, Download } from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../../api.js';
import { formatDateTimeIST } from '../../utils/format.js';

export default function AdminImport() {
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const [resultMsg, setResultMsg] = useState('');
  const [batches, setBatches] = useState([]);

  useEffect(() => {
    loadBatches();
  }, []);

  async function loadBatches() {
    try {
      const data = await apiRequest('/api/admin/import/batches');
      setBatches(data.batches || []);
    } catch {
      // silent
    }
  }

  async function handlePreview(selectedFile) {
    const f = selectedFile || file;
    if (!f) return;
    setLoading(true);
    setError('');
    setResultMsg('');
    setPreview(null);
    try {
      const form = new FormData();
      form.append('file', f);
      const data = await apiRequest('/api/admin/import/preview', {
        method: 'POST',
        body: form,
      });
      setPreview(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleRemap(nextSheet, nextMapping) {
    if (!preview) return;
    setLoading(true);
    setError('');
    try {
      const data = await apiRequest('/api/admin/import/remap', {
        method: 'POST',
        body: {
          previewToken: preview.previewToken,
          sheetName: nextSheet || preview.sheetName,
          mapping: nextMapping || preview.mapping,
        },
      });
      setPreview(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleConfirm() {
    if (!preview) return;
    setConfirming(true);
    setError('');
    try {
      const data = await apiRequest('/api/admin/import/confirm', {
        method: 'POST',
        body: { previewToken: preview.previewToken, notes },
      });
      setResultMsg(data.message);
      setPreview(null);
      setFile(null);
      setNotes('');
      loadBatches();
    } catch (err) {
      setError(err.message);
    } finally {
      setConfirming(false);
    }
  }

  return (
    <div className="stack">
      <div className="row-between">
        <div>
          <h2 style={{ fontSize: '1.35rem', fontWeight: 800, color: '#f4d67a' }}>
            Import Excel Ticket Register
          </h2>
          <div className="muted">
            Supports .xlsx and .xls workbooks · Safe re-imports never overwrite existing check-in records.
          </div>
        </div>
        <button
          type="button"
          className="btn btn-outline btn-sm"
          onClick={() => downloadProtectedFile('/api/admin/export/template', 'Karuna_Celebration_2027_Template.xlsx')}
        >
          <Download size={15} /> Download Blank Template
        </button>
      </div>

      {resultMsg && (
        <div className="notice-banner ok">
          <CheckCircle2 size={19} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>{resultMsg}</div>
        </div>
      )}

      {error && (
        <div className="notice-banner error">
          <AlertTriangle size={19} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>{error}</div>
        </div>
      )}

      {/* Upload Box */}
      <div className="card card-gold">
        <div className="row-between" style={{ alignItems: 'flex-end' }}>
          <div className="field" style={{ flex: 1, minWidth: 260 }}>
            <label>Choose Excel Workbook (.xlsx / .xls)</label>
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              className="input"
              onChange={(e) => {
                const f = e.target.files?.[0] || null;
                setFile(f);
                if (f) handlePreview(f);
              }}
            />
          </div>
          <button
            type="button"
            className="btn btn-gold"
            onClick={() => handlePreview()}
            disabled={!file || loading}
          >
            <Upload size={17} /> {loading ? 'Analyzing...' : 'Preview & Validate'}
          </button>
        </div>
        <div className="muted" style={{ marginTop: 10, fontSize: '0.78rem', lineHeight: 1.5 }}>
          Auto-detects both standard columns (<code>Ticket ID</code>, <code>UTR Number</code>, <code>Unit Price</code>, <code>Total Amount</code>, <code>Check-in Status</code>, <code>Check-in Time</code>) and the Karuna template columns (<code>Ticket ID(s)</code>, <code>UTR / Transaction ID</code>, <code>Unit Price (INR)</code>, <code>Total Amount (INR)</code>, <code>Verification Date</code>). Multiple Ticket IDs in a single cell are automatically split into individual passes.
        </div>
      </div>

      {/* Preview & Validation Report */}
      {preview && (
        <div className="stack">
          <div className="card card-gold">
            <div className="card-header">
              <div className="card-title">
                <FileSpreadsheet size={19} /> Import Preview: {preview.filename}
              </div>
              <div className="row">
                {preview.sheetNames.length > 1 && (
                  <select
                    className="select"
                    style={{ width: 'auto' }}
                    value={preview.sheetName}
                    onChange={(e) => handleRemap(e.target.value, null)}
                  >
                    {preview.sheetNames.map((name) => (
                      <option key={name} value={name}>
                        Sheet: {name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>

            <div className="stats-grid" style={{ marginBottom: 16 }}>
              <div className="stat-card">
                <div className="stat-label">Parsed Tickets</div>
                <div className="stat-value">{preview.summary.totalParsedTickets}</div>
              </div>
              <div className="stat-card valid">
                <div className="stat-label">New to Add</div>
                <div className="stat-value text-valid">{preview.summary.newTickets}</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Metadata Updates</div>
                <div className="stat-value text-gold">{preview.summary.updatedTickets}</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Unchanged</div>
                <div className="stat-value">{preview.summary.unchangedTickets}</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Check-ins Protected</div>
                <div className="stat-value" style={{ color: '#ddd6fe' }}>
                  {preview.summary.preservedCheckins}
                </div>
              </div>
              <div className="stat-card danger">
                <div className="stat-label">Skipped / Duplicate Rows</div>
                <div className="stat-value text-danger">
                  {preview.summary.skippedRows + preview.summary.duplicatesInFile}
                </div>
              </div>
            </div>

            {preview.summary.preservedCheckins > 0 && (
              <div className="notice-banner ok" style={{ marginBottom: 14 }}>
                <ShieldCheck size={19} style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                  <strong>{preview.summary.preservedCheckins} existing check-in record(s) are strictly protected.</strong> Importing this file will NEVER reset or overwrite their check-in status, timestamp, or verifying staff member.
                </div>
              </div>
            )}

            {/* Column Mapper */}
            <details style={{ marginBottom: 16 }}>
              <summary style={{ cursor: 'pointer', fontWeight: 700, color: '#f4d67a', fontSize: '0.88rem' }}>
                Review / Adjust Column Mapping (Detected Header Row #{preview.headerRowIndex})
              </summary>
              <div className="grid-3" style={{ marginTop: 12 }}>
                {preview.availableFields.map((field) => (
                  <div key={field.key} className="field">
                    <label>{field.label}</label>
                    <select
                      className="select"
                      value={preview.mapping[field.key] || ''}
                      onChange={(e) => {
                        const next = { ...preview.mapping, [field.key]: e.target.value };
                        handleRemap(preview.sheetName, next);
                      }}
                    >
                      <option value="">— Not Mapped —</option>
                      {preview.headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </details>

            {/* Row errors / duplicates */}
            {(preview.rowErrors.length > 0 || preview.duplicateIdsInFile.length > 0) && (
              <div className="notice-banner" style={{ marginBottom: 14, flexDirection: 'column', gap: 6 }}>
                <strong>Validation Issues Found in File:</strong>
                {preview.rowErrors.slice(0, 10).map((err, i) => (
                  <div key={i} style={{ fontSize: '0.8rem' }}>
                    Row {err.rowNumber}: {err.reason} ({err.customerName || err.bookingRef || 'blank'})
                  </div>
                ))}
                {preview.duplicateIdsInFile.slice(0, 10).map((dup, i) => (
                  <div key={`d-${i}`} style={{ fontSize: '0.8rem' }}>
                    Row {dup.rowNumber}: Duplicate Ticket ID <span className="mono">{dup.ticketId}</span> inside Excel file (ignored duplicate row).
                  </div>
                ))}
              </div>
            )}

            {/* Sample New Rows */}
            {preview.sampleNew.length > 0 && (
              <div style={{ marginBottom: 16 }}>
                <div style={{ fontWeight: 700, fontSize: '0.9rem', marginBottom: 8 }}>
                  Sample New Tickets to Import (showing {preview.sampleNew.length} of {preview.summary.newTickets})
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Row</th>
                        <th>Ticket ID</th>
                        <th>Booking Ref</th>
                        <th>Customer</th>
                        <th>Category</th>
                        <th>Payment</th>
                        <th>Booking Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.sampleNew.map((r) => (
                        <tr key={r.ticketId}>
                          <td>{r.rowNumber}</td>
                          <td className="mono">{r.ticketId}</td>
                          <td className="mono">{r.bookingRef || '—'}</td>
                          <td>{r.customerName || '—'}</td>
                          <td>{r.category || '—'}</td>
                          <td>{r.paymentStatus || '—'}</td>
                          <td>{r.bookingStatus || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Sample Metadata Updates */}
            {preview.sampleUpdates.length > 0 && (
              <div style={{ marginBottom: 16 }}>
                <div style={{ fontWeight: 700, fontSize: '0.9rem', marginBottom: 8 }}>
                  Existing Tickets with Metadata Changes ({preview.summary.updatedTickets})
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Ticket ID</th>
                        <th>Customer</th>
                        <th>Check-in Protected?</th>
                        <th>Changed Fields</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.sampleUpdates.map((u) => (
                        <tr key={u.ticketId}>
                          <td className="mono">{u.ticketId}</td>
                          <td>{u.customerName || '—'}</td>
                          <td>
                            {u.isCheckedIn ? (
                              <span className="badge badge-purple">YES · Protected</span>
                            ) : (
                              <span className="badge badge-neutral">Not Checked In</span>
                            )}
                          </td>
                          <td style={{ fontSize: '0.78rem' }}>
                            {u.changedFields.map((c) => `${c.field}: "${c.from}" → "${c.to}"`).join(', ')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="field" style={{ marginBottom: 14 }}>
              <label>Optional Import Note (logged in audit trail)</label>
              <input
                className="input"
                placeholder="e.g. Final confirmed register from evening batch"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>

            <div className="row">
              <button
                type="button"
                className="btn btn-success btn-lg"
                onClick={handleConfirm}
                disabled={confirming || preview.summary.totalParsedTickets === 0}
              >
                <CheckCircle2 size={20} />
                {confirming ? 'Importing into Database...' : `Confirm & Import ${preview.summary.totalParsedTickets} Ticket(s)`}
              </button>
              <button type="button" className="btn btn-ghost btn-lg" onClick={() => setPreview(null)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Import History */}
      <div className="card">
        <div className="card-header">
          <div className="card-title">Previous Import Batches</div>
        </div>
        {batches.length === 0 ? (
          <div className="empty-state" style={{ padding: 20 }}>No imports completed yet.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Date (IST)</th>
                  <th>File</th>
                  <th>Sheet</th>
                  <th>New</th>
                  <th>Updated</th>
                  <th>Unchanged</th>
                  <th>Check-ins Preserved</th>
                  <th>Imported By</th>
                </tr>
              </thead>
              <tbody>
                {batches.map((b) => (
                  <tr key={b.id}>
                    <td style={{ whiteSpace: 'nowrap', fontSize: '0.78rem' }}>{formatDateTimeIST(b.created_at)}</td>
                    <td className="mono" style={{ fontSize: '0.8rem' }}>{b.filename}</td>
                    <td>{b.sheet_name}</td>
                    <td className="text-valid">+{b.inserted_count}</td>
                    <td className="text-gold">{b.updated_count}</td>
                    <td>{b.unchanged_count}</td>
                    <td style={{ color: '#ddd6fe', fontWeight: 700 }}>{b.preserved_checkins_count}</td>
                    <td>{b.imported_by_name}</td>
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
