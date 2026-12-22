import 'dotenv/config';
import mysql from 'mysql2/promise';
import type { PoolConnection } from 'mysql2/promise';

// Single shared connection pool for the whole backend. mysql2's pool handles
// reconnection/queuing on its own, so every route should import `pool` rather
// than opening its own connection.
//
// keepAlive + a short idleTimeout matter on Render's free plan: the host and the remote MySQL both
// drop quiet sockets, and a pooled connection that died while idle used to surface as an
// ECONNRESET 500 on whichever request happened to pick it up next. Idle connections are now
// recycled well before the network gets a chance to kill them.
export const pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT ?? 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
  maxIdle: 3,
  idleTimeout: 20_000,
  enableKeepAlive: true,
  keepAliveInitialDelay: 10_000,
  queueLimit: 0,
  dateStrings: true,
});

const TRANSIENT_CODES = new Set(['ECONNRESET', 'EPIPE', 'PROTOCOL_CONNECTION_LOST', 'ETIMEDOUT']);

function isTransientConnectionError(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return typeof code === 'string' && TRANSIENT_CODES.has(code);
}

function isReadOnlyStatement(sql: unknown): boolean {
  const text = typeof sql === 'string' ? sql : (sql as { sql?: string } | null)?.sql;
  return typeof text === 'string' && /^\s*(select|show)\b/i.test(text);
}

// A SELECT is safe to run twice, so if the pooled connection it landed on turns out to be dead, try
// once more on a fresh one instead of failing the request. Writes are deliberately not retried —
// if the first attempt actually reached the server a second one could apply the change twice.
const rawQuery = pool.query.bind(pool) as (...args: unknown[]) => Promise<unknown>;
pool.query = (async (...args: unknown[]) => {
  try {
    return await rawQuery(...args);
  } catch (err) {
    if (isTransientConnectionError(err) && isReadOnlyStatement(args[0])) return rawQuery(...args);
    throw err;
  }
}) as typeof pool.query;

// ── โหมดทดสอบแจ้งเตือน (ผู้ใช้ขอ 9 ธ.ค. 2569) — for the dev machine, which shares the real DB ──
// NOTIFY_ONLY_TO=E02,E06 in .env → a notification for anyone else is silently skipped (web row AND LINE), so testing
// on localhost never pings executives or staff. Unset (the VPS) = everything as normal.
// Every INSERT INTO notification in this codebase lists (id, target_employee_id, …) with both as the first two `?`.
export const NOTIFY_ONLY_TO: Set<string> | null = (() => {
  const ids = (process.env.NOTIFY_ONLY_TO ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return ids.length ? new Set(ids) : null;
})();
export const notifyAllowed = (employeeId: string | null | undefined) => !NOTIFY_ONLY_TO || (!!employeeId && NOTIFY_ONLY_TO.has(employeeId));
function blockedNotification(args: unknown[]): boolean {
  if (!NOTIFY_ONLY_TO) return false;
  const sql = typeof args[0] === 'string' ? args[0] : (args[0] as { sql?: string } | null)?.sql;
  if (typeof sql !== 'string' || !/^\s*INSERT\s+INTO\s+notification\b/i.test(sql)) return false;
  const params = Array.isArray(args[1]) ? args[1] : [];
  return !notifyAllowed(typeof params[1] === 'string' ? params[1] : null);
}
const SKIPPED = [{ affectedRows: 0, insertId: 0, warningStatus: 0 }, undefined];
if (NOTIFY_ONLY_TO) {
  const q = pool.query;
  pool.query = ((...args: unknown[]) => (blockedNotification(args) ? Promise.resolve(SKIPPED) : (q as (...a: unknown[]) => Promise<unknown>)(...args))) as typeof pool.query;
  console.log(`⚠️ โหมดทดสอบแจ้งเตือน: ส่งแจ้งเตือนเฉพาะ ${[...NOTIFY_ONLY_TO].join(', ')}`);
}

// ── จุดแดงของงาน (22 ธ.ค. 2569): after a notification row is written, link it to its task (server/lib/notificationTask.ts).
// Inside a transaction the ids are collected and linked after commit, when the row is actually visible.
function insertedNotificationId(args: unknown[]): string | null {
  const sql = typeof args[0] === 'string' ? args[0] : (args[0] as { sql?: string } | null)?.sql;
  if (typeof sql !== 'string' || !/^\s*INSERT\s+INTO\s+notification\b/i.test(sql)) return null;
  const params = Array.isArray(args[1]) ? args[1] : [];
  return typeof params[0] === 'string' ? params[0] : null;
}
function linkLater(ids: string[]) {
  if (!ids.length) return;
  void import('./lib/notificationTask.ts').then(({ linkNotificationTask }) => Promise.all(ids.map(linkNotificationTask))).catch(() => {});
}
{
  const q = pool.query;
  pool.query = (async (...args: unknown[]) => {
    const result = await (q as (...a: unknown[]) => Promise<unknown>)(...args);
    const nid = insertedNotificationId(args);
    if (nid && result !== SKIPPED) linkLater([nid]);
    return result;
  }) as typeof pool.query;
}

// Runs `work` on a single connection inside a transaction — committed if it resolves, rolled back if
// it throws. For multi-statement changes that must not be left half-applied.
export async function withTransaction<T>(work: (conn: PoolConnection) => Promise<T>): Promise<T> {
  const conn = await pool.getConnection();
  if (NOTIFY_ONLY_TO && !(conn as { __nb?: boolean }).__nb) {
    const cq = conn.query.bind(conn) as (...a: unknown[]) => Promise<unknown>;
    conn.query = ((...args: unknown[]) => (blockedNotification(args) ? Promise.resolve(SKIPPED) : cq(...args))) as typeof conn.query;
    (conn as { __nb?: boolean }).__nb = true;
  }
  const inserted: string[] = [];
  const baseQuery = conn.query;
  conn.query = (async (...args: unknown[]) => {
    const result = await (baseQuery as (...a: unknown[]) => Promise<unknown>).apply(conn, args);
    const nid = insertedNotificationId(args);
    if (nid && result !== SKIPPED) inserted.push(nid);
    return result;
  }) as typeof conn.query;
  try {
    await conn.beginTransaction();
    const result = await work(conn);
    await conn.commit();
    linkLater(inserted);
    return result;
  } catch (err) {
    try {
      await conn.rollback();
    } catch {
      /* the connection itself is gone — nothing left to roll back */
    }
    throw err;
  } finally {
    conn.query = baseQuery; // pooled connections are reused — don't stack wrappers
    conn.release();
  }
}

export async function assertDbConnection(): Promise<void> {
  const conn = await pool.getConnection();
  try {
    await conn.ping();
  } finally {
    conn.release();
  }
}
