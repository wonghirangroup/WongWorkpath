import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { pool } from '../db.ts';
import { nowBangkokDateTime } from '../lib/datetime.ts';
import { isSuperadminActor } from '../lib/ownership.ts';

// แม่แบบการส่งงาน (2569-12-01) — see sql/055_review_templates.sql.
// Everyone signed in can read them (the project wizard lists them); only an executive creates, edits or
// deletes one. A template only says who reviews: the executive step comes from the 🚩 flag, so a step's
// role is just 'work' (the doer) or 'review'.
export const reviewTemplatesRouter = Router();

type Step = { label: string; role: 'work' | 'review' };
const MAX_STEPS = 5;

function toDto(r: RowDataPacket) {
  let steps: Step[] = [];
  try { steps = JSON.parse(r.steps); } catch { /* keep [] */ }
  return {
    id: r.id as string,
    name: r.name as string,
    department: (r.department as string | null) ?? null,
    steps,
    isDefault: Boolean(r.is_default),
    projectCount: Number(r.project_count ?? 0),
  };
}

// First step done by the doer, at least one review round, at most MAX_STEPS steps, every label filled.
function cleanSteps(raw: unknown): Step[] | string {
  if (!Array.isArray(raw)) return 'กรุณาระบุขั้นตอน';
  const steps = raw.map((s) => ({
    label: typeof s?.label === 'string' ? s.label.trim().slice(0, 80) : '',
    role: s?.role === 'review' ? 'review' as const : 'work' as const,
  }));
  if (steps.length < 2 || steps.length > MAX_STEPS) return `ขั้นตอนต้องมี 2–${MAX_STEPS} ขั้น`;
  if (steps.some((s) => !s.label)) return 'กรุณาตั้งชื่อทุกขั้นตอน';
  if (steps[0].role !== 'work') return 'ขั้นแรกต้องเป็นขั้นของผู้ทำ';
  if (!steps.some((s) => s.role === 'review')) return 'ต้องมีขั้นตรวจอย่างน้อย 1 ขั้น';
  return steps;
}

// รูปแบบการส่งงาน is managed by admin / superadmin now (ผู้ใช้ 2569-12-08 — moved off the executive menu).
// Executives keep the right too so nothing they made becomes stuck.
async function isExecutive(actorId: string | undefined): Promise<boolean> {
  if (!actorId) return false;
  const [[row]] = await pool.query<RowDataPacket[]>('SELECT account_type FROM employee WHERE id = ?', [actorId]);
  return ['executive', 'admin', 'superadmin'].includes(row?.account_type);
}

const SELECT = `SELECT t.*, (SELECT COUNT(*) FROM project p WHERE p.template_id = t.id) AS project_count FROM review_template t`;

async function readOne(id: string) {
  const [[row]] = await pool.query<RowDataPacket[]>(`${SELECT} WHERE t.id = ?`, [id]);
  return row ? toDto(row) : null;
}

reviewTemplatesRouter.get('/', async (_req, res) => {
  try {
    const [rows] = await pool.query<RowDataPacket[]>(`${SELECT} ORDER BY t.is_default DESC, t.department IS NOT NULL, t.department, t.created_at, t.name`);
    res.json(rows.map(toDto));
  } catch (err) {
    console.error('GET /api/review-templates failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

async function readBody(body: unknown): Promise<{ name: string; department: string | null; steps: Step[] } | string> {
  const b = (body ?? {}) as Record<string, unknown>;
  const name = typeof b.name === 'string' ? b.name.trim().slice(0, 120) : '';
  if (!name) return 'กรุณาตั้งชื่อแม่แบบ';
  const department = typeof b.department === 'string' && b.department.trim() ? b.department.trim() : null;
  if (department) {
    const [[div]] = await pool.query<RowDataPacket[]>('SELECT 1 FROM org_division WHERE name = ?', [department]);
    if (!div) return 'ไม่พบฝ่ายนี้';
  }
  const steps = cleanSteps(b.steps);
  if (typeof steps === 'string') return steps;
  return { name, department, steps };
}

reviewTemplatesRouter.post('/', async (req, res) => {
  try {
    if (!(await isExecutive(req.actorId))) return res.status(403).json({ message: 'เฉพาะแอดมินเท่านั้นที่สร้างแม่แบบได้' });
    const data = await readBody(req.body);
    if (typeof data === 'string') return res.status(400).json({ message: data });
    const id = `tpl-${randomUUID().slice(0, 8)}`;
    const now = nowBangkokDateTime();
    await pool.query('INSERT INTO review_template (id, name, department, steps, is_default, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?, ?)',
      [id, data.name, data.department, JSON.stringify(data.steps), req.actorId, now, now]);
    res.status(201).json(await readOne(id));
  } catch (err) {
    console.error('POST /api/review-templates failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

// Editing changes the template for projects created from now on; projects already using it keep their tasks.
reviewTemplatesRouter.put('/:id', async (req, res) => {
  try {
    if (!(await isExecutive(req.actorId)) && !(await isSuperadminActor(req.actorId))) return res.status(403).json({ message: 'เฉพาะแอดมินเท่านั้นที่แก้แม่แบบได้' });
    const data = await readBody(req.body);
    if (typeof data === 'string') return res.status(400).json({ message: data });
    const [result] = await pool.query<ResultSetHeader>('UPDATE review_template SET name = ?, department = ?, steps = ?, updated_at = ? WHERE id = ?',
      [data.name, data.department, JSON.stringify(data.steps), nowBangkokDateTime(), req.params.id]);
    if (!result.affectedRows) return res.status(404).json({ message: 'ไม่พบแม่แบบนี้' });
    res.json(await readOne(req.params.id));
  } catch (err) {
    console.error('PUT /api/review-templates/:id failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

// Not the default one, and not while any project still uses it.
reviewTemplatesRouter.delete('/:id', async (req, res) => {
  try {
    if (!(await isExecutive(req.actorId)) && !(await isSuperadminActor(req.actorId))) return res.status(403).json({ message: 'เฉพาะแอดมินเท่านั้นที่ลบแม่แบบได้' });
    const t = await readOne(req.params.id);
    if (!t) return res.status(404).json({ message: 'ไม่พบแม่แบบนี้' });
    if (t.isDefault) return res.status(409).json({ message: 'ลบแม่แบบค่าเริ่มต้นไม่ได้' });
    if (t.projectCount > 0) return res.status(409).json({ message: `ลบไม่ได้ มีโครงการใช้อยู่ ${t.projectCount} โครงการ` });
    await pool.query('DELETE FROM review_template WHERE id = ?', [req.params.id]);
    res.status(204).end();
  } catch (err) {
    console.error('DELETE /api/review-templates/:id failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});
