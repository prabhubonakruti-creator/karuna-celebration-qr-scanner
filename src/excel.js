import * as XLSX from 'xlsx';
import { normalizeCategory } from './config.js';

/**
 * Canonical internal fields & header aliases.
 * Covers BOTH the prompt specification AND the actual Karuna_Celebration_Ticket_Register.xlsx headers.
 */
export const FIELD_DEFINITIONS = [
  {
    key: 'booking_date',
    label: 'Booking Date',
    aliases: ['booking date', 'registration date', 'date', 'order date', 'booking_date'],
  },
  {
    key: 'booking_ref',
    label: 'Booking Reference',
    aliases: ['booking reference', 'booking ref', 'booking id', 'reference', 'ref no', 'booking_ref', 'booking_reference'],
  },
  {
    key: 'ticket_id',
    label: 'Ticket ID',
    aliases: ['ticket id', 'ticket id(s)', 'ticket ids', 'ticketid', 'pass id', 'ticket no', 'ticket number', 'ticket_id', 'qr ticket id'],
  },
  {
    key: 'customer_name',
    label: 'Customer Name',
    aliases: ['customer name', 'full name', 'name', 'buyer name', 'attendee name', 'holder name', 'customer_name'],
  },
  {
    key: 'mobile_number',
    label: 'Mobile Number',
    aliases: ['mobile number', 'mobile', 'phone', 'phone number', 'contact', 'whatsapp', 'mobile_number'],
  },
  {
    key: 'email',
    label: 'Email',
    aliases: ['email', 'email address', 'mail', 'e-mail'],
  },
  {
    key: 'ticket_category',
    label: 'Ticket Category',
    aliases: ['ticket category', 'category', 'pass category', 'ticket type', 'pass type', 'package', 'ticket_category'],
  },
  {
    key: 'quantity',
    label: 'Quantity',
    aliases: ['quantity', 'qty', 'count', 'passes', 'no of tickets', 'number of tickets', 'ticket qty'],
  },
  {
    key: 'unit_price',
    label: 'Unit Price',
    aliases: ['unit price', 'unit price (inr)', 'price', 'rate', 'unit_price', 'ticket price'],
  },
  {
    key: 'total_amount',
    label: 'Total Amount',
    aliases: ['total amount', 'total amount (inr)', 'total', 'amount', 'paid amount', 'grand total', 'total_amount'],
  },
  {
    key: 'utr_number',
    label: 'UTR Number',
    aliases: ['utr number', 'utr / transaction id', 'utr', 'transaction id', 'txn id', 'payment ref', 'upi utr', 'utr_number', 'reference id'],
  },
  {
    key: 'payment_method',
    label: 'Payment Method',
    aliases: ['payment method', 'method', 'payment mode', 'mode', 'payment_method'],
  },
  {
    key: 'payment_status',
    label: 'Payment Status',
    aliases: ['payment status', 'pay status', 'payment_status'],
  },
  {
    key: 'booking_status',
    label: 'Booking Status',
    aliases: ['booking status', 'status', 'order status', 'ticket status', 'booking_status'],
  },
  {
    key: 'verified_by',
    label: 'Verified By',
    aliases: ['verified by', 'verification by', 'checked by', 'approved by', 'verified_by'],
  },
  {
    key: 'checkin_status',
    label: 'Check-in Status',
    aliases: ['check-in status', 'checkin status', 'entry status', 'scan status', 'check in status', 'checked in'],
  },
  {
    key: 'checkin_time',
    label: 'Check-in Time',
    aliases: ['check-in time', 'checkin time', 'check in time', 'entry time', 'verification date', 'checked in at', 'checkin_time'],
  },
  {
    key: 'notes',
    label: 'Notes',
    aliases: ['notes', 'remarks', 'comment', 'comments'],
  },
  {
    key: 'qr_token',
    label: 'QR Token (Optional)',
    aliases: ['qr token', 'qr_token', 'qr payload', 'qr code', 'signed token'],
  },
];

function normalizeHeader(h) {
  return String(h || '')
    .toLowerCase()
    .replace(/[\u00a0\s]+/g, ' ')
    .trim();
}

