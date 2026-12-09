import { Router } from 'express';
import type { RowDataPacket } from 'mysql2';
import { pool } from '../db.ts';
import { nowBangkokDateTime } from '../lib/datetime.ts';
import { isExecutiveActor } from '../lib/ownership.ts';
import { notifyProjectRole } from '../lib/projectRoleNotify.ts';

// ผู้ตรวจงานของโครงการ (ผู้ใช้ 2569-12-09, sql/072 app_setting): set per project in ตั้งค่าโครงการ — who a new
// task in that project goes to for review. The add-task form pre-fills it (changeable); a project with none
// set falls back to its ผู้แทน, then the executives (client: defaultReviewersFor).
// Stored as app_setting "review.project.<projectId>" = JSON string[]. Everyone reads; executives, the
// project's ผู้แทน and its main owners change it.
// (Replaces the short-lived ตั้งค่า → ผู้ตรวจงาน page — its review.my.* / review.executive_ids rows are ignored.)
export const reviewerSettingsRouter = Router();

const PREFIX = 'review.project.';
const keyOf = (projectId: string) => `${PREFIX}${projectId}`.slice(0, 64);

async function activeIds(): Promise<Set<string>> {
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT e.id FROM employee e LEFT JOIN login l ON l.employee_id = e.id WHERE COALESCE(l.is_active, 1) = 1');
  return new Set(rows.map((r) => r.id as string));
}

async function readAll(): Promise<Record<string, string[]>> {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT k, v FROM app_setting WHERE k LIKE ?', [`${PREFIX}%`]);
  const people = await activeIds();
  const out: Record<string, string[]> = {};
  for (const r of rows) {
    try {
      const v = JSON.parse(String(r.v ?? '[]'));
      const ids = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && people.has(x)) : [];
      if (ids.length) out[String(r.k).slice(PREFIX.length)] = ids;
    } catch { /* skip a bad row */ }
  }
  return out;
}

reviewerSettingsRouter.get('/', async (_req, res) => {
  try { res.json({ projects: await readAll() }); } catch (err) {
    console.error('GET /api/reviewer-settings failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

reviewerSettingsRouter.put('/project/:id', async (req, res) => {
  const me = req.actorId;
  const [[p]] = await pool.query<RowDataPacket[]>('SELECT id, owner_employee_ids, approval_delegate_id FROM project WHERE id = ?', [req.params.id]);
  if (!p) return res.status(404).json({ message: 'ไม่พบโครงการ' });
  let owners: string[] = [];
  try { owners = p.owner_employee_ids ? JSON.parse(p.owner_employee_ids) : []; } catch { /* none */ }
  const allowed = !!me && (owners.includes(me) || p.approval_delegate_id === me || (await isExecutiveActor(me)));
  if (!allowed) return res.status(403).json({ message: 'เฉพาะผู้บริหาร ผู้แทน หรือผู้รับผิดชอบหลักของโครงการ' });
  const people = await activeIds();
  const raw: unknown[] = Array.isArray(req.body?.reviewerIds) ? req.body.reviewerIds : [];
  const ids = [...new Set(raw.filter((x): x is string => typeof x === 'string' && people.has(x)))];
  try {
    const before = (await readAll())[p.id] ?? [];
    if (ids.length) {
      await pool.query('INSERT INTO app_setting (k, v, updated_by, updated_at) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v), updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)',
        [keyOf(p.id), JSON.stringify(ids), me, nowBangkokDateTime()]);
    } else {
      await pool.query('DELETE FROM app_setting WHERE k = ?', [keyOf(p.id)]);
    }
    await notifyProjectRole('reviewer', before, ids, p.id, me).catch((e) => console.error('notify reviewers failed:', e));
    res.json({ projects: await readAll() });
  } catch (err) {
    console.error('PUT /api/reviewer-settings/project failed:', err);
    res.status(500).json({ message: 'บันทึกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง' });
  }
});
