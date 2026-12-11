import type { RowDataPacket } from 'mysql2';
import { pool } from '../db.ts';
import { nowBangkokDateTime } from './datetime.ts';

// หัวหน้าฝ่าย has two places in the UI (ผู้ใช้ 11 ธ.ค. 2569: "ตั้งไปแล้วไม่ใช่หรอ งง"):
//   1. the employee's ตำแหน่ง = "หัวหน้าฝ่าย" (a job title)
//   2. จัดการพนักงาน → หัวหน้าฝ่าย = org_division.head_employee_id (what every permission reads)
// They used to be independent, so setting (1) looked done but gave no rights. Now each keeps the other in step.
export const DIVISION_HEAD_ROLE = 'หัวหน้าฝ่าย';
const FORMER_HEAD_ROLE = 'พนักงาน';

/** After an employee is saved: ตำแหน่ง → org_division head. */
export async function syncHeadFromRole(employeeId: string): Promise<void> {
  const [[e]] = await pool.query<RowDataPacket[]>('SELECT role, division FROM employee WHERE id = ?', [employeeId]);
  if (!e) return;
  const now = nowBangkokDateTime();
  if (String(e.role ?? '').trim() === DIVISION_HEAD_ROLE) {
    // Their own ฝ่าย, if it has no head yet (never pushes out a head someone already picked).
    // Leading some other ฝ่าย already counts too, so nothing changes then.
    if (!e.division) return;
    const [lead] = await pool.query<RowDataPacket[]>('SELECT id FROM org_division WHERE head_employee_id = ?', [employeeId]);
    if (lead.length) return;
    await pool.query(
      `UPDATE org_division SET head_employee_id = ?, deputy_employee_id = IF(deputy_employee_id = ?, NULL, deputy_employee_id), updated_at = ?
        WHERE name = ? AND head_employee_id IS NULL`, [employeeId, employeeId, now, e.division]);
  } else {
    // No longer titled หัวหน้าฝ่าย → no longer anyone's head.
    await pool.query('UPDATE org_division SET head_employee_id = NULL, updated_at = ? WHERE head_employee_id = ?', [now, employeeId]);
  }
}

/** After จัดการพนักงาน → หัวหน้าฝ่าย changes a head: org_division head → ตำแหน่ง. */
export async function syncRoleFromHead(newHeadId: string | null, oldHeadId: string | null): Promise<void> {
  const now = nowBangkokDateTime();
  if (newHeadId) await pool.query('UPDATE employee SET role = ?, updated_at = ? WHERE id = ? AND role <> ?', [DIVISION_HEAD_ROLE, now, newHeadId, DIVISION_HEAD_ROLE]);
  if (oldHeadId && oldHeadId !== newHeadId) {
    const [still] = await pool.query<RowDataPacket[]>('SELECT id FROM org_division WHERE head_employee_id = ?', [oldHeadId]);
    if (!still.length) await pool.query('UPDATE employee SET role = ?, updated_at = ? WHERE id = ? AND role = ?', [FORMER_HEAD_ROLE, now, oldHeadId, DIVISION_HEAD_ROLE]);
  }
}
