import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { getDb } from '../db.js';
import { hashPassword, logAudit, requireAuth, signAuthToken, verifyPassword } from '../auth.js';
import { getSignatureConfigStatus } from '../qr.js';

const router = Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Please wait a few minutes and try again.' },
});

router.post('/login', loginLimiter, async (req, res) => {
  try {
    const username = String(req.body?.username || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required.' });
    }

    const db = getDb();
    const user = await db.get('SELECT * FROM users WHERE username = ?', [username]);
    if (!user || Number(user.is_active) !== 1) {
      return res.status(401).json({ error: 'Invalid username or password.' });
    }

    const ok = await verifyPassword(password, user.password_hash);
    if (!ok) {
      return res.status(401).json({ error: 'Invalid username or password.' });
    }

    const token = signAuthToken(user);
    await logAudit(db, {
      actor: { id: Number(user.id), fullName: user.full_name, role: user.role },
      action: 'USER_LOGIN',
      entityType: 'user',
      entityId: user.id,
      details: { username: user.username },
    });

    return res.json({
      token,
      user: {
        id: Number(user.id),
        username: user.username,
        fullName: user.full_name,
        role: user.role,
      },
      signatureStatus: getSignatureConfigStatus(),
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Login failed.' });
  }
});

router.get('/me', requireAuth, async (req, res) => {
  res.json({
    user: req.user,
    signatureStatus: getSignatureConfigStatus(),
  });
});

router.post('/change-password', requireAuth, async (req, res) => {
  try {
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');
    if (newPassword.length < 8) {
      return res.status(400).json({ error: 'New password must be at least 8 characters long.' });
    }

    const db = getDb();
    const user = await db.get('SELECT * FROM users WHERE id = ?', [req.user.id]);
    const ok = await verifyPassword(currentPassword, user?.password_hash);
    if (!ok) {
      return res.status(400).json({ error: 'Current password is incorrect.' });
    }

    const hash = await hashPassword(newPassword);
    await db.run('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', [
      hash,
      new Date().toISOString(),
      req.user.id,
    ]);

    await logAudit(db, {
      actor: req.user,
      action: 'PASSWORD_CHANGED',
      entityType: 'user',
      entityId: req.user.id,
    });

    return res.json({ ok: true, message: 'Password updated successfully.' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

export default router;
