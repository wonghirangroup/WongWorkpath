import { Router } from 'express';
import type { RowDataPacket } from 'mysql2';
import { pool } from '../db.ts';
import { nowBangkokDateTime } from '../lib/datetime.ts';
import { isExecutiveActor } from '../lib/ownership.ts';

// ตั้งค่า → ผู้ตรวจงาน (ผู้ใช้ 2569-12-09, sql/072): who reviews project tasks by default.
//  · executiveIds — the executives a new project task goes to when its project has no delegate
//    (none picked = every active executive, like before).
//  · delegates    — a person + the projects they review for. Stored on project.approval_delegate_id, the
//    same "ผู้แทนโครงการ" as ตั้งค่าโครงการ (one per project), so both screens always agree.
//  · mine         — each person's own choice (ผู้ใช้ 2569-12-09): a default reviewer for their project tasks and
//    per-project overrides. Comes first in the add-task form; stored as app_setting "review.my.<id>".
// Everyone reads it (the add-task form pre-fills from it); only executives change the company part.
export const reviewerSettingsRouter = Router();

const KEY = 'review.executive_ids';
const LIVE_PROJECT = `status NOT IN ('completed', 'cancelled')`;

async function activeIds(type?: 'executive'): Promise<Set<string>> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT e.id FROM employee e LEFT JOIN login l ON l.employee_id = e.id WHERE COALESCE(l.is_active, 1) = 1 ${type ? `AND e.account_type = 'executive'` : ''}`);
  return new Set(rows.map((r) => r.id as string));
}

type Mine = { defaultIds: string[]; projects: { projectId: string; reviewerIds: string[] }[] };
const myKey = (id: string) => `review.my.${id}`.slice(0, 64);
async function readMine(me: string | undefined): Promise<Mine> {
  const empty: Mine = { defaultIds: [], projects: [] };
  if (!me) return empty;
  const [[s]] = await pool.query<RowDataPacket[]>('SELECT v FROM app_setting WHERE k = ?', [myKey(me)]);
  try {
    const v = s?.v ? JSON.parse(String(s.v)) : null;
    if (!v || typeof v !== 'object') return empty;
    const people = await activeIds();
    const ok = (ids: unknown) => (Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string' && people.has(x) && x !== me) : []);
    return { defaultIds: ok(v.defaultIds), projects: (Array.isArray(v.projects) ? v.projects : []).map((p: { projectId?: unknown; reviewerIds?: unknown }) => ({ projectId: String(p.projectId ?? ''), reviewerIds: ok(p.reviewerIds) })).filter((p: { projectId: string; reviewerIds: string[] }) => p.projectId && p.reviewerIds.length) };
  } catch { return empty; }
}

async function read() {
  const [[s]] = await pool.query<RowDataPacket[]>('SELECT v FROM app_setting WHERE k = ?', [KEY]);
  let executiveIds: string[] = [];
  try { const v = s?.v ? JSON.parse(String(s.v)) : []; if (Array.isArray(v)) executiveIds = v.filter((x) => typeof x === 'string'); } catch { /* keep [] */ }
  const execs = await activeIds('executive');
  executiveIds = executiveIds.filter((id) => execs.has(id));
  const [rows] = await pool.query<RowDataPacket[]>(`SELECT id, approval_delegate_id FROM project WHERE approval_delegate_id IS NOT NULL AND ${LIVE_PROJECT}`);
  const byPerson = new Map<string, string[]>();
  for (const r of rows) {
    const d = r.approval_delegate_id as string;
    byPerson.set(d, [...(byPerson.get(d) ?? []), r.id as string]);
  }
  return { executiveIds, delegates: [...byPerson].map(([employeeId, projectIds]) => ({ employeeId, projectIds })) };
}

reviewerSettingsRouter.get('/', async (req, res) => {
  try { res.json({ ...(await read()), mine: await readMine(req.actorId) }); } catch (err) {
    console.error('GET /api/reviewer-settings failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

// ผู้ตรวจของฉัน — anyone, for themselves.
reviewerSettingsRouter.put('/mine', async (req, res) => {
  const me = req.actorId;
  if (!me) return res.status(401).json({ message: 'กรุณาเข้าสู่ระบบใหม่' });
  const people = await activeIds();
  const clean = (ids: unknown) => (Array.isArray(ids) ? [...new Set(ids.filter((x): x is string => typeof x === 'string' && people.has(x) && x !== me))] : []);
  const b = req.body ?? {};
  const [live] = await pool.query<RowDataPacket[]>(`SELECT id FROM project WHERE ${LIVE_PROJECT}`);
  const liveIds = new Set(live.map((r) => r.id as string));
  const seen = new Set<string>();
  const projects = (Array.isArray(b.projects) ? b.projects : [])
    .map((p: { projectId?: unknown; reviewerIds?: unknown }) => ({ projectId: typeof p?.projectId === 'string' ? p.projectId : '', reviewerIds: clean(p?.reviewerIds) }))
    .filter((p: { projectId: string; reviewerIds: string[] }) => liveIds.has(p.projectId) && p.reviewerIds.length && !seen.has(p.projectId) && seen.add(p.projectId));
  const mine: Mine = { defaultIds: clean(b.defaultIds), projects };
  try {
    await pool.query('INSERT INTO app_setting (k, v, updated_by, updated_at) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v), updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)',
      [myKey(me), JSON.stringify(mine), me, nowBangkokDateTime()]);
    res.json({ ...(await read()), mine: await readMine(me) });
  } catch (err) {
    console.error('PUT /api/reviewer-settings/mine failed:', err);
    res.status(500).json({ message: 'บันทึกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง' });
  }
});

reviewerSettingsRouter.put('/', async (req, res) => {
  if (!(await isExecutiveActor(req.actorId))) return res.status(403).json({ message: 'เฉพาะผู้บริหารเท่านั้น' });
  const b = req.body ?? {};
  const execs = await activeIds('executive');
  const people = await activeIds();
  const executiveIds = Array.isArray(b.executiveIds) ? [...new Set(b.executiveIds.filter((x: unknown): x is string => typeof x === 'string' && execs.has(x)))] : [];
  // project → delegate (a project listed twice keeps the last one: one delegate per project)
  const want = new Map<string, string>();
  for (const d of Array.isArray(b.delegates) ? b.delegates : []) {
    const who = typeof d?.employeeId === 'string' ? d.employeeId : '';
    if (!people.has(who)) return res.status(400).json({ message: 'มีผู้แทนที่ไม่พบในระบบ' });
    if (execs.has(who)) return res.status(400).json({ message: 'ผู้บริหารเป็นผู้ตรวจอยู่แล้ว ไม่ต้องตั้งเป็นผู้แทน' });
    for (const pid of Array.isArray(d.projectIds) ? d.projectIds : []) if (typeof pid === 'string') want.set(pid, who);
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const now = nowBangkokDateTime();
    await conn.query('INSERT INTO app_setting (k, v, updated_by, updated_at) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v), updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)',
      [KEY, JSON.stringify(executiveIds), req.actorId, now]);
    const [projects] = await conn.query<RowDataPacket[]>(`SELECT id, approval_delegate_id FROM project WHERE ${LIVE_PROJECT}`);
    for (const p of projects) {
      const next = want.get(p.id as string) ?? null;
      if ((p.approval_delegate_id ?? null) !== next) await conn.query('UPDATE project SET approval_delegate_id = ? WHERE id = ?', [next, p.id]);
    }
    await conn.commit();
    res.json({ ...(await read()), mine: await readMine(req.actorId) });
  } catch (err) {
    await conn.rollback();
    console.error('PUT /api/reviewer-settings failed:', err);
    res.status(500).json({ message: 'บันทึกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง' });
  } finally { conn.release(); }
});
