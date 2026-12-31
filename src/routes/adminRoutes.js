import { Router } from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../db.js';
import { hashPassword, logAudit, requireAdmin, requireAuth } from '../auth.js';
import {
  analyzeImportAgainstDb,
  buildMasterTicketsWorkbook,
  buildSampleTemplateWorkbook,
  buildScanHistoryWorkbook,
  inspectWorkbookBuffer,
} from '../excel.js';
import { evaluateTicketEligibility } from '../services/verifyService.js';
import { getSignatureConfigStatus } from '../qr.js';
import { config, normalizeCategory, TICKET_CATEGORIES } from '../config.js';

const router = Router();
router.use(requireAuth, requireAdmin);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!['.xlsx', '.xls', '.csv'].includes(ext)) {
      return cb(new Error('Only .xlsx, .xls, or .csv files are supported.'));
    }
    return cb(null, true);
  },
});

// Temporary import preview store (auto-expires after 30 minutes)
const pendingImports = new Map();
function prunePendingImports() {
  const now = Date.now();
  for (const [token, entry] of pendingImports.entries()) {
    if (now - entry.createdAt > 30 * 60 * 1000) {
      pendingImports.delete(token);
    }
  }
}

/* -------------------------------------------------------------------------- */
/*                               Dashboard Stats                              */
/* -------------------------------------------------------------------------- */

