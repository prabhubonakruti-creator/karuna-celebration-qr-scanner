import crypto from 'node:crypto';
import { config } from './config.js';

/**
 * Observed existing Karuna Celebration 2027 QR token format:
 *   KC27:KC2027:KC27-0019-01-9AC2:AEF7880D5B75:81631525508B8444987C
 *   KC27:KC2027:KC27-0007-01-1F46:97A824C0AA1B:F37AFC6146F3E7BADCEC
 *
 * Structure:
 *   [0] prefix    = "KC27"
 *   [1] event     = "KC2027"
 *   [2] ticketId  = e.g. "KC27-0019-01-9AC2" (KC27-<bookingSeq>-<passNum>-<4hex>)
 *   [3] nonce     = 12 uppercase hex chars (e.g. "AEF7880D5B75")
 *   [4] signature = 20 uppercase hex chars (e.g. "81631525508B8444987C")
 */

const TICKET_ID_STRICT_RE = /^KC27-\d{4}-\d{2}-[A-F0-9]{4}$/;
const TICKET_ID_LOOSE_RE = /^[A-Z0-9][A-Z0-9\-_]{3,40}$/;
const NONCE_RE = /^[A-F0-9]{12}$/;
const SIGNATURE_RE = /^[A-F0-9]{16,64}$/;

export function getSignatureConfigStatus() {
  const configured =
    Boolean(config.qrSigningSecret) &&
    config.qrSignatureMode &&
    config.qrSignatureMode !== 'disabled';

  return {
    configured,
    mode: configured ? config.qrSignatureMode : 'disabled',
    requireSignature: config.requireQrSignature,
    expectedSignatureLength: config.qrSignatureLength,
    label: configured
      ? `Cryptographic Verification Active (${config.qrSignatureMode})`
      : 'Register Match Only (Original Signing Secret Not Configured)',
    limitationNote: configured
      ? null
      : 'The original Karuna Celebration booking application source code and QR signing secret were not available in this workspace. QR structure (5-part KC27 format) is validated and matched against the imported Excel register, and stored QR tokens are exact-matched when present. Configure QR_SIGNING_SECRET and QR_SIGNATURE_MODE on the server to enable HMAC signature verification.',
  };
}

/**
 * Parse raw scanned QR payload or manual ticket ID input.
 */
export function parseScanInput(rawInput, inputSource = 'qr_scan') {
  const cleaned = String(rawInput ?? '').replace(/[\r\n\t]+/g, '').trim();

  if (!cleaned) {
    return {
      ok: false,
      errorCode: 'EMPTY_PAYLOAD',
      reason: 'QR payload is empty.',
      rawPayload: '',
      isQrToken: false,
    };
  }

  // Case 1: Full colon-delimited QR payload (contains ':')
  if (cleaned.includes(':')) {
    const parts = cleaned.split(':').map((p) => p.trim());
    if (parts.length !== 5) {
      return {
        ok: false,
        errorCode: 'MALFORMED_QR',
        reason: `QR payload is malformed (expected 5 colon-separated parts, received ${parts.length}).`,
        rawPayload: cleaned,
        isQrToken: true,
      };
    }

    const [prefixRaw, eventRaw, ticketIdRaw, nonceRaw, sigRaw] = parts;
    const prefix = prefixRaw.toUpperCase();
    const event = eventRaw.toUpperCase();
    const ticketId = ticketIdRaw.toUpperCase();
    const nonce = nonceRaw.toUpperCase();
    const signature = sigRaw.toUpperCase();

    if (prefix !== 'KC27' || event !== 'KC2027') {
      return {
        ok: false,
        errorCode: 'MALFORMED_QR',
        reason: `QR payload is malformed or belongs to a different event (${prefix}:${event}).`,
        rawPayload: cleaned,
        isQrToken: true,
      };
    }

    if (!TICKET_ID_LOOSE_RE.test(ticketId)) {
      return {
        ok: false,
        errorCode: 'MALFORMED_QR',
        reason: 'QR payload is malformed (invalid Ticket ID segment).',
        rawPayload: cleaned,
        isQrToken: true,
      };
    }

    if (!NONCE_RE.test(nonce)) {
      return {
        ok: false,
        errorCode: 'MALFORMED_QR',
        reason: 'QR payload is malformed (invalid 12-hex nonce segment).',
        rawPayload: cleaned,
        isQrToken: true,
      };
    }

    if (!SIGNATURE_RE.test(signature) || signature.length !== config.qrSignatureLength) {
      return {
        ok: false,
        errorCode: 'MALFORMED_QR',
        reason: `QR payload is malformed (expected ${config.qrSignatureLength}-character hex signature segment).`,
        rawPayload: cleaned,
        isQrToken: true,
      };
    }

    return {
      ok: true,
      isQrToken: true,
      inputSource,
      rawPayload: cleaned,
      normalizedToken: `${prefix}:${event}:${ticketId}:${nonce}:${signature}`,
      prefix,
      event,
      ticketId,
      nonce,
      signature,
      strictTicketIdMatch: TICKET_ID_STRICT_RE.test(ticketId),
    };
  }

  // Case 2: Manual Ticket ID entry (or bare ticket ID passed via search)
  const candidateId = cleaned.toUpperCase();
  if (inputSource === 'qr_scan') {
    // Camera scanned a non-KC27 barcode/URL/text (e.g., plain URL or random text)
    return {
      ok: false,
      errorCode: 'MALFORMED_QR',
      reason: 'QR payload is malformed (not a valid Karuna Celebration KC27 ticket QR code).',
      rawPayload: cleaned,
      isQrToken: true,
    };
  }

  if (!TICKET_ID_LOOSE_RE.test(candidateId)) {
    return {
      ok: false,
      errorCode: 'MALFORMED_TICKET_ID',
      reason: 'Ticket ID format is invalid.',
      rawPayload: cleaned,
      isQrToken: false,
    };
  }

  return {
    ok: true,
    isQrToken: false,
    inputSource,
    rawPayload: cleaned,
    normalizedToken: null,
    prefix: null,
    event: null,
    ticketId: candidateId,
    nonce: null,
    signature: null,
    strictTicketIdMatch: TICKET_ID_STRICT_RE.test(candidateId),
  };
}

