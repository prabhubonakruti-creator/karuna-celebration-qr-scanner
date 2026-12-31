import { config, normalizeCategory } from '../config.js';
import { parseScanInput, verifyQrAuthenticity } from '../qr.js';
import { logAudit } from '../auth.js';

/**
 * Check whether a ticket's payment status, booking status, and revoked flag allow entry.
 */
export function evaluateTicketEligibility(ticket) {
  if (Number(ticket.is_revoked) === 1) {
    return {
      eligible: false,
      reasonCode: 'TICKET_REVOKED',
      reason: 'Ticket has been revoked by an administrator.',
    };
  }

  const bookingStatus = String(ticket.booking_status || '').trim().toLowerCase();
  const paymentStatus = String(ticket.payment_status || '').trim().toLowerCase();

  if (bookingStatus.includes('cancel') || bookingStatus.includes('refund') || bookingStatus.includes('void')) {
    return {
      eligible: false,
      reasonCode: 'TICKET_CANCELLED',
      reason: `Ticket has been cancelled (Booking Status: ${ticket.booking_status}).`,
    };
  }

  if (paymentStatus.includes('refund') || paymentStatus.includes('cancel') || paymentStatus.includes('fail') || paymentStatus.includes('reject')) {
    return {
      eligible: false,
      reasonCode: 'PAYMENT_NOT_ELIGIBLE',
      reason: `Payment is not eligible for entry (Payment Status: ${ticket.payment_status}).`,
    };
  }

  // If payment/booking status explicitly matches a blocked keyword
  if (paymentStatus && config.blockedStatuses.includes(paymentStatus)) {
    return {
      eligible: false,
      reasonCode: 'PAYMENT_NOT_ELIGIBLE',
      reason: `Payment status "${ticket.payment_status}" is not eligible for entry.`,
    };
  }
  if (bookingStatus && config.blockedStatuses.includes(bookingStatus)) {
    return {
      eligible: false,
      reasonCode: 'BOOKING_NOT_ELIGIBLE',
      reason: `Booking status "${ticket.booking_status}" is not eligible for entry.`,
    };
  }

  // Positive whitelist check when status values are present
  const paymentOk =
    !paymentStatus ||
    config.eligiblePaymentStatuses.some((ok) => paymentStatus === ok || paymentStatus.includes(ok));
  const bookingOk =
    !bookingStatus ||
    config.eligibleBookingStatuses.some((ok) => bookingStatus === ok || bookingStatus.includes(ok));

  if (!paymentOk) {
    return {
      eligible: false,
      reasonCode: 'PAYMENT_NOT_ELIGIBLE',
      reason: `Payment status "${ticket.payment_status}" is not verified/paid for entry.`,
    };
  }
  if (!bookingOk) {
    return {
      eligible: false,
      reasonCode: 'BOOKING_NOT_ELIGIBLE',
      reason: `Booking status "${ticket.booking_status}" is not confirmed for entry.`,
    };
  }

  return { eligible: true, reasonCode: 'ELIGIBLE', reason: null };
}

function formatTicketPayload(ticket) {
  const cat = normalizeCategory(ticket.ticket_category || ticket.category_key);
  return {
    ticketId: ticket.ticket_id,
    bookingRef: ticket.booking_ref,
    bookingDate: ticket.booking_date,
    customerName: ticket.customer_name,
    mobileNumber: ticket.mobile_number,
    email: ticket.email,
    ticketCategory: ticket.ticket_category || cat.label,
    categoryKey: ticket.category_key || cat.key,
    categoryDisplay: cat.display || ticket.ticket_category,
    quantity: ticket.quantity,
    passNumber: ticket.pass_number || 1,
    totalPasses: ticket.total_passes || 1,
    unitPrice: ticket.unit_price,
    totalAmount: ticket.total_amount,
    paymentMethod: ticket.payment_method,
    paymentStatus: ticket.payment_status,
    bookingStatus: ticket.booking_status,
    verifiedBy: ticket.verified_by,
    notes: ticket.notes,
    isRevoked: Number(ticket.is_revoked) === 1,
    checkedIn: Number(ticket.checked_in) === 1,
    checkedInAt: ticket.checked_in_at || null,
    checkedInBy: ticket.checked_in_by_name || null,
  };
}