router.get('/stats', async (_req, res) => {
  try {
    const db = getDb();

    const tickets = await db.all(
      `SELECT t.ticket_id, t.category_key, t.ticket_category, t.payment_status, t.booking_status,
              t.is_revoked, t.checked_in, c.checked_in_at AS durable_checkin_at
       FROM tickets t
       LEFT JOIN checkins c ON c.ticket_id = t.ticket_id`
    );

    const totalImported = tickets.length;
    let totalValid = 0;
    let totalCheckedIn = 0;
    let totalIneligible = 0;

    const categoryStatsMap = {
      STAG: {
        key: 'STAG',
        label: TICKET_CATEGORIES.STAG.display,
        shortLabel: 'Stag Entry',
        unitPrice: 399,
        total: 0,
        eligible: 0,
        checkedIn: 0,
        remaining: 0,
      },
      COUPLE: {
        key: 'COUPLE',
        label: TICKET_CATEGORIES.COUPLE.display,
        shortLabel: 'Couple Entry',
        unitPrice: 699,
        total: 0,
        eligible: 0,
        checkedIn: 0,
        remaining: 0,
      },
      FAMILY: {
        key: 'FAMILY',
        label: TICKET_CATEGORIES.FAMILY.display,
        shortLabel: 'Family Group (5)',
        unitPrice: 1799,
        total: 0,
        eligible: 0,
        checkedIn: 0,
        remaining: 0,
      },
    };

    for (const t of tickets) {
      const eligibility = evaluateTicketEligibility(t);
      const isCheckedIn = Number(t.checked_in) === 1 || Boolean(t.durable_checkin_at);
      if (isCheckedIn) totalCheckedIn += 1;
      if (eligibility.eligible) totalValid += 1;
      else totalIneligible += 1;

      const key = categoryStatsMap[t.category_key] ? t.category_key : 'OTHER';
      if (!categoryStatsMap[key]) {
        categoryStatsMap[key] = {
          key,
          label: t.ticket_category || 'Other',
          shortLabel: t.ticket_category || 'Other',
          unitPrice: 0,
          total: 0,
          eligible: 0,
          checkedIn: 0,
          remaining: 0,
        };
      }
      categoryStatsMap[key].total += 1;
      if (eligibility.eligible) categoryStatsMap[key].eligible += 1;
      if (isCheckedIn) categoryStatsMap[key].checkedIn += 1;
    }

    for (const stat of Object.values(categoryStatsMap)) {
      stat.remaining = Math.max(0, stat.eligible - stat.checkedIn);
    }

    const scanCountsRows = await db.all(
      `SELECT result, COUNT(*) AS cnt FROM scan_logs GROUP BY result`
    );
    const scanCounts = { VALID: 0, DUPLICATE: 0, INVALID: 0 };
    for (const r of scanCountsRows) {
      scanCounts[r.result] = Number(r.cnt || 0);
    }

    const recentScans = await db.all(
      `SELECT id, ticket_id, booking_ref, customer_name, ticket_category,
              result, reason_code, message, scanned_by_name, scanned_at
       FROM scan_logs
       ORDER BY id DESC
       LIMIT 10`
    );

    const lastImport = await db.get(
      `SELECT * FROM import_batches ORDER BY id DESC LIMIT 1`
    );

    const activeStaffRow = await db.get(
      `SELECT COUNT(*) AS cnt FROM users WHERE is_active = 1`
    );

    return res.json({
      totals: {
        totalImportedTickets: totalImported,
        totalValidTickets: totalValid,
        totalIneligibleTickets: totalIneligible,
        totalEntriesCompleted: totalCheckedIn,
        remainingRegisteredTickets: Math.max(0, totalValid - totalCheckedIn),
        totalDuplicateAttempts: scanCounts.DUPLICATE,
        totalInvalidScans: scanCounts.INVALID,
        totalValidScans: scanCounts.VALID,
        activeAccounts: Number(activeStaffRow?.cnt || 0),
      },
      categories: Object.values(categoryStatsMap),
      recentScans,
      lastImport,
      signatureStatus: getSignatureConfigStatus(),
      databaseDialect: db.dialect,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

/* -------------------------------------------------------------------------- */
/*                                Excel Import                                */
/* -------------------------------------------------------------------------- */

router.post('/import/preview', upload.single('file'), async (req, res) => {
  try {
    prunePendingImports();
    if (!req.file) {
      return res.status(400).json({ error: 'Please select an Excel (.xlsx or .xls) file to upload.' });
    }

    const requestedSheet = req.body?.sheetName ? String(req.body.sheetName) : null;
    let customMapping = null;
    if (req.body?.mappingJson) {
      try {
        customMapping = JSON.parse(req.body.mappingJson);
      } catch {
        return res.status(400).json({ error: 'Invalid column mapping JSON.' });
      }
    }

    const parsed = inspectWorkbookBuffer(req.file.buffer, requestedSheet, customMapping);
    const db = getDb();
    const analysis = await analyzeImportAgainstDb(db, parsed);

    const previewToken = crypto.randomBytes(18).toString('hex');
    pendingImports.set(previewToken, {
      createdAt: Date.now(),
      userId: req.user.id,
      filename: req.file.originalname,
      buffer: req.file.buffer,
      sheetName: parsed.sheetName,
      mapping: parsed.mapping,
    });

    return res.json({
      previewToken,
      filename: req.file.originalname,
      sheetNames: parsed.sheetNames,
      sheetName: parsed.sheetName,
      headerRowIndex: parsed.headerRowIndex,
      headers: parsed.headers,
      mapping: parsed.mapping,
      availableFields: parsed.availableFields,
      summary: analysis.summary,
      sampleNew: analysis.toInsert.slice(0, 15).map((r) => ({
        rowNumber: r.excelRowNum,
        ticketId: r.ticket_id,
        bookingRef: r.booking_ref,
        customerName: r.customer_name,
        category: r.ticket_category,
        quantity: r.quantity,
        paymentStatus: r.payment_status,
        bookingStatus: r.booking_status,
      })),
      sampleUpdates: analysis.toUpdate.slice(0, 15).map((u) => ({
        ticketId: u.record.ticket_id,
        customerName: u.record.customer_name,
        isCheckedIn: u.isCheckedIn,
        changedFields: u.changedFields,
      })),
      preservedCheckins: analysis.preservedCheckins.slice(0, 30),
      rowErrors: parsed.rowErrors.slice(0, 50),
      duplicateIdsInFile: parsed.duplicateIdsInFile.slice(0, 50),
      warnings: analysis.warnings,
    });
  } catch (err) {
    return res.status(400).json({ error: err.message || 'Failed to parse Excel workbook.' });
  }
});

router.post('/import/remap', async (req, res) => {
  try {
    prunePendingImports();
    const { previewToken, sheetName, mapping } = req.body || {};
    const entry = pendingImports.get(previewToken);
    if (!entry || entry.userId !== req.user.id) {
      return res.status(404).json({ error: 'Import preview expired. Please upload the Excel file again.' });
    }

    const parsed = inspectWorkbookBuffer(entry.buffer, sheetName || entry.sheetName, mapping || null);
    const db = getDb();
    const analysis = await analyzeImportAgainstDb(db, parsed);

    entry.sheetName = parsed.sheetName;
    entry.mapping = parsed.mapping;
    entry.createdAt = Date.now();

    return res.json({
      previewToken,
      filename: entry.filename,
      sheetNames: parsed.sheetNames,
      sheetName: parsed.sheetName,
      headerRowIndex: parsed.headerRowIndex,
      headers: parsed.headers,
      mapping: parsed.mapping,
      availableFields: parsed.availableFields,
      summary: analysis.summary,
      sampleNew: analysis.toInsert.slice(0, 15).map((r) => ({
        rowNumber: r.excelRowNum,
        ticketId: r.ticket_id,
        bookingRef: r.booking_ref,
        customerName: r.customer_name,
        category: r.ticket_category,
        quantity: r.quantity,
        paymentStatus: r.payment_status,
        bookingStatus: r.booking_status,
      })),
      sampleUpdates: analysis.toUpdate.slice(0, 15).map((u) => ({
        ticketId: u.record.ticket_id,
        customerName: u.record.customer_name,
        isCheckedIn: u.isCheckedIn,
        changedFields: u.changedFields,
      })),
      preservedCheckins: analysis.preservedCheckins.slice(0, 30),
      rowErrors: parsed.rowErrors.slice(0, 50),
      duplicateIdsInFile: parsed.duplicateIdsInFile.slice(0, 50),
      warnings: analysis.warnings,
    });
  } catch (err) {
    return res.status(400).json({ error: err.message || 'Failed to remap Excel columns.' });
  }
});

router.post('/import/confirm', async (req, res) => {
  try {
    prunePendingImports();
    const { previewToken, notes = '' } = req.body || {};
    const entry = pendingImports.get(previewToken);
    if (!entry || entry.userId !== req.user.id) {
      return res.status(404).json({ error: 'Import preview expired. Please upload the Excel file again.' });
    }

    const parsed = inspectWorkbookBuffer(entry.buffer, entry.sheetName, entry.mapping);
    const db = getDb();
    const analysis = await analyzeImportAgainstDb(db, parsed);
    const now = new Date().toISOString();

    const batchResult = await db.transaction(async (tx) => {
      const batchInsert = await tx.run(
        `INSERT INTO import_batches (
          filename, sheet_name, total_rows, inserted_count, updated_count,
          unchanged_count, skipped_count, preserved_checkins_count,
          imported_by_user_id, imported_by_name, column_mapping_json, notes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          entry.filename,
          parsed.sheetName,
          parsed.records.length,
          analysis.toInsert.length,
          analysis.toUpdate.length,
          analysis.unchanged.length,
          parsed.rowErrors.length + parsed.duplicateIdsInFile.length,
          analysis.preservedCheckins.length,
          req.user.id,
          req.user.fullName,
          JSON.stringify(parsed.mapping),
          String(notes || '').slice(0, 500),
          now,
        ]
      );
      const batchId = batchInsert.lastInsertRowid;

      // Insert NEW tickets (check-in strictly starts at 0 unless durable checkin already exists)
      for (const rec of analysis.toInsert) {
        const durable = await tx.get('SELECT checked_in_at, checked_in_by_user_id, checked_in_by_name FROM checkins WHERE ticket_id = ?', [rec.ticket_id]);
        await tx.run(
          `INSERT INTO tickets (
            ticket_id, booking_ref, booking_date, customer_name, mobile_number, email,
            ticket_category, category_key, quantity, pass_number, total_passes,
            unit_price, total_amount, utr_number, payment_method, payment_status,
            booking_status, verified_by, excel_checkin_status, excel_checkin_time,
            notes, qr_token, is_revoked, checked_in, checked_in_at, checked_in_by_user_id,
            checked_in_by_name, source_batch_id, raw_row_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            rec.ticket_id,
            rec.booking_ref,
            rec.booking_date,
            rec.customer_name,
            rec.mobile_number,
            rec.email,
            rec.ticket_category,
            rec.category_key,
            rec.quantity,
            rec.pass_number,
            rec.total_passes,
            rec.unit_price,
            rec.total_amount,
            rec.utr_number,
            rec.payment_method,
            rec.payment_status,
            rec.booking_status,
            rec.verified_by,
            rec.excel_checkin_status,
            rec.excel_checkin_time,
            rec.notes,
            rec.qr_token,
            durable ? 1 : 0,
            durable ? durable.checked_in_at : null,
            durable ? durable.checked_in_by_user_id : null,
            durable ? durable.checked_in_by_name : null,
            batchId,
            rec.raw_row_json,
            now,
            now,
          ]
        );
      }

      // Update EXISTING tickets' register metadata ONLY — NEVER overwrite check-in columns or `checkins` table!
      for (const u of analysis.toUpdate) {
        const rec = u.record;
        await tx.run(
          `UPDATE tickets
           SET booking_ref = ?,
               booking_date = ?,
               customer_name = ?,
               mobile_number = ?,
               email = ?,
               ticket_category = ?,
               category_key = ?,
               quantity = ?,
               unit_price = ?,
               total_amount = ?,
               utr_number = ?,
               payment_method = ?,
               payment_status = ?,
               booking_status = ?,
               verified_by = ?,
               excel_checkin_status = ?,
               excel_checkin_time = ?,
               notes = ?,
               qr_token = CASE WHEN ? <> '' THEN ? ELSE qr_token END,
               source_batch_id = ?,
               raw_row_json = ?,
               updated_at = ?
           WHERE ticket_id = ?`,
          [
            rec.booking_ref,
            rec.booking_date,
            rec.customer_name,
            rec.mobile_number,
            rec.email,
            rec.ticket_category,
            rec.category_key,
            rec.quantity,
            rec.unit_price,
            rec.total_amount,
            rec.utr_number,
            rec.payment_method,
            rec.payment_status,
            rec.booking_status,
            rec.verified_by,
            rec.excel_checkin_status,
            rec.excel_checkin_time,
            rec.notes,
            rec.qr_token,
            rec.qr_token,
            batchId,
            rec.raw_row_json,
            now,
            rec.ticket_id,
          ]
        );
      }

      await logAudit(tx, {
        actor: req.user,
        action: 'EXCEL_IMPORTED',
        entityType: 'import_batch',
        entityId: batchId,
        details: {
          filename: entry.filename,
          sheetName: parsed.sheetName,
          summary: analysis.summary,
        },
      });

      return { batchId, summary: analysis.summary };
    });

    pendingImports.delete(previewToken);
    return res.json({
      ok: true,
      message: `Import complete: ${batchResult.summary.newTickets} added, ${batchResult.summary.updatedTickets} updated, ${batchResult.summary.preservedCheckins} existing check-ins preserved.`,
      ...batchResult,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Excel import failed.' });
  }
});

router.get('/import/batches', async (_req, res) => {
  const db = getDb();
  const batches = await db.all('SELECT * FROM import_batches ORDER BY id DESC LIMIT 50');
  res.json({ batches });
});

router.get('/export/template', (_req, res) => {
  const buf = buildSampleTemplateWorkbook();
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="Karuna_Celebration_2027_Template.xlsx"');
  res.send(buf);
});

router.get('/export/tickets', async (req, res) => {
  try {
    const db = getDb();
    const rows = await db.all(
      `SELECT t.*,
              COALESCE(c.checked_in_at, t.checked_in_at) AS eff_checked_in_at,
              COALESCE(c.checked_in_by_name, t.checked_in_by_name) AS eff_checked_in_by_name,
              CASE WHEN c.ticket_id IS NOT NULL OR t.checked_in = 1 THEN 1 ELSE 0 END AS eff_checked_in
       FROM tickets t
       LEFT JOIN checkins c ON c.ticket_id = t.ticket_id
       ORDER BY t.ticket_id ASC`
    );
    const normalized = rows.map((r) => ({
      ...r,
      checked_in: r.eff_checked_in,
      checked_in_at: r.eff_checked_in_at,
      checked_in_by_name: r.eff_checked_in_by_name,
    }));
    const buf = buildMasterTicketsWorkbook(normalized);
    const stamp = new Date().toISOString().slice(0, 10);
    await logAudit(db, {
      actor: req.user,
      action: 'TICKETS_EXPORTED',
      entityType: 'export',
      details: { count: rows.length },
    });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="Karuna_2027_Master_Register_${stamp}.xlsx"`);
    return res.send(buf);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.get('/export/history', async (req, res) => {
  try {
    const db = getDb();
    const format = String(req.query.format || 'xlsx').toLowerCase();
    const logs = await db.all('SELECT * FROM scan_logs ORDER BY id DESC');
    const stamp = new Date().toISOString().slice(0, 10);

    await logAudit(db, {
      actor: req.user,
      action: 'HISTORY_EXPORTED',
      entityType: 'export',
      details: { count: logs.length, format },
    });

    if (format === 'csv') {
      const headers = [
        'Scan Time',
        'Result',
        'Reason Code',
        'Message',
        'Ticket ID',
        'Booking Ref',
        'Customer Name',
        'Category',
        'Signature Status',
        'Source',
        'Staff Name',
        'Previous Check-in Time',
        'Previous Staff',
      ];
      const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const lines = [
        headers.join(','),
        ...logs.map((l) =>
          [
            l.scanned_at,
            l.result,
            l.reason_code,
            l.message,
            l.ticket_id,
            l.booking_ref,
            l.customer_name,
            l.ticket_category,
            l.signature_status,
            l.input_source,
            l.scanned_by_name,
            l.previous_checkin_at,
            l.previous_checkin_by,
          ]
            .map(esc)
            .join(',')
        ),
      ];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="Karuna_2027_Checkin_History_${stamp}.csv"`);
      return res.send(lines.join('\r\n'));
    }

    const buf = buildScanHistoryWorkbook(logs);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="Karuna_2027_Checkin_History_${stamp}.xlsx"`);
    return res.send(buf);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

/* -------------------------------------------------------------------------- */
/*                               Ticket Register                              */
/* -------------------------------------------------------------------------- */

router.get('/tickets', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim().toLowerCase();
    const category = String(req.query.category || '').trim().toUpperCase();
    const checkin = String(req.query.checkin || '').trim().toLowerCase();
    const status = String(req.query.status || '').trim().toLowerCase();
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(200, Math.max(10, Number(req.query.pageSize || 50)));
    const offset = (page - 1) * pageSize;

    const where = [];
    const params = [];

    if (q) {
      const like = `%${q}%`;
      where.push(
        '(LOWER(t.ticket_id) LIKE ? OR LOWER(t.booking_ref) LIKE ? OR LOWER(t.customer_name) LIKE ? OR LOWER(t.mobile_number) LIKE ? OR LOWER(t.email) LIKE ? OR LOWER(t.utr_number) LIKE ?)'
      );
      params.push(like, like, like, like, like, like);
    }
    if (category && category !== 'ALL') {
      where.push('t.category_key = ?');
      params.push(category);
    }
    if (checkin === 'checked_in') {
      where.push('(t.checked_in = 1 OR c.ticket_id IS NOT NULL)');
    } else if (checkin === 'pending') {
      where.push('(t.checked_in = 0 AND c.ticket_id IS NULL)');
    }
    if (status === 'revoked') {
      where.push('t.is_revoked = 1');
    } else if (status === 'cancelled') {
      where.push("LOWER(t.booking_status) LIKE '%cancel%'");
    }

    const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const db = getDb();

    const countRow = await db.get(
      `SELECT COUNT(*) AS cnt
       FROM tickets t
       LEFT JOIN checkins c ON c.ticket_id = t.ticket_id
       ${whereClause}`,
      params
    );

    const rows = await db.all(
      `SELECT t.*,
              COALESCE(c.checked_in_at, t.checked_in_at) AS durable_checkin_at,
              COALESCE(c.checked_in_by_name, t.checked_in_by_name) AS durable_checkin_by,
              CASE WHEN c.ticket_id IS NOT NULL OR t.checked_in = 1 THEN 1 ELSE 0 END AS is_checked_in
       FROM tickets t
       LEFT JOIN checkins c ON c.ticket_id = t.ticket_id
       ${whereClause}
       ORDER BY t.ticket_id ASC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const tickets = rows.map((r) => {
      const eligibility = evaluateTicketEligibility(r);
      return {
        ticketId: r.ticket_id,
        bookingRef: r.booking_ref,
        bookingDate: r.booking_date,
        customerName: r.customer_name,
        mobileNumber: r.mobile_number,
        email: r.email,
        ticketCategory: r.ticket_category,
        categoryKey: r.category_key,
        quantity: r.quantity,
        passNumber: r.pass_number,
        totalPasses: r.total_passes,
        unitPrice: r.unit_price,
        totalAmount: r.total_amount,
        utrNumber: r.utr_number,
        paymentMethod: r.payment_method,
        paymentStatus: r.payment_status,
        bookingStatus: r.booking_status,
        verifiedBy: r.verified_by,
        notes: r.notes,
        hasQrToken: Boolean(r.qr_token),
        isRevoked: Number(r.is_revoked) === 1,
        eligible: eligibility.eligible,
        eligibilityReason: eligibility.reason,
        checkedIn: Number(r.is_checked_in) === 1,
        checkedInAt: r.durable_checkin_at || null,
        checkedInBy: r.durable_checkin_by || null,
        updatedAt: r.updated_at,
      };
    });

    return res.json({
      tickets,
      pagination: {
        page,
        pageSize,
        total: Number(countRow?.cnt || 0),
        totalPages: Math.max(1, Math.ceil(Number(countRow?.cnt || 0) / pageSize)),
      },
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

/**
 * PATCH /api/admin/tickets/:ticketId
 * Authorized admin correction of a ticket record with mandatory reason & audit log.
 */
router.patch('/tickets/:ticketId', async (req, res) => {
  try {
    const ticketId = decodeURIComponent(req.params.ticketId).toUpperCase();
    const {
      customerName,
      mobileNumber,
      email,
      ticketCategory,
      paymentStatus,
      bookingStatus,
      isRevoked,
      notes,
      reason,
    } = req.body || {};

    if (!reason || String(reason).trim().length < 3) {
      return res.status(400).json({ error: 'A correction reason (at least 3 characters) is required for the audit log.' });
    }

    const db = getDb();
    const existing = await db.get('SELECT * FROM tickets WHERE ticket_id = ?', [ticketId]);
    if (!existing) {
      return res.status(404).json({ error: 'Ticket not found.' });
    }

    const nextCategory = ticketCategory !== undefined ? String(ticketCategory).trim() : existing.ticket_category;
    const catInfo = normalizeCategory(nextCategory);
    const nextValues = {
      customer_name: customerName !== undefined ? String(customerName).trim() : existing.customer_name,
      mobile_number: mobileNumber !== undefined ? String(mobileNumber).trim() : existing.mobile_number,
      email: email !== undefined ? String(email).trim() : existing.email,
      ticket_category: nextCategory,
      category_key: catInfo.key,
      payment_status: paymentStatus !== undefined ? String(paymentStatus).trim() : existing.payment_status,
      booking_status: bookingStatus !== undefined ? String(bookingStatus).trim() : existing.booking_status,
      is_revoked: isRevoked !== undefined ? (isRevoked ? 1 : 0) : Number(existing.is_revoked),
      notes: notes !== undefined ? String(notes).trim() : existing.notes,
    };

    const now = new Date().toISOString();
    await db.transaction(async (tx) => {
      await tx.run(
        `UPDATE tickets
         SET customer_name = ?, mobile_number = ?, email = ?,
             ticket_category = ?, category_key = ?,
             payment_status = ?, booking_status = ?,
             is_revoked = ?, notes = ?, updated_at = ?
         WHERE ticket_id = ?`,
        [
          nextValues.customer_name,
          nextValues.mobile_number,
          nextValues.email,
          nextValues.ticket_category,
          nextValues.category_key,
          nextValues.payment_status,
          nextValues.booking_status,
          nextValues.is_revoked,
          nextValues.notes,
          now,
          ticketId,
        ]
      );

      await logAudit(tx, {
        actor: req.user,
        action: 'TICKET_CORRECTED',
        entityType: 'ticket',
        entityId: ticketId,
        details: {
          reason: String(reason).trim(),
          before: {
            customer_name: existing.customer_name,
            mobile_number: existing.mobile_number,
            ticket_category: existing.ticket_category,
            payment_status: existing.payment_status,
            booking_status: existing.booking_status,
            is_revoked: existing.is_revoked,
          },
          after: nextValues,
        },
      });
    });

    return res.json({ ok: true, message: `Ticket ${ticketId} updated and logged in audit trail.` });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/admin/tickets/:ticketId/reset-checkin
 * Explicitly reset an accidental check-in (Admin ONLY, requires reason, fully audited).
 */
router.post('/tickets/:ticketId/reset-checkin', async (req, res) => {
  try {
    const ticketId = decodeURIComponent(req.params.ticketId).toUpperCase();
    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 5) {
      return res.status(400).json({ error: 'Please provide a clear reason (min 5 characters) to reset check-in.' });
    }

    const db = getDb();
    const prev = await db.get('SELECT * FROM checkins WHERE ticket_id = ?', [ticketId]);
    const ticket = await db.get('SELECT * FROM tickets WHERE ticket_id = ?', [ticketId]);
    if (!ticket) {
      return res.status(404).json({ error: 'Ticket not found.' });
    }

    const now = new Date().toISOString();
    await db.transaction(async (tx) => {
      await tx.run('DELETE FROM checkins WHERE ticket_id = ?', [ticketId]);
      await tx.run(
        `UPDATE tickets
         SET checked_in = 0, checked_in_at = NULL, checked_in_by_user_id = NULL, checked_in_by_name = NULL, updated_at = ?
         WHERE ticket_id = ?`,
        [now, ticketId]
      );
      await logAudit(tx, {
        actor: req.user,
        action: 'CHECKIN_RESET_BY_ADMIN',
        entityType: 'ticket',
        entityId: ticketId,
        details: {
          reason,
          previousCheckinAt: prev?.checked_in_at || ticket.checked_in_at,
          previousCheckinBy: prev?.checked_in_by_name || ticket.checked_in_by_name,
        },
      });
    });

    return res.json({ ok: true, message: `Check-in status reset for ${ticketId}. Action recorded in audit log.` });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

/* -------------------------------------------------------------------------- */
/*                           Scan History & Audit Logs                        */
/* -------------------------------------------------------------------------- */

router.get('/scan-logs', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim().toLowerCase();
    const result = String(req.query.result || '').trim().toUpperCase();
    const limit = Math.min(500, Math.max(20, Number(req.query.limit || 200)));

    const where = [];
    const params = [];
    if (['VALID', 'DUPLICATE', 'INVALID'].includes(result)) {
      where.push('result = ?');
      params.push(result);
    }
    if (q) {
      const like = `%${q}%`;
      where.push('(LOWER(COALESCE(ticket_id,\'\')) LIKE ? OR LOWER(COALESCE(customer_name,\'\')) LIKE ? OR LOWER(COALESCE(scanned_by_name,\'\')) LIKE ? OR LOWER(COALESCE(booking_ref,\'\')) LIKE ?)');
      params.push(like, like, like, like);
    }

    const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const db = getDb();
    const logs = await db.all(
      `SELECT * FROM scan_logs ${whereClause} ORDER BY id DESC LIMIT ?`,
      [...params, limit]
    );
    return res.json({ logs });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.get('/audit-logs', async (req, res) => {
  try {
    const limit = Math.min(500, Math.max(20, Number(req.query.limit || 200)));
    const action = String(req.query.action || '').trim().toUpperCase();
    const db = getDb();
    const logs = action
      ? await db.all('SELECT * FROM audit_logs WHERE action = ? ORDER BY id DESC LIMIT ?', [action, limit])
      : await db.all('SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?', [limit]);
    return res.json({ logs });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

/* -------------------------------------------------------------------------- */
/*                               Staff Management                             */
/* -------------------------------------------------------------------------- */

router.get('/staff', async (_req, res) => {
  const db = getDb();
  const users = await db.all(
    `SELECT u.id, u.username, u.full_name, u.role, u.is_active, u.created_at, u.updated_at,
            (SELECT COUNT(*) FROM scan_logs s WHERE s.scanned_by_user_id = u.id AND s.result = 'VALID') AS valid_scans,
            (SELECT COUNT(*) FROM scan_logs s WHERE s.scanned_by_user_id = u.id AND s.result = 'DUPLICATE') AS duplicate_scans,
            (SELECT COUNT(*) FROM scan_logs s WHERE s.scanned_by_user_id = u.id AND s.result = 'INVALID') AS invalid_scans
     FROM users u
     ORDER BY u.role ASC, u.username ASC`
  );
  res.json({ users });
});

router.post('/staff', async (req, res) => {
  try {
    const username = String(req.body?.username || '').trim().toLowerCase();
    const fullName = String(req.body?.fullName || '').trim();
    const password = String(req.body?.password || '');
    const role = req.body?.role === 'admin' ? 'admin' : 'staff';

    if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
      return res.status(400).json({ error: 'Username must be 3–32 characters (letters, numbers, dot, underscore, hyphen).' });
    }
    if (fullName.length < 2) {
      return res.status(400).json({ error: 'Full name is required.' });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters long.' });
    }

    const db = getDb();
    const exists = await db.get('SELECT id FROM users WHERE username = ?', [username]);
    if (exists) {
      return res.status(409).json({ error: `Username "${username}" already exists.` });
    }

    const hash = await hashPassword(password);
    const now = new Date().toISOString();
    const inserted = await db.run(
      `INSERT INTO users (username, password_hash, full_name, role, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      [username, hash, fullName, role, now, now]
    );

    await logAudit(db, {
      actor: req.user,
      action: 'STAFF_CREATED',
      entityType: 'user',
      entityId: inserted.lastInsertRowid,
      details: { username, fullName, role },
    });

    return res.status(201).json({ ok: true, id: inserted.lastInsertRowid, username, fullName, role });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.patch('/staff/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const db = getDb();
    const user = await db.get('SELECT * FROM users WHERE id = ?', [id]);
    if (!user) {
      return res.status(404).json({ error: 'Account not found.' });
    }

    if (id === req.user.id && req.body?.isActive === false) {
      return res.status(400).json({ error: 'You cannot deactivate your own admin account.' });
    }

    const fullName = req.body?.fullName !== undefined ? String(req.body.fullName).trim() : user.full_name;
    const role = req.body?.role ? (req.body.role === 'admin' ? 'admin' : 'staff') : user.role;
    const isActive = req.body?.isActive !== undefined ? (req.body.isActive ? 1 : 0) : Number(user.is_active);
    const newPassword = req.body?.newPassword ? String(req.body.newPassword) : '';

    if (newPassword && newPassword.length < 8) {
      return res.status(400).json({ error: 'New password must be at least 8 characters long.' });
    }

    const now = new Date().toISOString();
    if (newPassword) {
      const hash = await hashPassword(newPassword);
      await db.run(
        `UPDATE users SET full_name = ?, role = ?, is_active = ?, password_hash = ?, updated_at = ? WHERE id = ?`,
        [fullName, role, isActive, hash, now, id]
      );
    } else {
      await db.run(
        `UPDATE users SET full_name = ?, role = ?, is_active = ?, updated_at = ? WHERE id = ?`,
        [fullName, role, isActive, now, id]
      );
    }

    await logAudit(db, {
      actor: req.user,
      action: 'STAFF_UPDATED',
      entityType: 'user',
      entityId: id,
      details: { username: user.username, fullName, role, isActive, passwordReset: Boolean(newPassword) },
    });

    return res.json({ ok: true, message: 'Account updated.' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

/* -------------------------------------------------------------------------- */
/*                           Database Backup & Restore                        */
/* -------------------------------------------------------------------------- */

router.get('/backup/download', async (_req, res) => {
  try {
    const db = getDb();
    const backup = {
      app: 'Karuna Celebration 2027 QR Verification System',
      backupVersion: 1,
      dialect: db.dialect,
      exportedAt: new Date().toISOString(),
      tables: {
        users: await db.all('SELECT id, username, password_hash, full_name, role, is_active, created_at, updated_at FROM users'),
        import_batches: await db.all('SELECT * FROM import_batches ORDER BY id ASC'),
        tickets: await db.all('SELECT * FROM tickets ORDER BY id ASC'),
        checkins: await db.all('SELECT * FROM checkins ORDER BY ticket_id ASC'),
        scan_logs: await db.all('SELECT * FROM scan_logs ORDER BY id ASC'),
        audit_logs: await db.all('SELECT * FROM audit_logs ORDER BY id ASC'),
      },
    };

    await logAudit(db, {
      actor: _req.user,
      action: 'DATABASE_BACKUP_DOWNLOADED',
      entityType: 'database',
      details: {
        tickets: backup.tables.tickets.length,
        checkins: backup.tables.checkins.length,
        scanLogs: backup.tables.scan_logs.length,
      },
    });

    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="karuna-scanner-backup-${stamp}.json"`);
    return res.send(JSON.stringify(backup, null, 2));
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.get('/backup/sqlite-file', async (req, res) => {
  try {
    const db = getDb();
    if (db.dialect !== 'sqlite' || !fs.existsSync(config.sqlitePath)) {
      return res.status(400).json({ error: 'Raw SQLite download is only available in SQLite mode. Use JSON backup for PostgreSQL.' });
    }
    await logAudit(db, {
      actor: req.user,
      action: 'SQLITE_FILE_BACKUP_DOWNLOADED',
      entityType: 'database',
    });
    const stamp = new Date().toISOString().slice(0, 10);
    return res.download(config.sqlitePath, `karuna_scanner_${stamp}.db`);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

const restoreUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 30 * 1024 * 1024 },
});

router.post('/backup/restore', restoreUpload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Please upload a valid JSON backup file.' });
    }
    const mode = req.body?.mode === 'replace' ? 'replace' : 'merge_preserve_checkins';
    const parsed = JSON.parse(req.file.buffer.toString('utf8'));
    if (!parsed || !parsed.tables || !Array.isArray(parsed.tables.tickets) || !Array.isArray(parsed.tables.checkins)) {
      return res.status(400).json({ error: 'Invalid backup file format.' });
    }

    const db = getDb();
    const t = parsed.tables;

    await db.transaction(async (tx) => {
      if (mode === 'replace') {
        await tx.run('DELETE FROM scan_logs');
        await tx.run('DELETE FROM checkins');
        await tx.run('DELETE FROM tickets');
        await tx.run('DELETE FROM import_batches');
      }

      for (const row of t.tickets) {
        if (mode === 'merge_preserve_checkins') {
          const exists = await tx.get('SELECT ticket_id FROM tickets WHERE ticket_id = ?', [row.ticket_id]);
          if (exists) continue;
        }
        await tx.run(
          `INSERT INTO tickets (
            ticket_id, booking_ref, booking_date, customer_name, mobile_number, email,
            ticket_category, category_key, quantity, pass_number, total_passes,
            unit_price, total_amount, utr_number, payment_method, payment_status,
            booking_status, verified_by, excel_checkin_status, excel_checkin_time,
            notes, qr_token, is_revoked, checked_in, checked_in_at, checked_in_by_user_id,
            checked_in_by_name, source_batch_id, raw_row_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            row.ticket_id, row.booking_ref || '', row.booking_date || '', row.customer_name || '',
            row.mobile_number || '', row.email || '', row.ticket_category || '', row.category_key || 'UNKNOWN',
            row.quantity ?? 1, row.pass_number ?? 1, row.total_passes ?? 1,
            row.unit_price ?? 0, row.total_amount ?? 0, row.utr_number || '',
            row.payment_method || '', row.payment_status || '', row.booking_status || '',
            row.verified_by || '', row.excel_checkin_status || '', row.excel_checkin_time || '',
            row.notes || '', row.qr_token || '', row.is_revoked ?? 0,
            row.checked_in ?? 0, row.checked_in_at || null, row.checked_in_by_user_id || null,
            row.checked_in_by_name || null, row.source_batch_id || null, row.raw_row_json || null,
            row.created_at || new Date().toISOString(), row.updated_at || new Date().toISOString(),
          ]
        );
      }

      const insertCheckinSql =
        tx.dialect === 'postgres'
          ? `INSERT INTO checkins (ticket_id, booking_ref, checked_in_at, checked_in_by_user_id, checked_in_by_name, source, signature_status, qr_payload)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (ticket_id) DO NOTHING`
          : `INSERT OR IGNORE INTO checkins (ticket_id, booking_ref, checked_in_at, checked_in_by_user_id, checked_in_by_name, source, signature_status, qr_payload)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;

      for (const c of t.checkins) {
        await tx.insertIgnore(insertCheckinSql, [
          c.ticket_id, c.booking_ref || '', c.checked_in_at, c.checked_in_by_user_id || null,
          c.checked_in_by_name || 'Restored', c.source || 'restore', c.signature_status || 'UNVERIFIED_NO_SECRET',
          c.qr_payload || null,
        ]);
        await tx.run(
          `UPDATE tickets SET checked_in = 1, checked_in_at = ?, checked_in_by_name = ? WHERE ticket_id = ? AND checked_in = 0`,
          [c.checked_in_at, c.checked_in_by_name || 'Restored', c.ticket_id]
        );
      }

      if (mode === 'replace' && Array.isArray(t.scan_logs)) {
        for (const l of t.scan_logs) {
          await tx.run(
            `INSERT INTO scan_logs (
              ticket_id, booking_ref, customer_name, ticket_category,
              result, reason_code, message, signature_status, input_source,
              raw_payload, scanned_by_user_id, scanned_by_name, scanned_by_role,
              previous_checkin_at, previous_checkin_by, scanned_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              l.ticket_id, l.booking_ref, l.customer_name, l.ticket_category,
              l.result, l.reason_code, l.message, l.signature_status, l.input_source,
              l.raw_payload, l.scanned_by_user_id, l.scanned_by_name, l.scanned_by_role,
              l.previous_checkin_at, l.previous_checkin_by, l.scanned_at,
            ]
          );
        }
      }

      await logAudit(tx, {
        actor: req.user,
        action: 'DATABASE_RESTORED',
        entityType: 'database',
        details: {
          mode,
          restoredTickets: t.tickets.length,
          restoredCheckins: t.checkins.length,
          sourceExportedAt: parsed.exportedAt,
        },
      });
    });

    return res.json({
      ok: true,
      message: `Database restored (${mode === 'replace' ? 'full replace' : 'merged preserving existing check-ins'}).`,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Restore failed.' });
  }
});

export default router;
