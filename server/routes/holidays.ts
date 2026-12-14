import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { pool } from '../db.ts';
import { newId } from '../lib/ids.ts';
import { nowBangkokDateTime } from '../lib/datetime.ts';
import { notifyHolidaysAdded } from '../lib/holidayNotify.ts';

// วันหยุดบริษัท (sql/074, ผู้ใช้ 2569-12-09 · ปรับ 2569-12-11): two layers
//   division_id ''  = วันหยุดกลาง (ทั้งบริษัท) — any ฝ่าย head/deputy + executives edit
//                    (ผู้ใช้ 11 ธ.ค. 2569: หัวหน้าฝ่ายเป็นคนตั้งวันหยุดทั้งหมด)
//   division_id = X = วันหยุดเฉพาะฝ่าย X      — that ฝ่าย's head/deputy edit (+ executives)
// Everyone reads everything (the web shows a person the company list + their own ฝ่าย's).
// No per-company setup needed (ผู้ใช้: อาจขายต่อให้บริษัทอื่น) — the roles every company already has decide.
export const holidaysRouter = Router();
const ERR = 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง';
const MAX_BULK = 400;

type Access = { company: boolean; divisions: string[]; myDivisionId: string | null };

async function accessOf(actorId?: string | null): Promise<Access> {
  if (!actorId) return { company: false, divisions: [], myDivisionId: null };
  const [[e]] = await pool.query<RowDataPacket[]>(
    `SELECT e.account_type, d.id AS division_id FROM employee e LEFT JOIN org_division d ON d.name = e.division WHERE e.id = ?`, [actorId]);
  // ผู้ใช้ 11 ธ.ค. 2569: only หัวหน้าฝ่าย (+ ผู้แทน) and ผู้บริหาร set holidays — not admin/superadmin, not staff.
  const company = e?.account_type === 'executive';
  const [lead] = await pool.query<RowDataPacket[]>('SELECT id FROM org_division WHERE head_employee_id = ? OR deputy_employee_id = ?', [actorId, actorId]);
  return { company: company || lead.length > 0, divisions: lead.map((r) => r.id as string), myDivisionId: (e?.division_id as string) ?? null };
}
const mayEdit = (a: Access, divisionId: string) => a.company || (!!divisionId && a.divisions.includes(divisionId));

const cleanDate = (d: unknown) => (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) ? d : null);
const cleanName = (n: unknown) => (typeof n === 'string' ? n.trim().replace(/\s+/g, ' ').slice(0, 160) : '');
const cleanDivision = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 30) : '');
const toDto = (r: RowDataPacket) => ({ id: r.id as string, date: r.d as string, name: r.name as string, divisionId: (r.division_id as string) || null });
const SELECT = "SELECT id, DATE_FORMAT(holiday_date, '%Y-%m-%d') d, name, division_id FROM company_holiday";
const deny = (res: import('express').Response) => res.status(403).json({ message: 'คุณไม่มีสิทธิ์แก้วันหยุดนี้' });

holidaysRouter.get('/', async (req, res) => {
  try {
    const [rows] = await pool.query<RowDataPacket[]>(`${SELECT} ORDER BY holiday_date`);
    const a = await accessOf(req.actorId);
    const [divs] = await pool.query<RowDataPacket[]>('SELECT id, name FROM org_division ORDER BY sort_order, name');
    res.json({ holidays: rows.map(toDto), divisions: divs.map((d) => ({ id: d.id as string, name: d.name as string })), myDivisionId: a.myDivisionId, canEditCompany: a.company, editableDivisionIds: a.divisions });
  } catch (err) { console.error('GET /api/holidays failed:', err); res.status(500).json({ message: ERR }); }
});

