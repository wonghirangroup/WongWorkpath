import { Router } from 'express';
import type { RowDataPacket } from 'mysql2';
import { pool } from '../db.ts';
import { newId } from '../lib/ids.ts';
import { nowBangkokDateTime } from '../lib/datetime.ts';

// บริษัท (sql/066): the central list projects are tagged with — everyone reads it, admin / superadmin /
// executive add, rename, recolour and delete. Deleting one takes its tag off every project.
export const companiesRouter = Router();

const COLORS = ['#0066FF', '#00A99D', '#7C3AED', '#E0A21B', '#E0566F', '#2563EB', '#15803D', '#475569'];

async function canManage(id?: string | null): Promise<boolean> {
  if (!id) return false;
  const [[r]] = await pool.query<RowDataPacket[]>('SELECT account_type FROM employee WHERE id = ?', [id]);
  return ['admin', 'superadmin', 'executive'].includes(r?.account_type);
}

const toDto = (r: RowDataPacket) => ({ id: r.id as string, name: r.name as string, color: (r.color as string | null) ?? '#475569' });
const cleanColor = (c: unknown) => (typeof c === 'string' && /^#[0-9A-Fa-f]{6}$/.test(c) ? c.toUpperCase() : null);

/** Only ids of companies that exist — shared with projects.ts so a project can't hold a stray id. */
export async function sanitizeCompanyIds(raw: unknown): Promise<string[]> {
  const ids = Array.isArray(raw) ? [...new Set(raw.filter((x): x is string => typeof x === 'string' && !!x))] : [];
  if (!ids.length) return [];
  const [rows] = await pool.query<RowDataPacket[]>('SELECT id FROM company WHERE id IN (?)', [ids]);
  const ok = new Set(rows.map((r) => r.id as string));
  return ids.filter((x) => ok.has(x));
}

companiesRouter.get('/', async (_req, res) => {
  try {
    const [rows] = await pool.query<RowDataPacket[]>('SELECT id, name, color FROM company ORDER BY sort_order, created_at');
    res.json(rows.map(toDto));
  } catch (err) {
    console.error('GET /api/companies failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

companiesRouter.post('/', async (req, res) => {
  if (!(await canManage(req.actorId))) return res.status(403).json({ message: 'เฉพาะแอดมินหรือผู้บริหาร' });
  const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 120) : '';
  if (!name) return res.status(400).json({ message: 'กรุณาระบุชื่อบริษัท' });
  try {
    const [[dup]] = await pool.query<RowDataPacket[]>('SELECT id FROM company WHERE name = ?', [name]);
    if (dup) return res.status(409).json({ message: 'มีบริษัทชื่อนี้แล้ว' });
    const [[{ n }]] = await pool.query<RowDataPacket[]>('SELECT COUNT(*) n FROM company');
    const id = newId('CO');
    const now = nowBangkokDateTime();
    const color = cleanColor(req.body?.color) ?? COLORS[Number(n) % COLORS.length];
    await pool.query('INSERT INTO company (id, name, color, sort_order, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [id, name, color, Number(n), req.actorId, now, now]);
    res.status(201).json({ id, name, color });
  } catch (err) {
    console.error('POST /api/companies failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

companiesRouter.put('/:id', async (req, res) => {
  if (!(await canManage(req.actorId))) return res.status(403).json({ message: 'เฉพาะแอดมินหรือผู้บริหาร' });
  const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 120) : '';
  if (!name) return res.status(400).json({ message: 'กรุณาระบุชื่อบริษัท' });
  try {
    const [[row]] = await pool.query<RowDataPacket[]>('SELECT id, color FROM company WHERE id = ?', [req.params.id]);
    if (!row) return res.status(404).json({ message: 'ไม่พบบริษัทนี้' });
    const [[dup]] = await pool.query<RowDataPacket[]>('SELECT id FROM company WHERE name = ? AND id <> ?', [name, req.params.id]);
    if (dup) return res.status(409).json({ message: 'มีบริษัทชื่อนี้แล้ว' });
    const color = cleanColor(req.body?.color) ?? row.color;
    await pool.query('UPDATE company SET name = ?, color = ?, updated_at = ? WHERE id = ?', [name, color, nowBangkokDateTime(), req.params.id]);
    res.json({ id: req.params.id, name, color });
  } catch (err) {
    console.error('PUT /api/companies/:id failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

companiesRouter.delete('/:id', async (req, res) => {
  if (!(await canManage(req.actorId))) return res.status(403).json({ message: 'เฉพาะแอดมินหรือผู้บริหาร' });
  const id = req.params.id;
  try {
    // Take the tag off every project that has it, then drop the company.
    const [projects] = await pool.query<RowDataPacket[]>('SELECT id, company_ids FROM project WHERE company_ids LIKE ?', [`%"${id}"%`]);
    for (const p of projects) {
      const left = (JSON.parse(p.company_ids) as string[]).filter((x) => x !== id);
      await pool.query('UPDATE project SET company_ids = ? WHERE id = ?', [left.length ? JSON.stringify(left) : null, p.id]);
    }
    await pool.query('DELETE FROM company WHERE id = ?', [id]);
    res.status(204).send();
  } catch (err) {
    console.error('DELETE /api/companies/:id failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});