export function autoDetectColumnMapping(headers) {
  const mapping = {};
  const usedHeaders = new Set();

  // Pass 1: exact alias match
  for (const field of FIELD_DEFINITIONS) {
    for (const header of headers) {
      if (usedHeaders.has(header)) continue;
      const nh = normalizeHeader(header);
      if (field.aliases.includes(nh)) {
        mapping[field.key] = header;
        usedHeaders.add(header);
        break;
      }
    }
  }

  // Pass 2: fuzzy substring match for unmapped fields
  for (const field of FIELD_DEFINITIONS) {
    if (mapping[field.key]) continue;
    for (const header of headers) {
      if (usedHeaders.has(header)) continue;
      const nh = normalizeHeader(header);
      if (!nh) continue;
      if (field.aliases.some((alias) => alias.length >= 4 && (nh.includes(alias) || alias.includes(nh)))) {
        mapping[field.key] = header;
        usedHeaders.add(header);
        break;
      }
    }
  }

  return mapping;
}

function formatExcelCell(val) {
  if (val === null || val === undefined) return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString();
  }
  if (typeof val === 'number') {
    if (Number.isInteger(val)) return String(val);
    return String(val);
  }
  return String(val).replace(/\r\n/g, '\n').trim();
}

function parseExcelNumber(val, fallback = 0) {
  if (val === null || val === undefined || val === '') return fallback;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  const cleaned = String(val).replace(/[₹,\s]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : fallback;
}

function excelSerialDateIfNeeded(val) {
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString().slice(0, 10);
  }
  if (typeof val === 'number' && val > 25000 && val < 80000) {
    const parsed = XLSX.SSF.parse_date_code(val);
    if (parsed) {
      const y = String(parsed.y).padStart(4, '0');
      const m = String(parsed.m).padStart(2, '0');
      const d = String(parsed.d).padStart(2, '0');
      if (parsed.H || parsed.M || parsed.S) {
        const hh = String(parsed.H).padStart(2, '0');
        const mm = String(parsed.M).padStart(2, '0');
        const ss = String(Math.floor(parsed.S)).padStart(2, '0');
        return `${y}-${m}-${d} ${hh}:${mm}:${ss}`;
      }
      return `${y}-${m}-${d}`;
    }
  }
  return formatExcelCell(val);
}

/**
 * Splits a Ticket ID(s) cell into individual pass IDs.
 * Supports comma, semicolon, newline, pipe, or multiple KC27-style IDs separated by spaces.
 */
