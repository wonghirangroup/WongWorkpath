import type { RowDataPacket } from 'mysql2';
import { pool } from '../db.ts';

// Shared by projects.ts and project-tasks.ts: once an entity has at least one owner, only one of
// those owners may edit/delete it directly — anyone else must go through change-requests.ts.
// An entity with zero owners is unowned and stays open to everyone, same as before this feature.
export function isOwner(ownerIds: string[], actorId: string | undefined | null): boolean {
  if (ownerIds.length === 0) return true;
  if (!actorId) return false;
  return ownerIds.includes(actorId);
}

// Drops any owner/assignee id that no longer matches a real, current employee row (e.g. that
// person was deleted after being set as a project's owner or a task's assignee) — always pass an
// ownerEmployeeIds/assigneeEmployeeIds array through this before handing it to isOwner. Without
// it, a dangling id still counts as "owned by someone" and permanently forces the change-request
// flow, even though the UI itself already shows no owner for a reference like that ("ยังไม่มี").
export async function resolveValidOwnerIds(ownerIds: string[]): Promise<string[]> {
  if (ownerIds.length === 0) return [];
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT id FROM employee WHERE id IN (${ownerIds.map(() => '?').join(',')})`,
    ownerIds
  );
  return rows.map((r) => r.id as string);
}

// ผู้บริหาร bypasses the ownership gate everywhere server-side too (mirrors the client's
// isExecutive checks in ProjectBoard/ProjectDetail/AddTaskModal/EditProjectModal) — looked up by
// id rather than trusting a client-sent role, same trust level as the rest of this app's
// "actorEmployeeId" checks (no real session/auth layer exists to verify it against).
export async function isExecutiveActor(actorId: string | undefined | null): Promise<boolean> {
  if (!actorId) return false;
  const [[row]] = await pool.query<RowDataPacket[]>('SELECT account_type FROM employee WHERE id = ?', [actorId]);
  return row?.account_type === 'executive';
}

// superadmin (req 2569-12-03 ข้อ 4): edits and deletes anything directly, like ผู้บริหาร — but never other people's
// private tasks/meetings (those routes answer 404 first), never the password vault, and never workflow steps
// (ตรวจ/อนุมัติ/ส่งงานแทน — ผู้ใช้เลือก 8 ธ.ค.). Use this only on edit/delete gates.
export async function isSuperadminActor(actorId: string | undefined | null): Promise<boolean> {
  if (!actorId) return false;
  const [[row]] = await pool.query<RowDataPacket[]>('SELECT account_type FROM employee WHERE id = ?', [actorId]);
  return row?.account_type === 'superadmin';
}
/** ผู้บริหาร or superadmin — may edit/delete without the owner's approval. */
export async function canOverrideActor(actorId: string | undefined | null): Promise<boolean> {
  if (!actorId) return false;
  const [[row]] = await pool.query<RowDataPacket[]>('SELECT account_type FROM employee WHERE id = ?', [actorId]);
  return row?.account_type === 'executive' || row?.account_type === 'superadmin';
}

// Anyone who can reach Employee Management's full view (admin/superadmin/executive) — mirrors the
// client's canManageEmployees. Decides employee-entity change requests (name/nickname changes).
export async function isEmployeeManagerActor(actorId: string | undefined | null): Promise<boolean> {
  if (!actorId) return false;
  const [[row]] = await pool.query<RowDataPacket[]>('SELECT account_type FROM employee WHERE id = ?', [actorId]);
  return row?.account_type === 'admin' || row?.account_type === 'superadmin' || row?.account_type === 'executive';
}

// Mirrors the client's canDeleteProject: only admin / Super Admin / ผู้บริหาร are ever offered a delete
// button for a project (a plain employee who owns one is not), so the server refuses everyone else too
// instead of relying on the button being hidden. Same set of accounts as isEmployeeManagerActor.
export const isProjectDeleterActor = isEmployeeManagerActor;

// Narrower than isEmployeeManagerActor — mirrors the client's canEditOrgStructure. A plain Admin
// can view the org chart but not add/rename/delete divisions or sections; only Super Admin and
// ผู้บริหาร can (see server/routes/org-structure.ts).
export async function isOrgStructureEditorActor(actorId: string | undefined | null): Promise<boolean> {
  if (!actorId) return false;
  const [[row]] = await pool.query<RowDataPacket[]>('SELECT account_type FROM employee WHERE id = ?', [actorId]);
  return row?.account_type === 'superadmin' || row?.account_type === 'executive';
}

// ผู้แทนผู้บริหารของโครงการ (sql/067 + 068): the executive ticks what the delegate may do in that project.
export const DELEGATE_PERMS = ['task_start', 'flag', 'close', 'edit'] as const;
export type DelegatePerm = typeof DELEGATE_PERMS[number];
const DEFAULT_DELEGATE_PERMS: DelegatePerm[] = ['task_start', 'flag'];
export function parseDelegatePerms(raw: unknown): DelegatePerm[] {
  if (raw == null || raw === '') return [...DEFAULT_DELEGATE_PERMS];
  try {
    const v = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(v) ? DELEGATE_PERMS.filter((p) => v.includes(p)) : [...DEFAULT_DELEGATE_PERMS];
  } catch { return [...DEFAULT_DELEGATE_PERMS]; }
}
export async function isProjectDelegate(projectId: string | null | undefined, actorId: string | undefined | null, perm: DelegatePerm): Promise<boolean> {
  if (!projectId || !actorId) return false;
  const [[p]] = await pool.query<RowDataPacket[]>('SELECT approval_delegate_id, delegate_perms FROM project WHERE id = ?', [projectId]);
  return !!p && p.approval_delegate_id === actorId && parseDelegatePerms(p.delegate_perms).includes(perm);
}

// ผู้บริหารเป็นผู้รับผิดชอบหลักของโครงการ (ผู้ใช้ 2569-12-08) = the project needs no executive approval to start —
// whichever owner presses "เริ่มโครงการ". True when any of these ids is an active executive.
export async function hasExecutiveOwner(ownerIds: string[]): Promise<boolean> {
  if (ownerIds.length === 0) return false;
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT e.id FROM employee e LEFT JOIN login l ON l.employee_id = e.id WHERE e.id IN (?) AND e.account_type = 'executive' AND COALESCE(l.is_active, 1) = 1 LIMIT 1`, [ownerIds]);
  return rows.length > 0;
}
