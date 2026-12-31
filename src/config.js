import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

const DATA_DIR = path.join(ROOT_DIR, 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function resolveJwtSecret() {
  if (process.env.JWT_SECRET && process.env.JWT_SECRET.trim().length >= 16) {
    return process.env.JWT_SECRET.trim();
  }
  const secretFile = path.join(DATA_DIR, '.jwt_secret');
  if (fs.existsSync(secretFile)) {
    const existing = fs.readFileSync(secretFile, 'utf8').trim();
    if (existing.length >= 32) return existing;
  }
  const generated = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(secretFile, generated, { mode: 0o600 });
  return generated;
}

function parseList(val, fallback) {
  const source = (val || fallback || '').trim();
  return source
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

const rawDbUrl = (process.env.DATABASE_URL || '').trim();
const isPostgres = rawDbUrl.startsWith('postgres://') || rawDbUrl.startsWith('postgresql://');

const sqlitePathRaw = (process.env.SQLITE_PATH || './data/karuna_scanner.db').trim();
const sqlitePath = path.isAbsolute(sqlitePathRaw)
  ? sqlitePathRaw
  : path.resolve(ROOT_DIR, sqlitePathRaw);

export const config = {
  rootDir: ROOT_DIR,
  dataDir: DATA_DIR,
  clientDistDir: path.join(ROOT_DIR, 'client', 'dist'),
  port: Number(process.env.PORT || 4100),
  nodeEnv: process.env.NODE_ENV || 'development',
  corsOrigin: process.env.CORS_ORIGIN || '*',

  jwtSecret: resolveJwtSecret(),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '18h',

  defaultAdminUser: (process.env.DEFAULT_ADMIN_USER || 'admin').trim(),
  defaultAdminPassword: process.env.DEFAULT_ADMIN_PASSWORD || 'ChangeMe@KC2027',
  defaultAdminName: (process.env.DEFAULT_ADMIN_NAME || 'Event Administrator').trim(),
  defaultStaffUser: (process.env.DEFAULT_STAFF_USER || 'gate1').trim(),
  defaultStaffPassword: process.env.DEFAULT_STAFF_PASSWORD || 'GateScan@KC2027',
  defaultStaffName: (process.env.DEFAULT_STAFF_NAME || 'Gate 1 Staff').trim(),

  isPostgres,
  databaseUrl: rawDbUrl,
  databaseSsl: String(process.env.DATABASE_SSL || 'false').toLowerCase() === 'true',
  sqlitePath,

  qrSigningSecret: (process.env.QR_SIGNING_SECRET || '').trim(),
  qrSignatureMode: (process.env.QR_SIGNATURE_MODE || 'disabled').trim().toLowerCase(),
  qrSignatureTemplate: (process.env.QR_SIGNATURE_TEMPLATE || '{prefix}:{event}:{ticketId}:{nonce}').trim(),
  qrSignatureLength: Number(process.env.QR_SIGNATURE_LENGTH || 20),
  requireQrSignature: String(process.env.REQUIRE_QR_SIGNATURE || 'false').toLowerCase() === 'true',

  eligiblePaymentStatuses: parseList(
    process.env.ELIGIBLE_PAYMENT_STATUSES,
    'verified,paid,completed,success,confirmed,approved'
  ),
  eligibleBookingStatuses: parseList(
    process.env.ELIGIBLE_BOOKING_STATUSES,
    'confirmed,active,issued,valid,approved,completed'
  ),
  blockedStatuses: parseList(
    process.env.BLOCKED_STATUSES,
    'cancelled,canceled,refunded,failed,rejected,void,expired,revoked,pending,unpaid,invalid'
  ),
};

export const TICKET_CATEGORIES = {
  STAG: {
    key: 'STAG',
    label: 'Stag Entry',
    display: 'Stag Entry – ₹399',
    unitPrice: 399,
    peoplePerPass: 1,
  },
  COUPLE: {
    key: 'COUPLE',
    label: 'Couple Entry',
    display: 'Couple Entry – ₹699',
    unitPrice: 699,
    peoplePerPass: 2,
  },
  FAMILY: {
    key: 'FAMILY',
    label: 'Family Group (5)',
    display: 'Family Group (5) – ₹1,799',
    unitPrice: 1799,
    peoplePerPass: 5,
  },
};

export function normalizeCategory(raw) {
  const s = String(raw || '').trim().toUpperCase();
  if (!s) return { key: 'UNKNOWN', label: 'Unspecified', unitPrice: 0, peoplePerPass: 1 };
  if (s.includes('FAMILY') || s.includes('GROUP')) {
    return TICKET_CATEGORIES.FAMILY;
  }
  if (s.includes('COUPLE')) {
    return TICKET_CATEGORIES.COUPLE;
  }
  if (s.includes('STAG') || s.includes('SINGLE') || s.includes('INDIVIDUAL')) {
    return TICKET_CATEGORIES.STAG;
  }
  return { key: 'OTHER', label: String(raw).trim(), unitPrice: 0, peoplePerPass: 1 };
}
