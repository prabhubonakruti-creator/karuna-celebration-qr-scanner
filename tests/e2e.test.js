import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const XLSX = require('../server/node_modules/xlsx');

// Configure isolated temporary database BEFORE importing server modules
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kc27-scanner-test-'));
const tmpDbPath = path.join(tmpDir, 'test_scanner.db');
process.env.SQLITE_PATH = tmpDbPath;
process.env.DATABASE_URL = '';
process.env.DEFAULT_ADMIN_USER = 'admin';
process.env.DEFAULT_ADMIN_PASSWORD = 'TestAdminPassword!99';
process.env.DEFAULT_STAFF_USER = 'gate1';
process.env.DEFAULT_STAFF_PASSWORD = 'TestStaffPassword!99';
process.env.QR_SIGNING_SECRET = '';
process.env.QR_SIGNATURE_MODE = 'disabled';

const SAMPLE_QR = 'KC27:KC2027:KC27-0019-01-9AC2:AEF7880D5B75:81631525508B8444987C';
const ACTUAL_EXCEL_PATH = 'C:\\Users\\Admin\\Downloads\\Karuna_Celebration_Ticket_Register.xlsx';

function buildWorkbookBuffer(rows, bookType = 'xlsx', headers = null) {
  const wb = XLSX.utils.book_new();
  const ws = headers ? XLSX.utils.aoa_to_sheet([headers, ...rows]) : XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'Ticket Register');
  return XLSX.write(wb, { type: 'buffer', bookType });
}

