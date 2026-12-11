import { Router } from 'express';
import type { RowDataPacket } from 'mysql2';
import { pool } from '../db.ts';
import { newId } from '../lib/ids.ts';
import { nowBangkokDateTime } from '../lib/datetime.ts';
import { runRoutines } from '../lib/routineRunner.ts';
import { sanitizeRoutineRule, isISODate, MAX_DUE_OFFSET } from '../../src/data/routineRecurrence.ts';

// งานประจำ (sql/075, ผู้ใช้ 11 ธ.ค. 2569) — the setups; each round's task is made by lib/routineRunner.ts.
// Seen by whoever made it and its doers. Changed / paused / deleted by whoever made it only — a change applies from
// the next round, tasks already made stay as they are (deleting the setup doesn't delete them either).
export const routinesRouter = Router();
const ERR = 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง';
const FIELDS = `id, title, description, assignee_ids, reviewer_ids, priority, template_id, visibility, rule, due_offset_days, due_time,
  DATE_FORMAT(start_date, '%Y-%m-%d') start_d, DATE_FORMAT(end_date, '%Y-%m-%d') end_d, DATE_FORMAT(last_round, '%Y-%m-%d') last_d, active, created_by, created_at`;
const ids = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 40))] : []);
const parseIds = (v: unknown): string[] => { try { return ids(JSON.parse(String(v ?? '[]'))); } catch { return []; } };

function toDto(r: RowDataPacket) {
  return {
    id: r.id as string, title: r.title as string, description: (r.description as string | null) ?? '',
    assigneeIds: parseIds(r.assignee_ids), reviewerIds: parseIds(r.reviewer_ids),
    priority: r.priority == null ? null : Number(r.priority), templateId: (r.template_id as string | null) ?? null,
    visibility: r.visibility === 'private' ? 'private' : 'public', rule: JSON.parse(r.rule),
    dueOffsetDays: Number(r.due_offset_days) || 0, dueTime: r.due_time ? String(r.due_time).slice(0, 5) : null,
    startDate: r.start_d as string, endDate: (r.end_d as string | null) ?? null, lastRound: (r.last_d as string | null) ?? null,
    active: Boolean(Number(r.active)), createdBy: r.created_by as string, createdAt: r.created_at as string,
  };
}

/** Checks the body; returns the columns to write or a message for the person. */
async function clean(b: any): Promise<{ v: Record<string, unknown> } | { error: string }> {
  const title = typeof b.title === 'string' ? b.title.trim().slice(0, 255) : '';
  if (!title) return { error: 'กรุณาระบุชื่องาน' };
  const assignees = ids(b.assigneeIds);
  if (!assignees.length) return { error: 'กรุณาเลือกคนทำ' };
  const rule = sanitizeRoutineRule(b.rule);
  if (!rule) return { error: 'กรุณาเลือกรอบของงาน (วัน/สัปดาห์/เดือน)' };
  if (!isISODate(b.startDate)) return { error: 'กรุณาเลือกวันเริ่ม' };
  const end = b.endDate ? (isISODate(b.endDate) ? b.endDate : null) : null;
  if (b.endDate && !end) return { error: 'วันสิ้นสุดไม่ถูกต้อง' };
  if (end && end < b.startDate) return { error: 'วันสิ้นสุดต้องไม่อยู่ก่อนวันเริ่ม' };
  const offset = Number(b.dueOffsetDays ?? 0);
  if (!Number.isInteger(offset) || offset < 0 || offset > MAX_DUE_OFFSET) return { error: 'ช่วงส่งงานไม่ถูกต้อง' };
  const dueTime = typeof b.dueTime === 'string' && /^\d{2}:\d{2}$/.test(b.dueTime) ? b.dueTime : null;
  const priority = [1, 2, 3, 4, 5].includes(Number(b.priority)) ? Number(b.priority) : null;
  const people = [...assignees, ...ids(b.reviewerIds)];
  const [found] = await pool.query<RowDataPacket[]>('SELECT e.id FROM employee e LEFT JOIN login l ON l.employee_id = e.id WHERE e.id IN (?) AND (l.is_active IS NULL OR l.is_active = 1)', [people]);
  if (found.length !== new Set(people).size) return { error: 'มีรายชื่อที่ไม่พบหรือปิดใช้งานแล้ว' };
  let templateId: string | null = null;
  if (typeof b.templateId === 'string' && b.templateId) {
    const [[tpl]] = await pool.query<RowDataPacket[]>('SELECT id FROM review_template WHERE id = ?', [b.templateId]);
    templateId = tpl ? (tpl.id as string) : null;
  }
  return { v: {
    title, description: typeof b.description === 'string' && b.description.trim() ? b.description.trim().slice(0, 5000) : null,
    assignee_ids: JSON.stringify(assignees), reviewer_ids: ids(b.reviewerIds).length ? JSON.stringify(ids(b.reviewerIds)) : null,
    priority, template_id: templateId, visibility: b.visibility === 'private' ? 'private' : 'public', rule: JSON.stringify(rule),
    due_offset_days: offset, due_time: dueTime, start_date: b.startDate, end_date: end,
  } };
}