function computeExpectedSignature(parsed) {
  const secret = config.qrSigningSecret;
  const mode = config.qrSignatureMode;
  const len = config.qrSignatureLength || 20;

  let message;
  switch (mode) {
    case 'hmac_sha256_prefix4':
      message = `${parsed.prefix}:${parsed.event}:${parsed.ticketId}:${parsed.nonce}`;
      break;
    case 'hmac_sha256_prefix3':
      message = `${parsed.event}:${parsed.ticketId}:${parsed.nonce}`;
      break;
    case 'hmac_sha256_ticket_nonce':
      message = `${parsed.ticketId}:${parsed.nonce}`;
      break;
    case 'hmac_sha256_custom':
      message = config.qrSignatureTemplate
        .replaceAll('{prefix}', parsed.prefix)
        .replaceAll('{event}', parsed.event)
        .replaceAll('{ticketId}', parsed.ticketId)
        .replaceAll('{nonce}', parsed.nonce);
      break;
    default:
      return null;
  }

  return crypto
    .createHmac('sha256', secret)
    .update(message, 'utf8')
    .digest('hex')
    .slice(0, len)
    .toUpperCase();
}

function safeHexEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verify QR signature cryptographically (when configured) and/or against stored qr_token.
 * Returns:
 *   status:
 *     - VERIFIED_CRYPTO        : HMAC signature verified with server secret
 *     - VERIFIED_STORED_TOKEN  : Exact full QR payload matched stored DB qr_token (no HMAC secret configured)
 *     - FAILED_CRYPTO          : HMAC signature mismatch (INVALID!)
 *     - FAILED_TOKEN_MISMATCH  : QR payload differs from stored DB qr_token (INVALID!)
 *     - UNVERIFIED_NO_SECRET   : 5-part format valid, register matched, HMAC secret not configured
 *     - NOT_APPLICABLE_MANUAL  : Manual Ticket ID lookup (no QR signature supplied)
 */
export function verifyQrAuthenticity(parsed, ticketRecord) {
  if (!parsed.isQrToken) {
    return {
      ok: !config.requireQrSignature,
      status: 'NOT_APPLICABLE_MANUAL',
      badge: 'Manual Ticket ID Lookup',
      detail: config.requireQrSignature
        ? 'Strict QR signature verification is enabled; manual entry requires a signed QR scan.'
        : 'Checked via manual Ticket ID search against imported register (no QR signature scanned).',
    };
  }

  const cryptoConfigured =
    Boolean(config.qrSigningSecret) &&
    config.qrSignatureMode &&
    config.qrSignatureMode !== 'disabled';

  // 1. Check stored exact qr_token if present on the ticket record
  const storedToken = ticketRecord?.qr_token
    ? String(ticketRecord.qr_token).trim().toUpperCase()
    : '';

  if (storedToken && storedToken !== parsed.normalizedToken) {
    return {
      ok: false,
      status: 'FAILED_TOKEN_MISMATCH',
      badge: 'QR Token Mismatch',
      detail: 'Signature verification failed. Scanned QR payload does not match the registered token for this Ticket ID.',
    };
  }

  // 2. Cryptographic HMAC verification if configured on server
  if (cryptoConfigured) {
    const expected = computeExpectedSignature(parsed);
    if (!expected || !safeHexEqual(expected, parsed.signature)) {
      return {
        ok: false,
        status: 'FAILED_CRYPTO',
        badge: 'Signature Verification Failed',
        detail: 'Signature verification failed. The QR code signature is invalid or tampered.',
      };
    }
    return {
      ok: true,
      status: 'VERIFIED_CRYPTO',
      badge: 'Cryptographically Verified',
      detail: `HMAC signature verified using server secret (${config.qrSignatureMode}).`,
    };
  }

  // 3. Stored exact token matched (even without HMAC secret)
  if (storedToken && storedToken === parsed.normalizedToken) {
    return {
      ok: !config.requireQrSignature,
      status: 'VERIFIED_STORED_TOKEN',
      badge: 'Exact QR Token Match',
      detail: 'Full 5-part QR payload matches the stored ticket token. HMAC signing secret is not configured on this server.',
    };
  }

  // 4. Register match only — explicitly distinguish from cryptographic verification!
  if (config.requireQrSignature) {
    return {
      ok: false,
      status: 'UNVERIFIED_NO_SECRET',
      badge: 'Signature Required',
      detail: 'Signature verification failed: server is in strict mode but QR_SIGNING_SECRET is not configured.',
    };
  }

  return {
    ok: true,
    status: 'UNVERIFIED_NO_SECRET',
    badge: 'Register Match Only',
    detail: 'Ticket ID matched the imported Excel register and QR format is valid. Cryptographic signature verification is not configured (original signing secret unavailable).',
  };
}