export function splitTicketIds(raw) {
  const text = String(raw || '').trim();
  if (!text) return [];
  let parts = text
    .split(/[,;\n\r|]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  // If still 1 part with whitespace and multiple KC27 IDs inside, split on whitespace
  if (parts.length === 1 && /\s+/.test(parts[0])) {
    const spaceParts = parts[0].split(/\s+/).filter(Boolean);
    if (spaceParts.every((p) => /^KC27[-_]/i.test(p) || p.length >= 6)) {
      parts = spaceParts;
    }
  }

  return parts.map((p) => p.toUpperCase());
}

export function inspectWorkbookBuffer(buffer, requestedSheetName = null, customMapping = null) {
  const workbook = XLSX.read(buffer, {
    type: 'buffer',
    cellDates: true,
    cellNF: false,
    cellText: false,
  });

  const sheetNames = workbook.SheetNames || [];
  if (sheetNames.length === 0) {
    throw new Error('The uploaded Excel file contains no worksheets.');
  }

  // Score sheets to pick best default if none specified
  let chosenSheet = requestedSheetName && sheetNames.includes(requestedSheetName) ? requestedSheetName : null;
  if (!chosenSheet) {
    let bestScore = -1;
    for (const name of sheetNames) {
      const lower = name.toLowerCase();
      if (lower.includes('summary') && sheetNames.length > 1) continue;
      const ws = workbook.Sheets[name];
      const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
      const firstHeaderRow = (aoa.find((r) => r.some((c) => String(c || '').trim())) || []).map((c) =>
        String(c || '').trim()
      );
      const detected = autoDetectColumnMapping(firstHeaderRow);
      let score = Object.keys(detected).length;
      if (lower.includes('ticket') || lower.includes('register')) score += 5;
      if (score > bestScore) {
        bestScore = score;
        chosenSheet = name;
      }
    }
    if (!chosenSheet) chosenSheet = sheetNames[0];
  }

  const sheet = workbook.Sheets[chosenSheet];
  const aoa = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', blankrows: false });

  // Locate header row (first row with >= 2 non-empty cells that matches at least 1 known field)
  let headerRowIndex = 0;
  let headers = [];
  for (let i = 0; i < Math.min(aoa.length, 10); i++) {
    const row = aoa[i].map((c) => String(c ?? '').trim());
    const nonEmpty = row.filter(Boolean);
    if (nonEmpty.length >= 2) {
      const testMap = autoDetectColumnMapping(row);
      if (Object.keys(testMap).length >= 2) {
        headerRowIndex = i;
        headers = row;
        break;
      }
    }
  }
  if (headers.length === 0 && aoa.length > 0) {
    headers = aoa[0].map((c) => String(c ?? '').trim());
  }
  const cleanHeaders = headers.filter((h) => h !== '');

  const autoMapping = autoDetectColumnMapping(cleanHeaders);
  const mapping =
    customMapping && typeof customMapping === 'object'
      ? { ...autoMapping, ...customMapping }
      : autoMapping;

  // Build parsed records
  const records = [];
  const rowErrors = [];
  const fileSeenIds = new Set();
  const duplicateIdsInFile = [];

  for (let r = headerRowIndex + 1; r < aoa.length; r++) {
    const rawArr = aoa[r];
    if (!rawArr || rawArr.every((c) => String(c ?? '').trim() === '')) {
      continue; // Skip blank template rows (like rows 2..501 in the Karuna register template)
    }

    const excelRowNum = r + 1;
    const rawObj = {};
    for (let c = 0; c < headers.length; c++) {
      const h = headers[c];
      if (!h) continue;
      rawObj[h] = rawArr[c] instanceof Date ? rawArr[c].toISOString() : rawArr[c] ?? '';
    }

    const getVal = (fieldKey) => {
      const colName = mapping[fieldKey];
      if (!colName) return '';
      const idx = headers.indexOf(colName);
      if (idx === -1) return '';
      return rawArr[idx];
    };

    const rawTicketIdCell = formatExcelCell(getVal('ticket_id'));
    const bookingRef = formatExcelCell(getVal('booking_ref')).toUpperCase();
    const customerName = formatExcelCell(getVal('customer_name'));

    // Skip rows that have zero meaningful data beyond template formulas
    if (!rawTicketIdCell && !bookingRef && !customerName) {
      continue;
    }

    const ticketIds = splitTicketIds(rawTicketIdCell);
    if (ticketIds.length === 0) {
      rowErrors.push({
        rowNumber: excelRowNum,
        reason: 'Missing Ticket ID (skipped).',
        bookingRef,
        customerName,
      });
      continue;
    }

    const ticketCategoryRaw = formatExcelCell(getVal('ticket_category'));
    const catInfo = normalizeCategory(ticketCategoryRaw);
    const quantity = Math.max(1, Math.round(parseExcelNumber(getVal('quantity'), ticketIds.length || 1)));
    const unitPrice = parseExcelNumber(getVal('unit_price'), catInfo.unitPrice || 0);
    const totalAmount = parseExcelNumber(getVal('total_amount'), unitPrice * quantity);
    const paymentStatus = formatExcelCell(getVal('payment_status'));
    const bookingStatus = formatExcelCell(getVal('booking_status'));
    const bookingDate = excelSerialDateIfNeeded(getVal('booking_date'));
    const checkinTime = excelSerialDateIfNeeded(getVal('checkin_time'));
    const checkinStatus = formatExcelCell(getVal('checkin_status'));
    const rawQrToken = formatExcelCell(getVal('qr_token')).toUpperCase();

    for (let i = 0; i < ticketIds.length; i++) {
      const ticketId = ticketIds[i];

      if (fileSeenIds.has(ticketId)) {
        duplicateIdsInFile.push({
          rowNumber: excelRowNum,
          ticketId,
          bookingRef,
          customerName,
        });
        continue;
      }
      fileSeenIds.add(ticketId);

      // Extract pass number from KC27-XXXX-PP-XXXX if available
      let passNumber = i + 1;
      let totalPasses = ticketIds.length;
      const m = ticketId.match(/^KC27-\d{4}-(\d{2})-[A-F0-9]{4}$/i);
      if (m && ticketIds.length === 1) {
        passNumber = Math.max(1, parseInt(m[1], 10));
        totalPasses = Math.max(passNumber, quantity > 1 && catInfo.key === 'STAG' ? quantity : 1);
      }

      // If single ticket cell contains a full QR payload, extract its ticketId cleanly
      let finalTicketId = ticketId;
      let extractedQrToken = rawQrToken;
      if (ticketId.includes(':')) {
        const parts = ticketId.split(':');
        if (parts.length === 5 && parts[0] === 'KC27') {
          extractedQrToken = ticketId;
          finalTicketId = parts[2];
        }
      }

      records.push({
        excelRowNum,
        ticket_id: finalTicketId,
        booking_ref: bookingRef,
        booking_date: bookingDate,
        customer_name: customerName,
        mobile_number: formatExcelCell(getVal('mobile_number')),
        email: formatExcelCell(getVal('email')),
        ticket_category: ticketCategoryRaw || catInfo.label,
        category_key: catInfo.key,
        quantity,
        pass_number: passNumber,
        total_passes: totalPasses,
        unit_price: unitPrice,
        total_amount: totalAmount,
        utr_number: formatExcelCell(getVal('utr_number')),
        payment_method: formatExcelCell(getVal('payment_method')),
        payment_status: paymentStatus,
        booking_status: bookingStatus,
        verified_by: formatExcelCell(getVal('verified_by')),
        excel_checkin_status: checkinStatus,
        excel_checkin_time: checkinTime,
        notes: formatExcelCell(getVal('notes')),
        qr_token: ticketIds.length === 1 ? extractedQrToken : '',
        raw_row_json: JSON.stringify(rawObj),
      });
    }
  }

  return {
    sheetNames,
    sheetName: chosenSheet,
    headers: cleanHeaders,
    headerRowIndex: headerRowIndex + 1,
    mapping,
    availableFields: FIELD_DEFINITIONS.map((f) => ({ key: f.key, label: f.label })),
    records,
    rowErrors,
    duplicateIdsInFile,
  };
}

const COMPARE_FIELDS = [
  'booking_ref',
  'booking_date',
  'customer_name',
  'mobile_number',
  'email',
  'ticket_category',
  'category_key',
  'quantity',
  'unit_price',
  'total_amount',
  'utr_number',
  'payment_method',
  'payment_status',
  'booking_status',
  'verified_by',
  'excel_checkin_status',
  'excel_checkin_time',
  'notes',
  'qr_token',
];

export async function analyzeImportAgainstDb(db, parsedWorkbook) {
  const existingRows = await db.all(
    `SELECT t.*, c.checked_in_at AS durable_checkin_at, c.checked_in_by_name AS durable_checkin_by
     FROM tickets t
     LEFT JOIN checkins c ON c.ticket_id = t.ticket_id`
  );
  const existingMap = new Map(existingRows.map((r) => [r.ticket_id, r]));

  const toInsert = [];
  const toUpdate = [];
  const unchanged = [];
  const preservedCheckins = [];
  const categoryBreakdown = {};
  const warnings = [];

  for (const rec of parsedWorkbook.records) {
    categoryBreakdown[rec.category_key] = (categoryBreakdown[rec.category_key] || 0) + 1;

    if (!rec.payment_status) {
      warnings.push(`Row ${rec.excelRowNum} (${rec.ticket_id}): Payment Status is blank.`);
    }
    if (!rec.booking_status) {
      warnings.push(`Row ${rec.excelRowNum} (${rec.ticket_id}): Booking Status is blank.`);
    }

    const existing = existingMap.get(rec.ticket_id);
    if (!existing) {
      toInsert.push(rec);
      continue;
    }

    const isCheckedIn = Number(existing.checked_in) === 1 || Boolean(existing.durable_checkin_at);
    if (isCheckedIn) {
      preservedCheckins.push({
        ticketId: rec.ticket_id,
        customerName: existing.customer_name || rec.customer_name,
        checkedInAt: existing.durable_checkin_at || existing.checked_in_at,
        checkedInBy: existing.durable_checkin_by || existing.checked_in_by_name,
      });
    }

    const changedFields = [];
    for (const f of COMPARE_FIELDS) {
      const oldVal = String(existing[f] ?? '').trim();
      const newVal = String(rec[f] ?? '').trim();
      // Preserve existing qr_token if new sheet does not supply one
      if (f === 'qr_token' && !newVal && oldVal) continue;
      if (oldVal !== newVal) {
        changedFields.push({ field: f, from: oldVal, to: newVal });
      }
    }

    if (changedFields.length > 0) {
      toUpdate.push({ record: rec, changedFields, isCheckedIn });
    } else {
      unchanged.push(rec);
    }
  }

  return {
    summary: {
      totalParsedTickets: parsedWorkbook.records.length,
      newTickets: toInsert.length,
      updatedTickets: toUpdate.length,
      unchangedTickets: unchanged.length,
      skippedRows: parsedWorkbook.rowErrors.length,
      duplicatesInFile: parsedWorkbook.duplicateIdsInFile.length,
      preservedCheckins: preservedCheckins.length,
      categoryBreakdown,
    },
    toInsert,
    toUpdate,
    unchanged,
    preservedCheckins,
    warnings: warnings.slice(0, 100),
  };
}

export function buildMasterTicketsWorkbook(tickets) {
  const rows = tickets.map((t) => ({
    'Booking Date': t.booking_date || '',
    'Booking Reference': t.booking_ref || '',
    'Ticket ID': t.ticket_id || '',
    'Customer Name': t.customer_name || '',
    'Mobile Number': t.mobile_number || '',
    Email: t.email || '',
    'Ticket Category': t.ticket_category || '',
    Quantity: t.quantity ?? 1,
    'Pass Number': `${t.pass_number || 1} of ${t.total_passes || 1}`,
    'Unit Price': t.unit_price ?? 0,
    'Total Amount': t.total_amount ?? 0,
    'UTR Number': t.utr_number || '',
    'Payment Method': t.payment_method || '',
    'Payment Status': t.payment_status || '',
    'Booking Status': t.booking_status || '',
    'Verified By': t.verified_by || '',
    'Check-in Status': Number(t.checked_in) === 1 ? 'CHECKED IN' : 'NOT CHECKED IN',
    'Check-in Time': t.checked_in_at || '',
    'Checked-in By Staff': t.checked_in_by_name || '',
    'Entry Revoked': Number(t.is_revoked) === 1 ? 'YES' : 'NO',
    Notes: t.notes || '',
  }));

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'Ticket Register');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

export function buildScanHistoryWorkbook(logs) {
  const rows = logs.map((l) => ({
    'Scan Time (UTC ISO)': l.scanned_at || '',
    Result: l.result || '',
    'Reason Code': l.reason_code || '',
    Message: l.message || '',
    'Ticket ID': l.ticket_id || '',
    'Booking Reference': l.booking_ref || '',
    'Customer Name': l.customer_name || '',
    Category: l.ticket_category || '',
    'Signature Status': l.signature_status || '',
    'Input Source': l.input_source || '',
    'Scanned By Staff': l.scanned_by_name || '',
    Role: l.scanned_by_role || '',
    'Previous Check-in Time': l.previous_checkin_at || '',
    'Previous Staff': l.previous_checkin_by || '',
  }));

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'Check-in History');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

export function buildSampleTemplateWorkbook() {
  const headers = [
    'Booking Date',
    'Booking Reference',
    'Ticket ID',
    'Customer Name',
    'Mobile Number',
    'Email',
    'Ticket Category',
    'Quantity',
    'Unit Price',
    'Total Amount',
    'UTR Number',
    'Payment Method',
    'Payment Status',
    'Booking Status',
    'Verified By',
    'Check-in Status',
    'Check-in Time',
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([headers]);
  XLSX.utils.book_append_sheet(wb, ws, 'Ticket Register');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}
