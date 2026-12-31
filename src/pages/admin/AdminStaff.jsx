import { useEffect, useState } from 'react';
import { UserPlus, KeyRound, Shield, CheckCircle2, Ban } from 'lucide-react';
import { apiRequest } from '../../api.js';
import { formatDateTimeIST } from '../../utils/format.js';

export default function AdminStaff({ currentUser }) {
  const [users, setUsers] = useState([]);
  const [form, setForm] = useState({ username: '', fullName: '', password: '', role: 'staff' });
  const [resetTarget, setResetTarget] = useState(null);
  const [newPassword, setNewPassword] = useState('');
  const [toast, setToast] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    load();
  }, []);

  async function load() {
    const data = await apiRequest('/api/admin/staff');
    setUsers(data.users || []);
  }

  async function handleCreate(e) {
    e.preventDefault();
    setError('');
    setToast('');
    try {
      await apiRequest('/api/admin/staff', { method: 'POST', body: form });
      setToast(`Account "${form.username}" created successfully.`);
      setForm({ username: '', fullName: '', password: '', role: 'staff' });
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleToggleActive(u) {
    setError('');
    setToast('');
    try {
      await apiRequest(`/api/admin/staff/${u.id}`, {
        method: 'PATCH',
        body: { isActive: Number(u.is_active) !== 1 },
      });
      setToast(`Updated status for ${u.username}.`);
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleResetPass(e) {
    e.preventDefault();
    setError('');
    try {
      await apiRequest(`/api/admin/staff/${resetTarget.id}`, {
        method: 'PATCH',
        body: { newPassword },
      });
      setToast(`Password updated for ${resetTarget.username}.`);
      setResetTarget(null);
      setNewPassword('');
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="stack">
      <div>
        <h2 style={{ fontSize: '1.35rem', fontWeight: 800, color: '#f4d67a' }}>
          Manage Staff &amp; Admin Accounts
        </h2>
        <div className="muted">
          Staff accounts can only scan tickets, search tickets, and view their own scan history.
        </div>
      </div>

      {toast && <div className="notice-banner ok">{toast}</div>}
      {error && <div className="notice-banner error">{error}</div>}

      <div className="card card-gold">
        <div className="card-title" style={{ marginBottom: 12 }}>
          <UserPlus size={18} /> Create New Account
        </div>
        <form onSubmit={handleCreate} className="grid-2">
          <div className="field">
            <label>Username</label>
            <input
              className="input"
              required
              placeholder="e.g. gate2"
              value={form.username}
              onChange={(e) => setForm({ ...form, username: e.target.value })}
            />
          </div>
          <div className="field">
            <label>Full Name</label>
            <input
              className="input"
              required
              placeholder="e.g. Gate 2 Volunteer"
              value={form.fullName}
              onChange={(e) => setForm({ ...form, fullName: e.target.value })}
            />
          </div>
          <div className="field">
            <label>Initial Password (min 8 chars)</label>
            <input
              className="input"
              type="password"
              required
              minLength={8}
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
            />
          </div>
          <div className="field">
            <label>Role</label>
            <select className="select" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
              <option value="staff">Staff (Scanner Only)</option>
              <option value="admin">Administrator (Full Access)</option>
            </select>
          </div>
          <div style={{ gridColumn: '1 / -1' }}>
            <button type="submit" className="btn btn-gold">
              <UserPlus size={16} /> Create Account
            </button>
          </div>
        </form>
      </div>

      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="table-wrap" style={{ border: 'none' }}>
          <table>
            <thead>
              <tr>
                <th>Username</th>
                <th>Full Name</th>
                <th>Role</th>
                <th>Status</th>
                <th>Valid / Dup / Invalid</th>
                <th>Created</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="mono">{u.username}</td>
                  <td style={{ fontWeight: 600 }}>{u.full_name}</td>
                  <td>
                    <span className={`role-chip ${u.role === 'staff' ? 'staff' : ''}`}>
                      <Shield size={11} style={{ marginRight: 3, verticalAlign: 'middle' }} />
                      {u.role}
                    </span>
                  </td>
                  <td>
                    {Number(u.is_active) === 1 ? (
                      <span className="badge badge-valid"><CheckCircle2 size={12} /> Active</span>
                    ) : (
                      <span className="badge badge-invalid"><Ban size={12} /> Disabled</span>
                    )}
                  </td>
                  <td style={{ fontSize: '0.8rem' }}>
                    <span className="text-valid">{u.valid_scans}</span> /{' '}
                    <span className="text-danger">{u.duplicate_scans}</span> /{' '}
                    <span className="muted">{u.invalid_scans}</span>
                  </td>
                  <td className="muted" style={{ fontSize: '0.76rem', whiteSpace: 'nowrap' }}>
                    {formatDateTimeIST(u.created_at)}
                  </td>
                  <td>
                    <div className="row" style={{ flexWrap: 'nowrap', gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        title="Reset password"
                        onClick={() => {
                          setResetTarget(u);
                          setNewPassword('');
                        }}
                      >
                        <KeyRound size={14} />
                      </button>
                      {u.id !== currentUser?.id && (
                        <button
                          type="button"
                          className={`btn btn-sm ${Number(u.is_active) === 1 ? 'btn-danger' : 'btn-outline'}`}
                          onClick={() => handleToggleActive(u)}
                        >
                          {Number(u.is_active) === 1 ? 'Disable' : 'Enable'}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {resetTarget && (
        <div className="modal-backdrop">
          <div className="modal-box" style={{ maxWidth: 420 }}>
            <h3 style={{ color: '#f4d67a', marginBottom: 10 }}>
              Reset Password for <span className="mono">{resetTarget.username}</span>
            </h3>
            <form onSubmit={handleResetPass} className="stack-sm">
              <div className="field">
                <label>New Password (min 8 chars)</label>
                <input
                  className="input"
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
              </div>
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-ghost" onClick={() => setResetTarget(null)}>Cancel</button>
                <button type="submit" className="btn btn-gold">Update Password</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
