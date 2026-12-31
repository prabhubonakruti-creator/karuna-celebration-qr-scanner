import { useState } from 'react';
import { Lock, User, QrCode, AlertCircle } from 'lucide-react';
import { apiRequest, setStoredToken } from '../api.js';

export default function LoginPage({ onLogin }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = await apiRequest('/api/auth/login', {
        method: 'POST',
        body: { username, password },
      });
      setStoredToken(data.token);
      onLogin(data.user, data.signatureStatus);
    } catch (err) {
      setError(err.message || 'Sign in failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login-page">
      <div className="login-card">
        <div style={{ textAlign: 'center', marginBottom: 24 }}>
          <div
            style={{
              width: 62,
              height: 62,
              borderRadius: 18,
              display: 'grid',
              placeItems: 'center',
              margin: '0 auto 14px',
              background: 'linear-gradient(135deg, #2e1065 0%, #6d28d9 52%, #d4af37 100%)',
              boxShadow: '0 0 38px rgba(212, 175, 55, 0.3)',
            }}
          >
            <QrCode size={32} color="#fff" />
          </div>
          <h1
            style={{
              fontSize: '1.5rem',
              fontWeight: 800,
              letterSpacing: '0.04em',
              background: 'linear-gradient(90deg, #f4d67a, #d4af37)',
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
            }}
          >
            KARUNA CELEBRATION 2027
          </h1>
          <p className="muted" style={{ marginTop: 6 }}>
            Standalone Gate QR Ticket Verification System
          </p>
        </div>

        <form onSubmit={handleSubmit} className="stack-sm" style={{ gap: 14 }}>
          <div className="field">
            <label htmlFor="kc-user">Username</label>
            <div style={{ position: 'relative' }}>
              <User
                size={16}
                color="#a6a3b5"
                style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)' }}
              />
              <input
                id="kc-user"
                className="input"
                style={{ paddingLeft: 38 }}
                type="text"
                autoComplete="username"
                placeholder="Enter username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor="kc-pass">Password</label>
            <div style={{ position: 'relative' }}>
              <Lock
                size={16}
                color="#a6a3b5"
                style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)' }}
              />
              <input
                id="kc-pass"
                className="input"
                style={{ paddingLeft: 38 }}
                type="password"
                autoComplete="current-password"
                placeholder="Enter password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
          </div>

          {error && (
            <div className="notice-banner error">
              <AlertCircle size={17} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>{error}</div>
            </div>
          )}

          <button type="submit" className="btn btn-gold btn-lg" disabled={loading} style={{ marginTop: 4 }}>
            {loading ? 'Signing In...' : 'Sign In to Verification Portal'}
          </button>
        </form>

        <div
          style={{
            marginTop: 22,
            paddingTop: 14,
            borderTop: '1px solid rgba(255,255,255,0.08)',
            textAlign: 'center',
            fontSize: '0.75rem',
            color: '#a6a3b5',
            lineHeight: 1.5,
          }}
        >
          Independent gate verification database · Single-entry atomic check-in protection · Admin &amp; Staff access roles.
        </div>
      </div>
    </div>
  );
}