holidaysRouter.post('/', async (req, res) => {
  const date = cleanDate(req.body?.date); const name = cleanName(req.body?.name); const div = cleanDivision(req.body?.divisionId);
  if (!date || !name) return res.status(400).json({ message: 'กรุณาระบุวันที่และชื่อวันหยุด' });
  try {
    if (!mayEdit(await accessOf(req.actorId), div)) return deny(res);
    const [[dup]] = await pool.query<RowDataPacket[]>('SELECT id FROM company_holiday WHERE holiday_date = ? AND division_id = ?', [date, div]);
    if (dup) return res.status(409).json({ message: 'วันนี้มีวันหยุดอยู่แล้ว' });
    const id = newId('HD'); const now = nowBangkokDateTime();
    await pool.query('INSERT INTO company_holiday (id, holiday_date, name, division_id, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [id, date, name, div, req.actorId, now, now]);
    res.status(201).json({ id, date, name, divisionId: div || null });
    void notifyHolidaysAdded(req.actorId, div, [{ date, name }]);
  } catch (err) { console.error('POST /api/holidays failed:', err); res.status(500).json({ message: ERR }); }
});

// Import (Excel on the web → rows here). Days already in the list are skipped, not overwritten.
holidaysRouter.post('/bulk', async (req, res) => {
  const div = cleanDivision(req.body?.divisionId);
  const raw: unknown[] = Array.isArray(req.body?.items) ? req.body.items.slice(0, MAX_BULK) : [];
  const items = new Map<string, string>();
  for (const it of raw) {
    const o = (it ?? {}) as Record<string, unknown>;
    const date = cleanDate(o.date); const name = cleanName(o.name);
    if (date && name && !items.has(date)) items.set(date, name);
  }
  if (!items.size) return res.status(400).json({ message: 'ไม่พบวันหยุดที่นำเข้าได้' });
  try {
    if (!mayEdit(await accessOf(req.actorId), div)) return deny(res);
    const now = nowBangkokDateTime();
    const values = [...items].map(([date, name]) => [newId('HD'), date, name, div, req.actorId, now, now]);
    const [r] = await pool.query<ResultSetHeader>(
      'INSERT IGNORE INTO company_holiday (id, holiday_date, name, division_id, created_by, created_at, updated_at) VALUES ?', [values]);
    res.status(201).json({ added: r.affectedRows, skipped: items.size - r.affectedRows });
    if (r.affectedRows) {
      // Only the days this import really added (INSERT IGNORE skipped the ones already there) — one summary notification.
      const [added] = await pool.query<RowDataPacket[]>(`${SELECT} WHERE id IN (?)`, [values.map((v) => v[0])]);
      void notifyHolidaysAdded(req.actorId, div, added.map((h) => ({ date: h.d as string, name: h.name as string })));
    }
  } catch (err) { console.error('POST /api/holidays/bulk failed:', err); res.status(500).json({ message: ERR }); }
});

async function findOne(id: string): Promise<RowDataPacket | undefined> {
  const [[row]] = await pool.query<RowDataPacket[]>(`${SELECT} WHERE id = ?`, [id]);
  return row;
}

holidaysRouter.put('/:id', async (req, res) => {
  const date = cleanDate(req.body?.date); const name = cleanName(req.body?.name);
  if (!date || !name) return res.status(400).json({ message: 'กรุณาระบุวันที่และชื่อวันหยุด' });
  try {
    const row = await findOne(req.params.id);
    if (!row) return res.status(404).json({ message: 'ไม่พบวันหยุดนี้' });
    if (!mayEdit(await accessOf(req.actorId), row.division_id)) return deny(res);
    const [[dup]] = await pool.query<RowDataPacket[]>('SELECT id FROM company_holiday WHERE holiday_date = ? AND division_id = ? AND id <> ?', [date, row.division_id, row.id]);
    if (dup) return res.status(409).json({ message: 'วันนี้มีวันหยุดอยู่แล้ว' });
    await pool.query('UPDATE company_holiday SET holiday_date = ?, name = ?, updated_at = ? WHERE id = ?', [date, name, nowBangkokDateTime(), row.id]);
    res.json({ id: row.id, date, name, divisionId: row.division_id || null });
  } catch (err) { console.error('PUT /api/holidays/:id failed:', err); res.status(500).json({ message: ERR }); }
});

holidaysRouter.delete('/:id', async (req, res) => {
  try {
    const row = await findOne(req.params.id);
    if (!row) return res.status(204).end();
    if (!mayEdit(await accessOf(req.actorId), row.division_id)) return deny(res);
    await pool.query('DELETE FROM company_holiday WHERE id = ?', [row.id]);
    res.status(204).end();
  } catch (err) { console.error('DELETE /api/holidays/:id failed:', err); res.status(500).json({ message: ERR }); }
});
