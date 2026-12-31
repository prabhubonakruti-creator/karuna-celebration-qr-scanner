import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import { config } from './config.js';
import { getSchemaStatements } from './schema.js';

const { Pool } = pg;

function toPgPlaceholders(sql) {
  let idx = 0;
  return sql.replace(/\?/g, () => `$${++idx}`);
}

class SqliteAdapter {
  constructor(filePath) {
    this.dialect = 'sqlite';
    this.filePath = filePath;
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new DatabaseSync(filePath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = FULL;');
    this.db.exec('PRAGMA busy_timeout = 8000;');
    this.db.exec('PRAGMA foreign_keys = ON;');
  }

  async init() {
    for (const stmt of getSchemaStatements(false)) {
      this.db.exec(stmt);
    }
  }

  async get(sql, params = []) {
    return this.db.prepare(sql).get(...params) || null;
  }

  async all(sql, params = []) {
    return this.db.prepare(sql).all(...params);
  }

  async run(sql, params = []) {
    const info = this.db.prepare(sql).run(...params);
    return {
      changes: Number(info.changes || 0),
      lastInsertRowid: info.lastInsertRowid !== undefined ? Number(info.lastInsertRowid) : null,
    };
  }

  async exec(sql) {
    this.db.exec(sql);
  }

  async transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const tx = {
        dialect: 'sqlite',
        get: async (sql, params = []) => this.db.prepare(sql).get(...params) || null,
        all: async (sql, params = []) => this.db.prepare(sql).all(...params),
        run: async (sql, params = []) => {
          const info = this.db.prepare(sql).run(...params);
          return {
            changes: Number(info.changes || 0),
            lastInsertRowid: info.lastInsertRowid !== undefined ? Number(info.lastInsertRowid) : null,
          };
        },
        insertIgnore: async (sql, params = []) => {
          const info = this.db.prepare(sql).run(...params);
          return Number(info.changes || 0) > 0;
        },
      };
      const result = await fn(tx);
      this.db.exec('COMMIT;');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK;');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  async close() {
    try {
      this.db.close();
    } catch {
      // ignore close error
    }
  }
}

class PostgresAdapter {
  constructor(connectionString, useSsl) {
    this.dialect = 'postgres';
    this.pool = new Pool({
      connectionString,
      ssl: useSsl ? { rejectUnauthorized: false } : false,
      max: 15,
    });
  }

  async init() {
    for (const stmt of getSchemaStatements(true)) {
      await this.pool.query(stmt);
    }
  }

  async get(sql, params = []) {
    const res = await this.pool.query(toPgPlaceholders(sql), params);
    return res.rows[0] || null;
  }

  async all(sql, params = []) {
    const res = await this.pool.query(toPgPlaceholders(sql), params);
    return res.rows;
  }

  async run(sql, params = []) {
    let pgSql = toPgPlaceholders(sql);
    const isInsert = /^\s*INSERT\s+/i.test(pgSql) && !/\bRETURNING\b/i.test(pgSql) && !/\bON\s+CONFLICT\b/i.test(pgSql);
    if (isInsert) {
      try {
        const res = await this.pool.query(`${pgSql} RETURNING id`, params);
        return {
          changes: res.rowCount || 0,
          lastInsertRowid: res.rows[0]?.id !== undefined ? Number(res.rows[0].id) : null,
        };
      } catch {
        // Table may not have an `id` column (e.g. checkins)
      }
    }
    const res = await this.pool.query(pgSql, params);
    return { changes: res.rowCount || 0, lastInsertRowid: null };
  }

  async exec(sql) {
    await this.pool.query(sql);
  }

  async transaction(fn) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const tx = {
        dialect: 'postgres',
        get: async (sql, params = []) => {
          const res = await client.query(toPgPlaceholders(sql), params);
          return res.rows[0] || null;
        },
        all: async (sql, params = []) => {
          const res = await client.query(toPgPlaceholders(sql), params);
          return res.rows;
        },
        run: async (sql, params = []) => {
          let pgSql = toPgPlaceholders(sql);
          const isInsert =
            /^\s*INSERT\s+/i.test(pgSql) &&
            !/\bRETURNING\b/i.test(pgSql) &&
            !/\bON\s+CONFLICT\b/i.test(pgSql) &&
            !/\bINTO\s+checkins\b/i.test(pgSql);
          if (isInsert) {
            const res = await client.query(`${pgSql} RETURNING id`, params);
            return {
              changes: res.rowCount || 0,
              lastInsertRowid: res.rows[0]?.id !== undefined ? Number(res.rows[0].id) : null,
            };
          }
          const res = await client.query(pgSql, params);
          return { changes: res.rowCount || 0, lastInsertRowid: null };
        },
        insertIgnore: async (sql, params = []) => {
          const pgSql = toPgPlaceholders(sql);
          const res = await client.query(pgSql, params);
          return (res.rowCount || 0) > 0;
        },
      };
      const result = await fn(tx);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    } finally {
      client.release();
    }
  }

  async close() {
    await this.pool.end();
  }
}

let dbInstance = null;

export async function initDatabase() {
  if (dbInstance) return dbInstance;
  dbInstance = config.isPostgres
    ? new PostgresAdapter(config.databaseUrl, config.databaseSsl)
    : new SqliteAdapter(config.sqlitePath);

  await dbInstance.init();
  await seedBootstrapUsers(dbInstance);
  return dbInstance;
}

export function getDb() {
  if (!dbInstance) {
    throw new Error('Database has not been initialized yet.');
  }
  return dbInstance;
}

export async function closeDatabase() {
  if (dbInstance) {
    await dbInstance.close();
    dbInstance = null;
  }
}

async function seedBootstrapUsers(db) {
  const row = await db.get('SELECT COUNT(*) AS cnt FROM users');
  if (Number(row?.cnt || 0) > 0) return;

  const now = new Date().toISOString();
  const adminHash = await bcrypt.hash(config.defaultAdminPassword, 10);
  const staffHash = await bcrypt.hash(config.defaultStaffPassword, 10);

  await db.run(
    `INSERT INTO users (username, password_hash, full_name, role, is_active, created_at, updated_at)
     VALUES (?, ?, ?, 'admin', 1, ?, ?)`,
    [config.defaultAdminUser.toLowerCase(), adminHash, config.defaultAdminName, now, now]
  );

  await db.run(
    `INSERT INTO users (username, password_hash, full_name, role, is_active, created_at, updated_at)
     VALUES (?, ?, ?, 'staff', 1, ?, ?)`,
    [config.defaultStaffUser.toLowerCase(), staffHash, config.defaultStaffName, now, now]
  );

  await db.run(
    `INSERT INTO audit_logs (actor_user_id, actor_name, actor_role, action, entity_type, entity_id, details_json, created_at)
     VALUES (NULL, 'System', 'admin', 'BOOTSTRAP_USERS_CREATED', 'users', NULL, ?, ?)`,
    [
      JSON.stringify({
        adminUsername: config.defaultAdminUser.toLowerCase(),
        staffUsername: config.defaultStaffUser.toLowerCase(),
      }),
      now,
    ]
  );
}
