# Karuna Celebration 2027 — Standalone QR Ticket Verification System

Completely independent gate-entry QR verification application for **Karuna Celebration 2027**. It does **not** modify, connect to, or interfere with your existing booking website, payment system, Admin Portal, or Staff Portal.

---

## Features

- **Excel Register Import (`.xlsx`, `.xls`, `.csv`)**
  - Supports both the standard 17-column register (`Booking Date`, `Booking Reference`, `Ticket ID`, `Customer Name`, `Mobile Number`, `Email`, `Ticket Category`, `Quantity`, `Unit Price`, `Total Amount`, `UTR Number`, `Payment Method`, `Payment Status`, `Booking Status`, `Verified By`, `Check-in Status`, `Check-in Time`) and the actual `Karuna_Celebration_Ticket_Register.xlsx` template headers (`Ticket ID(s)`, `Unit Price (INR)`, `Total Amount (INR)`, `UTR / Transaction ID`, `Verification Date`, `Notes`).
  - Automatically splits multiple Ticket IDs inside a single `Ticket ID(s)` cell into individual passes.
  - Full **Import Preview, Column Mapper, Validation Report, and Confirmation** before modifying the database.
  - Re-imports strictly **preserve existing check-in records** (separate durable `checkins` table).
- **Existing QR Format Support**
  - Parses and validates the observed 5-part format:
    `KC27:KC2027:<TICKET_ID>:<12-HEX-NONCE>:<20-HEX-SIGNATURE>`
    Example: `KC27:KC2027:KC27-0019-01-9AC2:AEF7880D5B75:81631525508B8444987C`
  - Extracts the actual Ticket ID (`KC27-0019-01-9AC2`) to search the imported register.
- **Mobile & Webcam QR Scanner**
  - Start/Stop Camera Scanner, Switch Front/Back Camera, Webcam Dropdown, Upload QR Image fallback, and Manual Ticket ID / QR payload check-in.
  - Pauses live feed upon scan so holding a pass steady does not spam duplicate alerts.
  - Full-screen high-contrast results:
    - **VALID TICKET – ENTRY APPROVED** (Green)
    - **DUPLICATE TICKET – ALREADY USED** (Red — shows previous date, time, staff member, and attempt count)
    - **INVALID TICKET – ENTRY NOT APPROVED** (Red — shows exact rejection reason)
- **Atomic Single-Entry Guarantee**
  - Uses database transactions (`BEGIN IMMEDIATE` on SQLite WAL, row-level `INSERT ... ON CONFLICT DO NOTHING` on PostgreSQL) and a `PRIMARY KEY` constraint on `checkins.ticket_id`.
  - Two staff members scanning the same ticket simultaneously can **never** both succeed.
  - Browser refresh or server restart never resets check-in status.
- **Role-Based Access Control (Admin & Staff)**
  - **Admin Dashboard**: KPIs, category-wise stats (`Stag Entry – ₹399`, `Couple Entry – ₹699`, `Family Group (5) – ₹1,799`), Excel import/export, ticket search & audited corrections, check-in reset (admin-only with reason), scan history & audit log exports (`.xlsx` / `.csv`), staff management, and database backup/restore.
  - **Staff Interface**: Scanner, Read-only Ticket Search, and Personal Scan History only (backend enforces `403 Forbidden` on all admin endpoints).

---

## Important Limitation: Cryptographic Signature Verification

During workspace inspection, the existing Karuna Celebration booking website source code and its QR signing secret were **not present** on this machine. Because of that:

1. By default (`QR_SIGNATURE_MODE=disabled`), the system validates the exact 5-part `KC27:KC2027:<TICKET_ID>:<12HEX>:<20HEX>` structure, matches the Ticket ID against the imported Excel register, and performs an exact full-token match whenever a `qr_token` column is imported.
2. Every scan result and dashboard banner **explicitly distinguishes** an **Excel Register Match** (`Register Match Only · No Crypto Secret`) from **Cryptographic Verification** (`Cryptographically Verified`).
3. When you obtain the original booking app's signing secret and HMAC input format, set these **server-side** environment variables (never exposed to the frontend) and restart:

```env
QR_SIGNING_SECRET=<your-original-server-secret>
QR_SIGNATURE_MODE=hmac_sha256_prefix4
# Options: disabled | hmac_sha256_prefix4 | hmac_sha256_prefix3 | hmac_sha256_ticket_nonce | hmac_sha256_custom
QR_SIGNATURE_TEMPLATE={prefix}:{event}:{ticketId}:{nonce}
QR_SIGNATURE_LENGTH=20
REQUIRE_QR_SIGNATURE=true
```

---

## Quick Start (Local Windows / Mac / Linux)

1. Install dependencies (already done in this workspace):
   ```bash
   npm run install:all
   ```
2. Optional: copy `.env.example` to `.env` and customize passwords, ports, or `DATABASE_URL`.
3. Build the frontend:
   ```bash
   npm run build
   ```
4. Start the standalone server:
   ```bash
   npm start
   ```
5. Open `http://localhost:4100`

### Default Bootstrap Accounts (Change immediately after first login!)
- **Admin**: `admin` / `ChangeMe@KC2027` (configurable via `DEFAULT_ADMIN_USER` / `DEFAULT_ADMIN_PASSWORD`)
- **Staff**: `gate1` / `GateScan@KC2027` (configurable via `DEFAULT_STAFF_USER` / `DEFAULT_STAFF_PASSWORD`)

> Note: On PowerShell systems where script execution policy blocks `npm`, use `npm.cmd` (e.g., `npm.cmd start`).

---

## Deployment on Render with Managed PostgreSQL

Do **not** rely on Render's temporary filesystem for event data. Use the included `render.yaml` Blueprint to attach a managed **PostgreSQL** database automatically:

1. Push this `Scanner Karuna` folder to its own separate Git repository.
2. In Render Dashboard → **New +** → **Blueprint** → select the repository.
3. Set `DEFAULT_ADMIN_PASSWORD`, `DEFAULT_STAFF_PASSWORD`, and (if available) `QR_SIGNING_SECRET`.
4. Render provides an **HTTPS URL** automatically (required for mobile phone camera scanning on iOS Safari and Android Chrome).

---

## Automated Verification Suite

Run the end-to-end test suite (uses an isolated temporary database — never pollutes production data):

```bash
npm test
```

Tests cover: actual Excel template auto-detection, `.xlsx` & `.xls` imports, multi-pass splitting, file-duplicate detection, sample QR scan (`VALID` then `DUPLICATE`), unknown/malformed/cancelled/pending rejections, all 3 categories, **5x parallel concurrent scan race-condition test**, full server restart persistence, updated Excel re-import check-in preservation, RBAC security, backup/export, and HMAC signature verification.
