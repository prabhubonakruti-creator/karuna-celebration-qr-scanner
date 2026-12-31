import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { closeDatabase, initDatabase } from './db.js';
import { getSignatureConfigStatus } from './qr.js';
import healthRoutes from './routes/healthRoutes.js';
import authRoutes from './routes/authRoutes.js';
import scanRoutes from './routes/scanRoutes.js';
import adminRoutes from './routes/adminRoutes.js';

export async function createServer() {
  const db = await initDatabase();
  const app = express();

  app.set('trust proxy', 1);
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    })
  );
  app.use(
    cors({
      origin: config.corsOrigin === '*' ? true : config.corsOrigin.split(',').map((s) => s.trim()),
      credentials: true,
    })
  );
  app.use(express.json({ limit: '2mb' }));

  // API routes
  app.use('/api/health', healthRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api/scan', scanRoutes);
  app.use('/api/admin', adminRoutes);

  // Unknown API routes return JSON 404
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Serve built React frontend in production / standalone mode
  if (fs.existsSync(config.clientDistDir)) {
    app.use(express.static(config.clientDistDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(config.clientDistDir, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.json({
        message: 'Karuna Celebration 2027 QR Verification API is running.',
        hint: 'Run `npm run build` to build the frontend UI.',
      });
    });
  }

  // Multer / generic error handler
  app.use((err, _req, res, _next) => {
    if (err?.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'Uploaded file is too large.' });
    }
    return res.status(400).json({ error: err?.message || 'Unexpected server error.' });
  });

  return { app, db };
}

async function start() {
  const { app, db } = await createServer();
  const server = app.listen(config.port, '0.0.0.0', () => {
    const sig = getSignatureConfigStatus();
    console.log('');
    console.log('===============================================================');
    console.log('  KARUNA CELEBRATION 2027 - STANDALONE QR VERIFICATION SYSTEM');
    console.log('===============================================================');
    console.log(`  URL:       http://localhost:${config.port}`);
    console.log(`  Database:  ${db.dialect === 'postgres' ? 'PostgreSQL (managed)' : `SQLite WAL (${config.sqlitePath})`}`);
    console.log(`  QR Verify: ${sig.label}`);
    console.log(`  Bootstrap Admin: ${config.defaultAdminUser} / (set via DEFAULT_ADMIN_PASSWORD)`);
    console.log(`  Bootstrap Staff: ${config.defaultStaffUser} / (set via DEFAULT_STAFF_PASSWORD)`);
    console.log('===============================================================');
    console.log('');
  });

  const shutdown = async () => {
    console.log('\nShutting down gracefully...');
    server.close(async () => {
      await closeDatabase();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

// Only auto-start when executed directly (not imported by tests)
const currentFilePath = fileURLToPath(import.meta.url);
const isDirectRun =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]).toLowerCase() === path.resolve(currentFilePath).toLowerCase();

if (isDirectRun) {
  start().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
