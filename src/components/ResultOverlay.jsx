import { CheckCircle2, AlertTriangle, XCircle, RotateCcw } from 'lucide-react';
import { formatCategoryLabel, formatDateIST, formatTimeIST } from '../utils/format.js';
import SignatureBadge from './SignatureBadge.jsx';

export default function ResultOverlay({ scanResult, onNext, onRescanSame }) {
  if (!scanResult) return null;

  const { result, headline, message, ticket, previousCheckin, signature } = scanResult;
  const isValid = result === 'VALID';
  const isDup = result === 'DUPLICATE';

  return (
    <div className={`result-overlay ${result}`} role="alertdialog" aria-live="assertive">
      <div className="result-card">
        <div className="result-icon-ring">
          {isValid && <CheckCircle2 size={46} color="#fff" strokeWidth={2.5} />}
          {isDup && <AlertTriangle size={46} color="#fff" strokeWidth={2.5} />}
          {!isValid && !isDup && <XCircle size={46} color="#fff" strokeWidth={2.5} />}
        </div>

        <div className="result-headline">{headline}</div>
        <div className="result-sub">{message}</div>

        <div style={{ marginTop: 12, display: 'flex', justifyContent: 'center' }}>
          <SignatureBadge signature={signature} />
        </div>

        {isValid && ticket && (
          <div className="result-details">
            <div>
              <div className="result-detail-label">Customer Name</div>
              <div className="result-detail-value">{ticket.customerName || '—'}</div>
            </div>
            <div>
              <div className="result-detail-label">Ticket ID</div>
              <div className="result-detail-value mono">{ticket.ticketId}</div>
            </div>
            <div>
              <div className="result-detail-label">Booking Reference</div>
              <div className="result-detail-value mono">{ticket.bookingRef || '—'}</div>
            </div>
            <div>
              <div className="result-detail-label">Ticket Category</div>
              <div className="result-detail-value">
                {formatCategoryLabel(ticket.categoryKey, ticket.ticketCategory)}
              </div>
            </div>
            <div>
              <div className="result-detail-label">Pass / Quantity</div>
              <div className="result-detail-value">
                Pass {ticket.passNumber || 1} of {ticket.totalPasses || 1}
                {ticket.quantity > 1 ? ` (Qty: ${ticket.quantity})` : ''}
              </div>
            </div>
            <div>
              <div className="result-detail-label">Payment Status</div>
              <div className="result-detail-value">{ticket.paymentStatus || 'Verified'}</div>
            </div>
            <div>
              <div className="result-detail-label">First Check-in Date</div>
              <div className="result-detail-value">{formatDateIST(ticket.checkedInAt)}</div>
            </div>
            <div>
              <div className="result-detail-label">First Check-in Time</div>
              <div className="result-detail-value">{formatTimeIST(ticket.checkedInAt)}</div>
            </div>
          </div>
        )}

        {isDup && ticket && (
          <div className="result-details">
            <div>
              <div className="result-detail-label">Customer Name</div>
              <div className="result-detail-value">{ticket.customerName || '—'}</div>
            </div>
            <div>
              <div className="result-detail-label">Ticket ID</div>
              <div className="result-detail-value mono">{ticket.ticketId}</div>
            </div>
            <div>
              <div className="result-detail-label">Previous Check-in Date</div>
              <div className="result-detail-value">
                {formatDateIST(previousCheckin?.checkedInAt || ticket.checkedInAt)}
              </div>
            </div>
            <div>
              <div className="result-detail-label">Previous Check-in Time</div>
              <div className="result-detail-value">
                {formatTimeIST(previousCheckin?.checkedInAt || ticket.checkedInAt)}
              </div>
            </div>
            <div>
              <div className="result-detail-label">Previous Staff Member</div>
              <div className="result-detail-value">
                {previousCheckin?.checkedInBy || ticket.checkedInBy || '—'}
              </div>
            </div>
            <div>
              <div className="result-detail-label">Duplicate Attempts</div>
              <div className="result-detail-value">
                #{previousCheckin?.duplicateAttempts || 1}
              </div>
            </div>
            <div style={{ gridColumn: '1 / -1' }}>
              <div className="result-detail-label">Category &amp; Booking Ref</div>
              <div className="result-detail-value">
                {formatCategoryLabel(ticket.categoryKey, ticket.ticketCategory)} ·{' '}
                <span className="mono">{ticket.bookingRef || '—'}</span>
              </div>
            </div>
          </div>
        )}

        {!isValid && !isDup && (
          <div className="result-details">
            <div>
              <div className="result-detail-label">Rejection Reason</div>
              <div className="result-detail-value">{message}</div>
            </div>
            <div>
              <div className="result-detail-label">Ticket ID</div>
              <div className="result-detail-value mono">{ticket?.ticketId || 'N/A'}</div>
            </div>
            {ticket?.customerName && (
              <div>
                <div className="result-detail-label">Customer Name</div>
                <div className="result-detail-value">{ticket.customerName}</div>
              </div>
            )}
            {ticket?.paymentStatus && (
              <div>
                <div className="result-detail-label">Payment / Booking</div>
                <div className="result-detail-value">
                  {ticket.paymentStatus || '—'} / {ticket.bookingStatus || '—'}
                </div>
              </div>
            )}
          </div>
        )}

        {signature?.status === 'UNVERIFIED_NO_SECRET' && (
          <div
            style={{
              marginTop: 12,
              fontSize: '0.76rem',
              color: 'rgba(255,255,255,0.82)',
              lineHeight: 1.35,
            }}
          >
            Note: Verified via Excel register match &amp; 5-part KC27 QR structure. Cryptographic signature verification is not configured on this server.
          </div>
        )}

        <div className="result-actions">
          <button type="button" className="result-btn-primary" onClick={onNext}>
            Scan Next Ticket
          </button>
          {onRescanSame && (
            <button
              type="button"
              className="result-btn-secondary"
              onClick={onRescanSame}
              title="Re-test the exact same QR code"
            >
              <RotateCcw size={16} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
              Re-check
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
