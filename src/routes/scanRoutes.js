import { Router } from 'express';
import { getDb } from '../db.js';
import { requireAuth } from '../auth.js';
import { verifyAndCheckIn, evaluateTicketEligibility } from '../services/verifyService.js';
import { getSignatureConfigStatus } from '../qr.js';
import { normalizeCategory } from '../config.js';

const router = Router();
router.use(requireAuth);

/**
 * POST /api/scan
 * Atomically verifies a QR payload or manual Ticket ID and records first check-in.
 */
router.post('/', async (req, res) => {
  try {
    const rawPayload = String(req.body?.payload || '').trim();
    const inputSource = ['qr_scan', 'manual_entry', 'qr_image'].includes(req.body?.source)
      ? req.body.source
      : 'qr_scan';

    if (!rawPayload) {
      return res.status(400).json({ error: 'QR payload or Ticket ID is required.' });
    }

    const db = getDb();
    const result = await verifyAndCheckIn(db, {
      rawPayload,
      inputSource,
      staffUser: req.user,
    });

    return res.json(result);
  } catch (err) {
    console.error('Scan verification error:', err);
    return res.status(500).json({ error: 'Failed to process scan. Please try again.' });
  }
});

/**
 * GET /api/scan/signature-status
 * Safe metadata only (never exposes signing secret).
 */
router.get('/signature-status', (_req, res) => {
  res.json(getSignatureConfigStatus());
});

/**
 * GET /api/scan/search?q=...
 * Read-only search for Staff & Admin (does NOT check in the ticket!).
 */
router.get('/search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (!q || q.length < 2) {
      return res.json({ tickets: [] });
    }

    // If someone pasted a full QR token, extract ticket_id segment
    let searchTerm = q;
    if (q.includes(':')) {
      const parts = q.split(':');
      if (parts.length === 5) searchTerm = parts[2].trim();
    }

    const like = `%${searchTerm.toLowerCase()}%`;
    const db = getDb();
    const rows = await db.all(
      `SELECT t.ticket_id, t.booking_ref, t.booking_date, t.customer_name, t.mobile_number,
              t.ticket_category, t.category_key, t.quantity, t.pass_number, t.total_passes,
              t.payment_status, t.booking_status, t.is_revoked,
              t.checked_in, t.checked_in_at, t.checked_in_by_name,
              c.checked_in_at AS durable_checkin_at, c.checked_in_by_name AS durable_checkin_by
       FROM tickets t
       LEFT JOIN checkins c ON c.ticket_id = t.ticket_id
       WHERE LOWER(t.ticket_id) LIKE ?
          OR LOWER(t.booking_ref) LIKE ?
          OR LOWER(t.customer_name) LIKE ?
          OR LOWER(t.mobile_number) LIKE ?
       ORDER BY t.ticket_id ASC
       LIMIT 30`,
      [like, like, like, like]
    );

    const tickets = rows.map((r) => {
      const cat = normalizeCategory(r.ticket_category || r.category_key);
      const eligibility = evaluateTicketEligibility(r);
      const checkedIn = Number(r.checked_in) === 1 || Boolean(r.durable_checkin_at);
      return {
        ticketId: r.ticket_id,
        bookingRef: r.booking_ref,
        bookingDate: r.booking_date,
        customerName: r.customer_name,
        mobileNumber: r.mobile_number,
        ticketCategory: r.ticket_category || cat.label,
        categoryKey: r.category_key || cat.key,
        categoryDisplay: cat.display || r.ticket_category,
        quantity: r.quantity,
        passNumber: r.pass_number || 1,
        totalPasses: r.total_passes || 1,
        paymentStatus: r.payment_status,
        bookingStatus: r.booking_status,
        isRevoked: Number(r.is_revoked) === 1,
        eligible: eligibility.eligible,
        eligibilityReason: eligibility.reason,
        checkedIn,
        checkedInAt: r.durable_checkin_at || r.checked_in_at || null,
        checkedInBy: r.durable_checkin_by || r.checked_in_by_name || null,
      };
    });

    return res.json({ tickets });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/scan/my-history
 * Staff personal scan history (scoped strictly to current user).
 */
router.get('/my-history', async (req, res) => {
  try {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 100)));
    const resultFilter = String(req.query.result || '').toUpperCase();
    const db = getDb();

    const params = [req.user.id];
    let where = 'WHERE scanned_by_user_id = ?';
    if (['VALID', 'DUPLICATE', 'INVALID'].includes(resultFilter)) {
      where += ' AND result = ?';
      params.push(resultFilter);
    }
    params.push(limit);

    const logs = await db.all(
      `SELECT id, ticket_id, booking_ref, customer_name, ticket_category,
              result, reason_code, message, signature_status, input_source,
              previous_checkin_at, previous_checkin_by, scanned_at
       FROM scan_logs
       ${where}
       ORDER BY id DESC
       LIMIT ?`,
      params
    );

    const countsRows = await db.all(
      `SELECT result, COUNT(*) AS cnt
       FROM scan_logs
       WHERE scanned_by_user_id = ?
       GROUP BY result`,
      [req.user.id]
    );
    const counts = { VALID: 0, DUPLICATE: 0, INVALID: 0 };
    for (const r of countsRows) {
      counts[r.result] = Number(r.cnt || 0);
    }

    return res.json({ logs, counts });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

export default router;