async function mine(id: string, me: string) {
  const [[r]] = await pool.query<RowDataPacket[]>(`SELECT ${FIELDS} FROM routine WHERE id = ?`, [id]);
  if (!r) return { status: 404, message: 'ไม่พบงานประจำนี้' } as const;
  if (r.created_by !== me) return { status: 403, message: 'แก้ได้เฉพาะคนที่ตั้งงานประจำนี้' } as const;
  return { r } as const;
}

routinesRouter.get('/', async (req, res) => {
  const me = req.actorId!;
  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${FIELDS} FROM routine WHERE created_by = ? OR JSON_CONTAINS(assignee_ids, JSON_QUOTE(?)) ORDER BY active DESC, created_at DESC`, [me, me]);
    res.json(rows.map(toDto));
  } catch (err) { console.error('GET /api/routines failed:', err); res.status(500).json({ message: ERR }); }
});

routinesRouter.post('/', async (req, res) => {
  const me = req.actorId!;
  try {
    const c = await clean(req.body ?? {});
    if ('error' in c) return res.status(400).json({ message: c.error });
    const id = newId('ROUT');
    const now = nowBangkokDateTime();
    const cols = Object.keys(c.v);
    await pool.query(
      `INSERT INTO routine (id, ${cols.join(', ')}, active, created_by, created_at, updated_at) VALUES (?, ${cols.map(() => '?').join(', ')}, 1, ?, ?, ?)`,
      [id, ...cols.map((k) => c.v[k]), me, now, now]);
    const made = await runRoutines(id); // today's round straight away when it's due
    const [[r]] = await pool.query<RowDataPacket[]>(`SELECT ${FIELDS} FROM routine WHERE id = ?`, [id]);
    res.status(201).json({ ...toDto(r), made });
  } catch (err) { console.error('POST /api/routines failed:', err); res.status(500).json({ message: ERR }); }
});

routinesRouter.put('/:id', async (req, res) => {
  const me = req.actorId!;
  try {
    const m = await mine(req.params.id, me);
    if (!('r' in m)) return res.status(m.status).json({ message: m.message });
    const c = await clean(req.body ?? {});
    if ('error' in c) return res.status(400).json({ message: c.error });
    const cols = Object.keys(c.v);
    await pool.query(`UPDATE routine SET ${cols.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`,
      [...cols.map((k) => c.v[k]), nowBangkokDateTime(), req.params.id]);
    const made = await runRoutines(req.params.id);
    const [[r]] = await pool.query<RowDataPacket[]>(`SELECT ${FIELDS} FROM routine WHERE id = ?`, [req.params.id]);
    res.json({ ...toDto(r), made });
  } catch (err) { console.error('PUT /api/routines/:id failed:', err); res.status(500).json({ message: ERR }); }
});

/** หยุดชั่วคราว / ทำต่อ — resuming doesn't make the rounds missed while paused. */
routinesRouter.patch('/:id/active', async (req, res) => {
  const me = req.actorId!;
  try {
    const m = await mine(req.params.id, me);
    if (!('r' in m)) return res.status(m.status).json({ message: m.message });
    const on = req.body?.active === true;
    const today = nowBangkokDateTime().slice(0, 10);
    // Skip what was missed while paused: the next round counts from today.
    await pool.query(`UPDATE routine SET active = ?, ${on ? 'last_round = CASE WHEN start_date >= ? THEN last_round ELSE GREATEST(COALESCE(last_round, \x271000-01-01\x27), DATE_SUB(?, INTERVAL 1 DAY)) END,' : ''} updated_at = ? WHERE id = ?`,
      on ? [1, today, today, nowBangkokDateTime(), req.params.id] : [0, nowBangkokDateTime(), req.params.id]);
    if (on) await runRoutines(req.params.id);
    const [[r]] = await pool.query<RowDataPacket[]>(`SELECT ${FIELDS} FROM routine WHERE id = ?`, [req.params.id]);
    res.json(toDto(r));
  } catch (err) { console.error('PATCH /api/routines/:id/active failed:', err); res.status(500).json({ message: ERR }); }
});

routinesRouter.delete('/:id', async (req, res) => {
  const me = req.actorId!;
  try {
    const m = await mine(req.params.id, me);
    if (!('r' in m)) return res.status(m.status).json({ message: m.message });
    await pool.query('DELETE FROM routine WHERE id = ?', [req.params.id]);
    res.status(204).send();
  } catch (err) { console.error('DELETE /api/routines/:id failed:', err); res.status(500).json({ message: ERR }); }
});