/**
 * Atomic, race-condition-proof ticket verification and check-in.
 * Uses a single atomic DB transaction with a PRIMARY KEY constraint on `checkins.ticket_id`
 * so even two simultaneous scans across devices can NEVER both succeed.
 */
export async function verifyAndCheckIn(db, { rawPayload, inputSource = 'qr_scan', staffUser }) {
  const now = new Date().toISOString();
  const parsed = parseScanInput(rawPayload, inputSource);

  // Step 1: Parse / structural validation
  if (!parsed.ok) {
    await db.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO scan_logs (
          ticket_id, booking_ref, customer_name, ticket_category,
          result, reason_code, message, signature_status, input_source,
          raw_payload, scanned_by_user_id, scanned_by_name, scanned_by_role,
          previous_checkin_at, previous_checkin_by, scanned_at
        ) VALUES (?, ?, ?, ?, 'INVALID', ?, ?, 'MALFORMED', ?, ?, ?, ?, ?, NULL, NULL, ?)`,
        [
          null,
          null,
          null,
          null,
          parsed.errorCode,
          parsed.reason,
          inputSource,
          parsed.rawPayload.slice(0, 500),
          staffUser.id,
          staffUser.fullName,
          staffUser.role,
          now,
        ]
      );
      await logAudit(tx, {
        actor: staffUser,
        action: 'SCAN_INVALID',
        entityType: 'scan',
        entityId: null,
        details: { reasonCode: parsed.errorCode, reason: parsed.reason, inputSource },
      });
    });

    return {
      result: 'INVALID',
      headline: 'INVALID TICKET – ENTRY NOT APPROVED',
      reasonCode: parsed.errorCode,
      message: parsed.reason,
      signature: {
        ok: false,
        status: 'MALFORMED',
        badge: 'Malformed QR Payload',
        detail: parsed.reason,
      },
      scannedAt: now,
      scannedBy: staffUser.fullName,
      ticket: null,
    };
  }

  // Step 2: Atomic DB transaction for lookup + signature check + eligibility + check-in insert
  const outcome = await db.transaction(async (tx) => {
    const ticket = await tx.get(
      `SELECT t.*,
              c.checked_in_at AS durable_checkin_at,
              c.checked_in_by_name AS durable_checkin_by,
              c.source AS durable_checkin_source,
              c.signature_status AS durable_sig_status
       FROM tickets t
       LEFT JOIN checkins c ON c.ticket_id = t.ticket_id
       WHERE t.ticket_id = ?`,
      [parsed.ticketId]
    );

    // 2a. Not found in imported register
    if (!ticket) {
      const msg = 'Ticket ID not found in Excel register.';
      await tx.run(
        `INSERT INTO scan_logs (
          ticket_id, booking_ref, customer_name, ticket_category,
          result, reason_code, message, signature_status, input_source,
          raw_payload, scanned_by_user_id, scanned_by_name, scanned_by_role,
          previous_checkin_at, previous_checkin_by, scanned_at
        ) VALUES (?, NULL, NULL, NULL, 'INVALID', 'NOT_FOUND', ?, 'NOT_CHECKED', ?, ?, ?, ?, ?, NULL, NULL, ?)`,
        [
          parsed.ticketId,
          msg,
          inputSource,
          parsed.rawPayload.slice(0, 500),
          staffUser.id,
          staffUser.fullName,
          staffUser.role,
          now,
        ]
      );
      await logAudit(tx, {
        actor: staffUser,
        action: 'SCAN_INVALID',
        entityType: 'ticket',
        entityId: parsed.ticketId,
        details: { reasonCode: 'NOT_FOUND', inputSource },
      });

      return {
        result: 'INVALID',
        headline: 'INVALID TICKET – ENTRY NOT APPROVED',
        reasonCode: 'NOT_FOUND',
        message: msg,
        signature: {
          ok: false,
          status: 'NOT_FOUND',
          badge: 'Not in Register',
          detail: 'No matching Ticket ID exists in the imported Excel register.',
        },
        scannedAt: now,
        scannedBy: staffUser.fullName,
        ticket: { ticketId: parsed.ticketId },
      };
    }

    // 2b. Cryptographic signature / stored token authenticity check
    const sigCheck = verifyQrAuthenticity(parsed, ticket);
    if (!sigCheck.ok) {
      await tx.run(
        `INSERT INTO scan_logs (
          ticket_id, booking_ref, customer_name, ticket_category,
          result, reason_code, message, signature_status, input_source,
          raw_payload, scanned_by_user_id, scanned_by_name, scanned_by_role,
          previous_checkin_at, previous_checkin_by, scanned_at
        ) VALUES (?, ?, ?, ?, 'INVALID', 'SIGNATURE_FAILED', ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)`,
        [
          ticket.ticket_id,
          ticket.booking_ref,
          ticket.customer_name,
          ticket.ticket_category,
          sigCheck.detail,
          sigCheck.status,
          inputSource,
          parsed.rawPayload.slice(0, 500),
          staffUser.id,
          staffUser.fullName,
          staffUser.role,
          now,
        ]
      );
      await logAudit(tx, {
        actor: staffUser,
        action: 'SCAN_INVALID',
        entityType: 'ticket',
        entityId: ticket.ticket_id,
        details: { reasonCode: 'SIGNATURE_FAILED', signatureStatus: sigCheck.status, inputSource },
      });

      return {
        result: 'INVALID',
        headline: 'INVALID TICKET – ENTRY NOT APPROVED',
        reasonCode: 'SIGNATURE_FAILED',
        message: sigCheck.detail,
        signature: sigCheck,
        scannedAt: now,
        scannedBy: staffUser.fullName,
        ticket: formatTicketPayload(ticket),
      };
    }

    // 2c. Payment / Booking / Revoked eligibility check
    const eligibility = evaluateTicketEligibility(ticket);
    if (!eligibility.eligible) {
      await tx.run(
        `INSERT INTO scan_logs (
          ticket_id, booking_ref, customer_name, ticket_category,
          result, reason_code, message, signature_status, input_source,
          raw_payload, scanned_by_user_id, scanned_by_name, scanned_by_role,
          previous_checkin_at, previous_checkin_by, scanned_at
        ) VALUES (?, ?, ?, ?, 'INVALID', ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)`,
        [
          ticket.ticket_id,
          ticket.booking_ref,
          ticket.customer_name,
          ticket.ticket_category,
          eligibility.reasonCode,
          eligibility.reason,
          sigCheck.status,
          inputSource,
          parsed.rawPayload.slice(0, 500),
          staffUser.id,
          staffUser.fullName,
          staffUser.role,
          now,
        ]
      );
      await logAudit(tx, {
        actor: staffUser,
        action: 'SCAN_INVALID',
        entityType: 'ticket',
        entityId: ticket.ticket_id,
        details: { reasonCode: eligibility.reasonCode, reason: eligibility.reason, inputSource },
      });

      return {
        result: 'INVALID',
        headline: 'INVALID TICKET – ENTRY NOT APPROVED',
        reasonCode: eligibility.reasonCode,
        message: eligibility.reason,
        signature: sigCheck,
        scannedAt: now,
        scannedBy: staffUser.fullName,
        ticket: formatTicketPayload(ticket),
      };
    }

    // 2d. Atomic check-in claim via PRIMARY KEY uniqueness on `checkins.ticket_id`
    const insertSql =
      tx.dialect === 'postgres'
        ? `INSERT INTO checkins (ticket_id, booking_ref, checked_in_at, checked_in_by_user_id, checked_in_by_name, source, signature_status, qr_payload)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (ticket_id) DO NOTHING`
        : `INSERT OR IGNORE INTO checkins (ticket_id, booking_ref, checked_in_at, checked_in_by_user_id, checked_in_by_name, source, signature_status, qr_payload)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;

    const claimed = await tx.insertIgnore(insertSql, [
      ticket.ticket_id,
      ticket.booking_ref,
      now,
      staffUser.id,
      staffUser.fullName,
      inputSource,
      sigCheck.status,
      parsed.normalizedToken || parsed.rawPayload.slice(0, 500),
    ]);

    if (!claimed) {
      // Already checked in — fetch exact winning record
      const prev = await tx.get(
        `SELECT checked_in_at, checked_in_by_name FROM checkins WHERE ticket_id = ?`,
        [ticket.ticket_id]
      );
      const prevAt = prev?.checked_in_at || ticket.durable_checkin_at || ticket.checked_in_at;
      const prevBy = prev?.checked_in_by_name || ticket.durable_checkin_by || ticket.checked_in_by_name || 'Unknown Staff';

      const dupMsg = `Ticket was already checked in by ${prevBy}.`;

      await tx.run(
        `INSERT INTO scan_logs (
          ticket_id, booking_ref, customer_name, ticket_category,
          result, reason_code, message, signature_status, input_source,
          raw_payload, scanned_by_user_id, scanned_by_name, scanned_by_role,
          previous_checkin_at, previous_checkin_by, scanned_at
        ) VALUES (?, ?, ?, ?, 'DUPLICATE', 'ALREADY_CHECKED_IN', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          ticket.ticket_id,
          ticket.booking_ref,
          ticket.customer_name,
          ticket.ticket_category,
          dupMsg,
          sigCheck.status,
          inputSource,
          parsed.rawPayload.slice(0, 500),
          staffUser.id,
          staffUser.fullName,
          staffUser.role,
          prevAt,
          prevBy,
          now,
        ]
      );

      await logAudit(tx, {
        actor: staffUser,
        action: 'SCAN_DUPLICATE',
        entityType: 'ticket',
        entityId: ticket.ticket_id,
        details: { previousCheckinAt: prevAt, previousCheckinBy: prevBy, inputSource },
      });

      const dupCountRow = await tx.get(
        `SELECT COUNT(*) AS cnt FROM scan_logs WHERE ticket_id = ? AND result = 'DUPLICATE'`,
        [ticket.ticket_id]
      );

      return {
        result: 'DUPLICATE',
        headline: 'DUPLICATE TICKET – ALREADY USED',
        reasonCode: 'ALREADY_CHECKED_IN',
        message: dupMsg,
        signature: sigCheck,
        scannedAt: now,
        scannedBy: staffUser.fullName,
        previousCheckin: {
          checkedInAt: prevAt,
          checkedInBy: prevBy,
          duplicateAttempts: Number(dupCountRow?.cnt || 1),
        },
        ticket: {
          ...formatTicketPayload(ticket),
          checkedIn: true,
          checkedInAt: prevAt,
          checkedInBy: prevBy,
        },
      };
    }

    // First valid check-in won! Mirror status onto `tickets` inside same atomic transaction
    await tx.run(
      `UPDATE tickets
       SET checked_in = 1,
           checked_in_at = ?,
           checked_in_by_user_id = ?,
           checked_in_by_name = ?,
           updated_at = ?
       WHERE ticket_id = ?`,
      [now, staffUser.id, staffUser.fullName, now, ticket.ticket_id]
    );

    await tx.run(
      `INSERT INTO scan_logs (
        ticket_id, booking_ref, customer_name, ticket_category,
        result, reason_code, message, signature_status, input_source,
        raw_payload, scanned_by_user_id, scanned_by_name, scanned_by_role,
        previous_checkin_at, previous_checkin_by, scanned_at
      ) VALUES (?, ?, ?, ?, 'VALID', 'ENTRY_APPROVED', 'First successful check-in approved.', ?, ?, ?, ?, ?, ?, NULL, NULL, ?)`,
      [
        ticket.ticket_id,
        ticket.booking_ref,
        ticket.customer_name,
        ticket.ticket_category,
        sigCheck.status,
        inputSource,
        parsed.rawPayload.slice(0, 500),
        staffUser.id,
        staffUser.fullName,
        staffUser.role,
        now,
      ]
    );

    await logAudit(tx, {
      actor: staffUser,
      action: 'SCAN_VALID_CHECKIN',
      entityType: 'ticket',
      entityId: ticket.ticket_id,
      details: { signatureStatus: sigCheck.status, inputSource, bookingRef: ticket.booking_ref },
    });

    return {
      result: 'VALID',
      headline: 'VALID TICKET – ENTRY APPROVED',
      reasonCode: 'ENTRY_APPROVED',
      message: 'First successful scan recorded. Entry approved.',
      signature: sigCheck,
      scannedAt: now,
      scannedBy: staffUser.fullName,
      ticket: {
        ...formatTicketPayload(ticket),
        checkedIn: true,
        checkedInAt: now,
        checkedInBy: staffUser.fullName,
      },
    };
  });

  return outcome;
}
