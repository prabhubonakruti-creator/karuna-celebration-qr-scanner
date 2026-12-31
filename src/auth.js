import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { config } from './config.js';
import { getDb } from './db.js';

export function signAuthToken(user) {
  return jwt.sign(
    {
      sub: user.id,
      username: user.username,
      role: user.role,
      fullName: user.full_name,
    },
    config.jwtSecret,
    { expiresIn: config.jwtExpiresIn }
  );
}

export async function verifyPassword(plain, hash) {
  return bcrypt.compare(String(plain || ''), String(hash || ''));
}

export async function hashPassword(plain) {
  return bcrypt.hash(String(plain), 10);
}

export async function requireAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      return res.status(401).json({ error: 'Authentication required. Please log in.' });
    }
    const payload = jwt.verify(token, config.jwtSecret);
    const db = getDb();
    const user = await db.get(
      'SELECT id, username, full_name, role, is_active FROM users WHERE id = ?',
      [payload.sub]
    );
    if (!user || Number(user.is_active) !== 1) {
      return res.status(401).json({ error: 'Account is inactive or no longer exists.' });
    }
    req.user = {
      id: Number(user.id),
      username: user.username,
      fullName: user.full_name,
      role: user.role,
    };
    return next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired session. Please log in again.' });
  }
}

export function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Administrator permission required.' });
  }
  return next();
}

export async function logAudit(dbOrTx, { actor, action, entityType, entityId = null, details = null }) {
  const now = new Date().toISOString();
  await dbOrTx.run(
    `INSERT INTO audit_logs (actor_user_id, actor_name, actor_role, action, entity_type, entity_id, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      actor?.id ?? null,
      actor?.fullName || actor?.username || 'System',
      actor?.role || 'system',
      action,
      entityType,
      entityId ? String(entityId) : null,
      details ? JSON.stringify(details) : null,
      now,
    ]
  );
}
