import { ShieldCheck, ShieldAlert, ShieldOff, FileSearch } from 'lucide-react';

export default function SignatureBadge({ signature, compact = false }) {
  if (!signature) return null;
  const s = signature.status;

  if (s === 'VERIFIED_CRYPTO') {
    return (
      <span className="badge badge-valid" title={signature.detail}>
        <ShieldCheck size={compact ? 12 : 14} />
        {compact ? 'Crypto Verified' : signature.badge || 'Cryptographically Verified'}
      </span>
    );
  }

  if (s === 'VERIFIED_STORED_TOKEN') {
    return (
      <span className="badge badge-gold" title={signature.detail}>
        <ShieldCheck size={compact ? 12 : 14} />
        {compact ? 'Exact Token Match' : 'Exact QR Token Match (No HMAC Secret)'}
      </span>
    );
  }

  if (s === 'FAILED_CRYPTO' || s === 'FAILED_TOKEN_MISMATCH' || s === 'MALFORMED') {
    return (
      <span className="badge badge-invalid" title={signature.detail}>
        <ShieldOff size={compact ? 12 : 14} />
        {signature.badge || 'Signature Failed'}
      </span>
    );
  }

  if (s === 'NOT_APPLICABLE_MANUAL') {
    return (
      <span className="badge badge-purple" title={signature.detail}>
        <FileSearch size={compact ? 12 : 14} />
        {compact ? 'Manual Lookup' : 'Manual Ticket ID Lookup'}
      </span>
    );
  }

  return (
    <span className="badge badge-warn" title={signature.detail}>
      <ShieldAlert size={compact ? 12 : 14} />
      {compact ? 'Register Match Only' : 'Register Match Only · No Crypto Secret'}
    </span>
  );
}