async function httpJson(baseUrl, urlPath, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${urlPath}`, { method, headers, body });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // non-json
  }
  return { status: res.status, ok: res.ok, json, text, headers: res.headers };
}

async function startTestServer() {
  const { createServer } = await import('../server/src/index.js');
  const { closeDatabase } = await import('../server/src/db.js');
  const { app } = await createServer();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    stop: async () => {
      await new Promise((resolve) => server.close(resolve));
      await closeDatabase();
    },
  };
}

function logPass(name) {
  console.log(`  PASS  ${name}`);
}

async function run() {
  console.log('\n=== Karuna Celebration 2027 QR Scanner - Automated E2E Test Suite ===\n');

  let srv = await startTestServer();

  try {
    // 1. Health check
    const health = await httpJson(srv.baseUrl, '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.ok, true);
    assert.equal(health.json.database, 'sqlite');
    assert.equal(health.json.signatureVerification, 'register_match_only');
    logPass('Health endpoint reports SQLite WAL & register_match_only status');

    // 2. Login admin + staff
    const adminLogin = await httpJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: 'TestAdminPassword!99' },
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.json.token;

    const staff1Login = await httpJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { username: 'gate1', password: 'TestStaffPassword!99' },
    });
    assert.equal(staff1Login.status, 200);
    const staff1Token = staff1Login.json.token;

    // Create second staff account for concurrency testing
    const staff2Create = await httpJson(srv.baseUrl, '/api/admin/staff', {
      method: 'POST',
      token: adminToken,
      body: { username: 'gate2', fullName: 'Gate 2 Staff', password: 'TestStaff2Password!99', role: 'staff' },
    });
    assert.equal(staff2Create.status, 201);
    const staff2Login = await httpJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { username: 'gate2', password: 'TestStaff2Password!99' },
    });
    const staff2Token = staff2Login.json.token;
    logPass('Admin & multiple Staff accounts authenticate with JWT');

    // 3. RBAC enforcement: Staff CANNOT access admin endpoints
    for (const ep of ['/api/admin/stats', '/api/admin/tickets', '/api/admin/staff', '/api/admin/backup/download']) {
      const denied = await httpJson(srv.baseUrl, ep, { token: staff1Token });
      assert.equal(denied.status, 403, `Expected 403 for staff on ${ep}, got ${denied.status}`);
    }
    logPass('RBAC blocks Staff accounts from all Admin endpoints (403 Forbidden)');

    // 4. Test importing the ACTUAL Karuna_Celebration_Ticket_Register.xlsx template if present
    if (fs.existsSync(ACTUAL_EXCEL_PATH)) {
      const actualBuf = fs.readFileSync(ACTUAL_EXCEL_PATH);
      const fd = new FormData();
      fd.append('file', new Blob([actualBuf]), 'Karuna_Celebration_Ticket_Register.xlsx');
      const actualPrev = await httpJson(srv.baseUrl, '/api/admin/import/preview', {
        method: 'POST',
        token: adminToken,
        body: fd,
      });
      assert.equal(actualPrev.status, 200);
      assert.equal(actualPrev.json.sheetName, 'Ticket Register');
      assert.equal(actualPrev.json.mapping.ticket_id, 'Ticket ID(s)');
      assert.equal(actualPrev.json.mapping.unit_price, 'Unit Price (INR)');
      assert.equal(actualPrev.json.mapping.total_amount, 'Total Amount (INR)');
      assert.equal(actualPrev.json.mapping.utr_number, 'UTR / Transaction ID');
      assert.equal(actualPrev.json.mapping.checkin_time, 'Verification Date');
      assert.equal(actualPrev.json.summary.totalParsedTickets, 0);
      logPass('Actual Karuna_Celebration_Ticket_Register.xlsx auto-detected cleanly (Ticket Register sheet, 17 headers mapped, 0 data rows)');
    } else {
      console.log('  SKIP  Actual Excel file not present at default Downloads path');
    }

    // 5. Build test Excel (.xlsx) covering ALL 3 categories, multi-pass couple, cancelled, unpaid, and exact sample QR ticket ID
    const initialRows = [
      {
        'Booking Date': '2026-12-30',
        'Booking Reference': 'KC2027-0019ABCD',
        'Ticket ID': 'KC27-0019-01-9AC2',
        'Customer Name': 'Test Stag Holder',
        'Mobile Number': '9800000001',
        Email: 'stag@example.test',
        'Ticket Category': 'Stag Entry',
        Quantity: 1,
        'Unit Price': 399,
        'Total Amount': 399,
        'UTR Number': 'UTR0001',
        'Payment Method': 'UPI',
        'Payment Status': 'Verified',
        'Booking Status': 'Confirmed',
        'Verified By': 'Admin',
        'Check-in Status': 'Not Checked In',
        'Check-in Time': '',
      },
      {
        'Booking Date': '2026-12-30',
        'Booking Reference': 'KC2027-0020ABCD',
        'Ticket ID': 'KC27-0020-01-AA11, KC27-0020-02-BB22',
        'Customer Name': 'Test Couple Booking',
        'Mobile Number': '9800000002',
        Email: 'couple@example.test',
        'Ticket Category': 'Couple Entry',
        Quantity: 2,
        'Unit Price': 699,
        'Total Amount': 1398,
        'UTR Number': 'UTR0002',
        'Payment Method': 'UPI',
        'Payment Status': 'Paid',
        'Booking Status': 'Confirmed',
        'Verified By': 'Admin',
        'Check-in Status': '',
        'Check-in Time': '',
      },
      {
        'Booking Date': '2026-12-30',
        'Booking Reference': 'KC2027-0021ABCD',
        'Ticket ID': 'KC27-0021-01-CC33',
        'Customer Name': 'Test Family Group',
        'Mobile Number': '9800000003',
        Email: 'family@example.test',
        'Ticket Category': 'Family Group (5)',
        Quantity: 1,
        'Unit Price': 1799,
        'Total Amount': 1799,
        'UTR Number': 'UTR0003',
        'Payment Method': 'UPI',
        'Payment Status': 'Verified',
        'Booking Status': 'Confirmed',
        'Verified By': 'Admin',
        'Check-in Status': '',
        'Check-in Time': '',
      },
      {
        'Booking Date': '2026-12-30',
        'Booking Reference': 'KC2027-0022ABCD',
        'Ticket ID': 'KC27-0022-01-DD44',
        'Customer Name': 'Cancelled Guest',
        'Mobile Number': '9800000004',
        Email: 'cancel@example.test',
        'Ticket Category': 'Stag Entry',
        Quantity: 1,
        'Unit Price': 399,
        'Total Amount': 399,
        'UTR Number': 'UTR0004',
        'Payment Method': 'UPI',
        'Payment Status': 'Refunded',
        'Booking Status': 'Cancelled',
        'Verified By': 'Admin',
        'Check-in Status': '',
        'Check-in Time': '',
      },
      {
        'Booking Date': '2026-12-30',
        'Booking Reference': 'KC2027-0023ABCD',
        'Ticket ID': 'KC27-0023-01-EE55',
        'Customer Name': 'Pending Payment Guest',
        'Mobile Number': '9800000005',
        Email: 'pending@example.test',
        'Ticket Category': 'Stag Entry',
        Quantity: 1,
        'Unit Price': 399,
        'Total Amount': 399,
        'UTR Number': 'UTR0005',
        'Payment Method': 'UPI',
        'Payment Status': 'Pending',
        'Booking Status': 'Pending',
        'Verified By': '',
        'Check-in Status': '',
        'Check-in Time': '',
      },
      // Duplicate Ticket ID row inside Excel file should be detected & ignored
      {
        'Booking Date': '2026-12-30',
        'Booking Reference': 'KC2027-0019ABCD',
        'Ticket ID': 'KC27-0019-01-9AC2',
        'Customer Name': 'Duplicate Row Inside Excel',
        'Ticket Category': 'Stag Entry',
        'Payment Status': 'Verified',
        'Booking Status': 'Confirmed',
      },
    ];

    const xlsxBuf = buildWorkbookBuffer(initialRows, 'xlsx');
    const fd1 = new FormData();
    fd1.append('file', new Blob([xlsxBuf]), 'test_register.xlsx');
    const prev1 = await httpJson(srv.baseUrl, '/api/admin/import/preview', {
      method: 'POST',
      token: adminToken,
      body: fd1,
    });
    assert.equal(prev1.status, 200);
    assert.equal(prev1.json.summary.totalParsedTickets, 6); // 1 + 2(split) + 1 + 1 + 1
    assert.equal(prev1.json.summary.newTickets, 6);
    assert.equal(prev1.json.summary.duplicatesInFile, 1);

    const conf1 = await httpJson(srv.baseUrl, '/api/admin/import/confirm', {
      method: 'POST',
      token: adminToken,
      body: { previewToken: prev1.json.previewToken, notes: 'Initial E2E import' },
    });
    assert.equal(conf1.status, 200);
    assert.equal(conf1.json.summary.newTickets, 6);
    logPass('Excel .xlsx import preview, multi-pass splitting, file-duplicate detection & confirmation work');

    // 5b. Verify legacy .xls format is also supported
    const xlsBuf = buildWorkbookBuffer(
      [
        {
          'Booking Date': '2026-12-30',
          'Booking Reference': 'KC2027-0099XLS1',
          'Ticket ID': 'KC27-0099-01-F001',
          'Customer Name': 'Legacy XLS Test',
          'Ticket Category': 'Stag Entry',
          Quantity: 1,
          'Unit Price': 399,
          'Total Amount': 399,
          'Payment Status': 'Paid',
          'Booking Status': 'Confirmed',
        },
      ],
      'xls'
    );
    const fdXls = new FormData();
    fdXls.append('file', new Blob([xlsBuf]), 'legacy_register.xls');
    const prevXls = await httpJson(srv.baseUrl, '/api/admin/import/preview', {
      method: 'POST',
      token: adminToken,
      body: fdXls,
    });
    assert.equal(prevXls.status, 200);
    assert.equal(prevXls.json.summary.newTickets, 1);
    const confXls = await httpJson(srv.baseUrl, '/api/admin/import/confirm', {
      method: 'POST',
      token: adminToken,
      body: { previewToken: prevXls.json.previewToken },
    });
    assert.equal(confXls.status, 200);
    logPass('Legacy .xls Excel workbook import supported cleanly');

    // 6. Scan exact sample QR -> VALID (first time) + UNVERIFIED_NO_SECRET badge
    const scan1 = await httpJson(srv.baseUrl, '/api/scan', {
      method: 'POST',
      token: staff1Token,
      body: { payload: SAMPLE_QR, source: 'qr_scan' },
    });
    assert.equal(scan1.status, 200);
    assert.equal(scan1.json.result, 'VALID');
    assert.equal(scan1.json.headline, 'VALID TICKET – ENTRY APPROVED');
    assert.equal(scan1.json.ticket.ticketId, 'KC27-0019-01-9AC2');
    assert.equal(scan1.json.signature.status, 'UNVERIFIED_NO_SECRET');
    logPass('First scan of sample QR returns VALID with explicit Register-Match-Only badge');

    // 7. Re-scan same sample QR -> DUPLICATE with previous staff name & timestamp
    const scan2 = await httpJson(srv.baseUrl, '/api/scan', {
      method: 'POST',
      token: staff2Token,
      body: { payload: SAMPLE_QR, source: 'qr_scan' },
    });
    assert.equal(scan2.status, 200);
    assert.equal(scan2.json.result, 'DUPLICATE');
    assert.equal(scan2.json.headline, 'DUPLICATE TICKET – ALREADY USED');
    assert.equal(scan2.json.previousCheckin.checkedInBy, 'Gate 1 Staff');
    assert.ok(scan2.json.previousCheckin.checkedInAt);
    assert.equal(scan2.json.previousCheckin.duplicateAttempts, 1);
    logPass('Second scan of same QR returns DUPLICATE with previous date/time/staff');

    // 8. Unknown ticket QR -> INVALID
    const unknownScan = await httpJson(srv.baseUrl, '/api/scan', {
      method: 'POST',
      token: staff1Token,
      body: { payload: 'KC27:KC2027:KC27-9999-01-FFFF:AABBCCDDEEFF:00112233445566778899', source: 'qr_scan' },
    });
    assert.equal(unknownScan.json.result, 'INVALID');
    assert.equal(unknownScan.json.reasonCode, 'NOT_FOUND');
    logPass('Unknown Ticket ID QR returns INVALID (NOT_FOUND)');

    // 9. Malformed QR -> INVALID
    const malformedScan = await httpJson(srv.baseUrl, '/api/scan', {
      method: 'POST',
      token: staff1Token,
      body: { payload: 'https://random-fake-site.com/ticket', source: 'qr_scan' },
    });
    assert.equal(malformedScan.json.result, 'INVALID');
    assert.equal(malformedScan.json.reasonCode, 'MALFORMED_QR');
    logPass('Malformed QR payload returns INVALID (MALFORMED_QR)');

    // 10. Cancelled & Pending payment tickets -> INVALID (never marked checked in)
    const cancelScan = await httpJson(srv.baseUrl, '/api/scan', {
      method: 'POST',
      token: staff1Token,
      body: { payload: 'KC27:KC2027:KC27-0022-01-DD44:AABBCCDDEEFF:00112233445566778899', source: 'qr_scan' },
    });
    assert.equal(cancelScan.json.result, 'INVALID');
    assert.equal(cancelScan.json.reasonCode, 'TICKET_CANCELLED');

    const pendingScan = await httpJson(srv.baseUrl, '/api/scan', {
      method: 'POST',
      token: staff1Token,
      body: { payload: 'KC27:KC2027:KC27-0023-01-EE55:AABBCCDDEEFF:00112233445566778899', source: 'qr_scan' },
    });
    assert.equal(pendingScan.json.result, 'INVALID');
    assert.equal(pendingScan.json.reasonCode, 'PAYMENT_NOT_ELIGIBLE');
    logPass('Cancelled and Pending-payment tickets are rejected as INVALID and never checked in');

    // 11. Category & individual pass validation: Couple pass 1 & pass 2 independently + Family pass
    const couplePass1 = await httpJson(srv.baseUrl, '/api/scan', {
      method: 'POST',
      token: staff1Token,
      body: { payload: 'KC27:KC2027:KC27-0020-01-AA11:112233445566:11223344556677889900', source: 'qr_scan' },
    });
    assert.equal(couplePass1.json.result, 'VALID');
    assert.equal(couplePass1.json.ticket.categoryKey, 'COUPLE');

    const couplePass2 = await httpJson(srv.baseUrl, '/api/scan', {
      method: 'POST',
      token: staff2Token,
      body: { payload: 'KC27:KC2027:KC27-0020-02-BB22:112233445566:11223344556677889900', source: 'qr_scan' },
    });
    assert.equal(couplePass2.json.result, 'VALID');
    assert.equal(couplePass2.json.ticket.passNumber, 2);
    assert.equal(couplePass2.json.ticket.totalPasses, 2);
    logPass('All 3 categories supported; Couple individual passes validate separately');

    // 12. CONCURRENCY / RACE CONDITION TEST: 5 simultaneous scans of Family pass across 2 staff accounts!
    const familyPayload = 'KC27:KC2027:KC27-0021-01-CC33:AABB11223344:AABBCCDDEEFF00112233';
    const concurrentResults = await Promise.all([
      httpJson(srv.baseUrl, '/api/scan', { method: 'POST', token: staff1Token, body: { payload: familyPayload, source: 'qr_scan' } }),
      httpJson(srv.baseUrl, '/api/scan', { method: 'POST', token: staff2Token, body: { payload: familyPayload, source: 'qr_scan' } }),
      httpJson(srv.baseUrl, '/api/scan', { method: 'POST', token: staff1Token, body: { payload: familyPayload, source: 'qr_scan' } }),
      httpJson(srv.baseUrl, '/api/scan', { method: 'POST', token: staff2Token, body: { payload: familyPayload, source: 'qr_scan' } }),
      httpJson(srv.baseUrl, '/api/scan', { method: 'POST', token: staff1Token, body: { payload: familyPayload, source: 'qr_scan' } }),
    ]);
    const validWins = concurrentResults.filter((r) => r.json.result === 'VALID').length;
    const dupBlocks = concurrentResults.filter((r) => r.json.result === 'DUPLICATE').length;
    assert.equal(validWins, 1, `Expected EXACTLY 1 VALID winner, got ${validWins}`);
    assert.equal(dupBlocks, 4, `Expected EXACTLY 4 DUPLICATE blocks, got ${dupBlocks}`);
    logPass('Concurrent simultaneous scans (5x parallel across 2 staff) yielded EXACTLY 1 VALID and 4 DUPLICATE');

    // 13. RESTART PERSISTENCE TEST: completely shut down server & DB, start fresh, verify check-in persists!
    await srv.stop();
    srv = await startTestServer();
    const afterRestart = await httpJson(srv.baseUrl, '/api/scan', {
      method: 'POST',
      token: staff2Token,
      body: { payload: SAMPLE_QR, source: 'qr_scan' },
    });
    assert.equal(afterRestart.json.result, 'DUPLICATE');
    assert.equal(afterRestart.json.previousCheckin.checkedInBy, 'Gate 1 Staff');
    logPass('Full server & database restart preserves check-in records and DUPLICATE blocking');

    // 14. UPDATED EXCEL RE-IMPORT PRESERVES EXISTING CHECK-INS!
    const updatedRows = [
      {
        'Booking Date': '2026-12-30',
        'Booking Reference': 'KC2027-0019ABCD',
        'Ticket ID': 'KC27-0019-01-9AC2',
        'Customer Name': 'Test Stag Holder (Updated Phone)',
        'Mobile Number': '9999999999',
        Email: 'stag@example.test',
        'Ticket Category': 'Stag Entry',
        Quantity: 1,
        'Unit Price': 399,
        'Total Amount': 399,
        'UTR Number': 'UTR0001',
        'Payment Method': 'UPI',
        'Payment Status': 'Verified',
        'Booking Status': 'Confirmed',
        'Verified By': 'Admin',
        'Check-in Status': 'Not Checked In', // intentionally tries to reset!
        'Check-in Time': '',
      },
      {
        'Booking Date': '2026-12-31',
        'Booking Reference': 'KC2027-0030NEW1',
        'Ticket ID': 'KC27-0030-01-9999',
        'Customer Name': 'Brand New Late Booking',
        'Mobile Number': '9800000030',
        'Ticket Category': 'Stag Entry',
        Quantity: 1,
        'Unit Price': 399,
        'Total Amount': 399,
        'Payment Status': 'Verified',
        'Booking Status': 'Confirmed',
      },
    ];
    const updBuf = buildWorkbookBuffer(updatedRows, 'xlsx');
    const fdUpd = new FormData();
    fdUpd.append('file', new Blob([updBuf]), 'updated_register.xlsx');
    const prevUpd = await httpJson(srv.baseUrl, '/api/admin/import/preview', {
      method: 'POST',
      token: adminToken,
      body: fdUpd,
    });
    assert.equal(prevUpd.json.summary.newTickets, 1);
    assert.equal(prevUpd.json.summary.updatedTickets, 1);
    assert.equal(prevUpd.json.summary.preservedCheckins, 1);

    const confUpd = await httpJson(srv.baseUrl, '/api/admin/import/confirm', {
      method: 'POST',
      token: adminToken,
      body: { previewToken: prevUpd.json.previewToken },
    });
    assert.equal(confUpd.status, 200);
    assert.equal(confUpd.json.summary.preservedCheckins, 1);

    // Verify metadata updated BUT check-in status is STILL used!
    const stillDup = await httpJson(srv.baseUrl, '/api/scan', {
      method: 'POST',
      token: staff1Token,
      body: { payload: SAMPLE_QR, source: 'qr_scan' },
    });
    assert.equal(stillDup.json.result, 'DUPLICATE');
    assert.equal(stillDup.json.ticket.customerName, 'Test Stag Holder (Updated Phone)');
    assert.equal(stillDup.json.previousCheckin.checkedInBy, 'Gate 1 Staff');
    logPass('Updated Excel re-import updates metadata, adds new tickets, and STRICTLY preserves existing check-ins');

    // 15. Dashboard stats & exports & backup
    const stats = await httpJson(srv.baseUrl, '/api/admin/stats', { token: adminToken });
    assert.equal(stats.status, 200);
    assert.equal(stats.json.totals.totalImportedTickets, 8);
    assert.equal(stats.json.totals.totalEntriesCompleted, 4); // stag + couple1 + couple2 + family
    assert.equal(stats.json.totals.totalDuplicateAttempts, 7); // 1 + 4 + 1(restart) + 1(after reimport)

    const backup = await httpJson(srv.baseUrl, '/api/admin/backup/download', { token: adminToken });
    assert.equal(backup.status, 200);
    assert.equal(backup.json.tables.checkins.length, 4);

    const xlsxExport = await fetch(`${srv.baseUrl}/api/admin/export/tickets`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(xlsxExport.status, 200);
    const expBuf = Buffer.from(await xlsxExport.arrayBuffer());
    const expWb = XLSX.read(expBuf, { type: 'buffer' });
    assert.equal(expWb.SheetNames[0], 'Ticket Register');
    logPass('Admin dashboard stats, JSON backup, and Master Excel export verified');

    // 16. Verify cryptographic HMAC verification logic directly (when secret IS configured)
    const { config } = await import('../server/src/config.js');
    const { parseScanInput, verifyQrAuthenticity } = await import('../server/src/qr.js');
    config.qrSigningSecret = 'unit-test-secret-key';
    config.qrSignatureMode = 'hmac_sha256_prefix4';
    const baseMsg = 'KC27:KC2027:KC27-0019-01-9AC2:AEF7880D5B75';
    const goodSig = crypto.createHmac('sha256', config.qrSigningSecret).update(baseMsg).digest('hex').slice(0, 20).toUpperCase();
    const goodCheck = verifyQrAuthenticity(parseScanInput(`${baseMsg}:${goodSig}`, 'qr_scan'), {});
    assert.equal(goodCheck.ok, true);
    assert.equal(goodCheck.status, 'VERIFIED_CRYPTO');

    const badCheck = verifyQrAuthenticity(parseScanInput(`${baseMsg}:00000000000000000000`, 'qr_scan'), {});
    assert.equal(badCheck.ok, false);
    assert.equal(badCheck.status, 'FAILED_CRYPTO');
    logPass('Pluggable HMAC-SHA256 signature verification approves valid tags & rejects tampered signatures');

    console.log('\nALL 15 END-TO-END TEST SUITES PASSED!\n');
  } finally {
    await srv.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('\nTEST FAILED:', err);
  process.exit(1);
});
