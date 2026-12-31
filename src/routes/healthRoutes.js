import { Router } from 'express';
import { getDb } from '../db.js';
import { getSignatureConfigStatus } from '../qr.js';

const router = Router();

router.get('/', async (_req, res) => {
  try {
    const db = getDb();
    const ticketCount = await db.get('SELECT COUNT(*) AS cnt FROM tickets');
    const checkinCount = await db.get('SELECT COUNT(*) AS cnt FROM checkins');
    res.json({
      ok: true,
      service: 'Karuna Celebration 2027 QR Verification System',
      database: db.dialect,
      ticketsLoaded: Number(ticketCount?.cnt || 0),
      entriesCompleted: Number(checkinCount?.cnt || 0),
      signatureVerification: getSignatureConfigStatus().configured ? 'active' : 'register_match_only',
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    res.status(503).json({ ok: false, error: err.message });
  }
});

export default router;
