import { Router } from 'express';
import type { RowDataPacket } from 'mysql2';
import { pool, withTransaction } from '../db.ts';
import { nowBangkokDateTime, formatThaiDateShort, daysUntilBangkokDate } from '../lib/datetime.ts';
import { customStatusIds } from './project-custom-statuses.ts';
import { customTypeIds } from './project-custom-types.ts';
import { isOwner, isExecutiveActor, isSuperadminActor, isProjectDeleterActor, resolveValidOwnerIds, canOverrideActor, hasExecutiveOwner, isProjectDelegate, parseDelegatePerms, DELEGATE_PERMS } from '../lib/ownership.ts';
import { newId } from '../lib/ids.ts';
import { sendLineForNotification } from '../lib/line.ts';
import { notifyProjectRole } from '../lib/projectRoleNotify.ts';
import { projectStatusChangeError } from '../lib/projectApproval.ts';
import { sanitizeCompanyIds } from './companies.ts';
import { toLinkedDoc, SELECT_FIELDS as DOCUMENT_SELECT_FIELDS, type DocumentRowDb } from './documents.ts';

export const projectsRouter = Router();

const STATUSES = ['draft', 'pending_review', 'in_progress', 'on_hold', 'completed', 'cancelled', 'idea'];
const PRIORITIES = [1, 2, 3, 4, 5]; // numeric 1-5 scale, 1 = most important — same scale as project_task.priority
const PROJECT_TYPES = ['P', 'SP', 'I', 'C', 'B', 'FND'];

// A project's type can also be a user-created custom type id (project_custom_type table, its
// abbreviation doubling as the id) — same "checked fresh, not cached" reasoning as
// isValidProjectStatus below.
async function isValidProjectType(type: unknown): Promise<boolean> {
  if (typeof type !== 'string') return false;
  if (PROJECT_TYPES.includes(type)) return true;
  return (await customTypeIds()).includes(type);
}

// A project's status can also be a user-created custom status id (project_custom_status table),
// not just one of the 7 built-ins above — checked against the DB fresh each call rather than
// cached, since custom statuses are rare/low-volume and this keeps a newly-created one usable
// immediately with zero cache-invalidation logic to get wrong.
async function isValidProjectStatus(status: unknown): Promise<boolean> {
  if (typeof status !== 'string') return false;
  if (STATUSES.includes(status)) return true;
  return (await customStatusIds()).includes(status);
}

// Buddhist-era year, last 2 digits — e.g. 2026 -> 2569 -> "69". Computed from the same
// Bangkok-wall-clock source as every other timestamp this API writes (see lib/datetime.ts),
// not the server host's own locale/timezone.
function beYear2Digits(): string {
  const gregorianYear = Number(nowBangkokDateTime().slice(0, 4));
  return String((gregorianYear + 543) % 100).padStart(2, '0');
}

// New format: {abbreviation}-{2-digit BE year}-{type}-{sequence}, e.g. "WP-69-P-001" — sequence
// runs per year only (not per type or abbreviation), so it reads as "the Nth project created this
// year" regardless of type/abbreviation — per product decision (2569-09-20), the number should
// just keep incrementing project to project, not restart at 001 every time a new project happens
// to be the first of its type. Matches on the "-{year}-" substring anywhere in the code and reads
// the trailing segment (the sequence itself) via SUBSTRING_INDEX(code, '-', -1), so it doesn't
// care how many hyphens the abbreviation itself contains. Falls back to the old flat scheme when
// abbreviation/type aren't supplied, so a project can still always get a valid code.
async function generateProjectCode(abbreviation: string, type: string | null): Promise<string> {
  // mysql2 returns a MAX(CAST(...AS UNSIGNED)) aggregate as a JS string (BIGINT precision
  // safety), not a number — `Number(maxNum)` actually converts it at runtime; the previous
  // `maxNum as number` was a compile-time-only assertion, so `+ 1` silently string-concatenated
  // instead of adding once any row existed (e.g. "1" + 1 -> "11" instead of 2), corrupting every
  // code after the first ("PRJ-001" -> "PRJ-011" -> "PRJ-111" -> ...).
  if (abbreviation && type) {
    const yy = beYear2Digits();
    const [[{ maxNum }]] = await pool.query<RowDataPacket[]>(
      `SELECT COALESCE(MAX(CAST(SUBSTRING_INDEX(code, '-', -1) AS UNSIGNED)), 0) as maxNum FROM project WHERE code LIKE ?`,
      [`%-${yy}-%`]
    );
    return `${abbreviation}-${yy}-${type}-${String(Number(maxNum) + 1).padStart(3, '0')}`;
  }
  const [[{ maxNum }]] = await pool.query<RowDataPacket[]>(
    `SELECT COALESCE(MAX(CAST(SUBSTRING(code, 5) AS UNSIGNED)), 0) as maxNum FROM project WHERE code LIKE 'PRJ-%'`
  );
  return `PRJ-${String(Number(maxNum) + 1).padStart(3, '0')}`;
}

interface ProjectRowDb extends RowDataPacket {
  id: string;
  code: string;
  title: string;
  description: string | null;
  department: string | null;
  type: string | null;
  abbreviation: string | null;
  priority: string | null; // VARCHAR column storing '1'-'5' — converted to a number in toProjectRow
  budget: string | null; // DECIMAL comes back as a string from mysql2
  owner_employee_ids: string | null;
  member_employee_ids: string | null;
  member_duties: string | null;
  doc_folder_id: string | null;
  progress: number | null;
  start_date: string | null;
  end_date: string | null;
  status: string;
  created_by: string | null;
  parent_project_id: string | null;
  template_id: string | null;
  company_ids?: string | null;
  task_approval?: number | null;
  approval_delegate_id?: string | null;
  delegate_perms?: string | null;
  created_at: string;
  approved_at?: string | null;
}

// Same JSON-array-as-TEXT convention as employee.restricted_menu_ids — filters out anything that
// isn't a plain string id so a malformed body can't corrupt the stored list. Shared by both
// owner_employee_ids and member_employee_ids, which are stored identically.
function sanitizeIds(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : [];
}

// Same convention, but a JSON object (employeeId -> duty text) rather than an array — filters
// out anything whose key/value isn't a plain string.
function sanitizeMemberDuties(raw: unknown): Record<string, string> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  const result: Record<string, string> = {};
  for (const [id, duty] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof duty === 'string' && duty.trim()) result[id] = duty.trim();
  }
  return result;
}

// camelCase + Thai-formatted dates, matching the ProjectRow shape the client already renders
// (see projectBoard/types.ts) so ProjectTable/ProjectCard/ProjectDetail need no changes at all.
// startDateISO/endDateISO are the raw yyyy-mm-dd values alongside — the display fields are
// already Thai-formatted text and can't be fed back into an <input type="date"> for editing.
// Latest approval of the project (project_approval_log, sql/056) — null for one never approved (e.g. created by an executive).
const APPROVED_AT_SQL = "(SELECT MAX(l.created_at) FROM project_approval_log l WHERE l.project_id = project.id AND l.action = 'approved') AS approved_at";

function toProjectRow(r: ProjectRowDb) {
  return {
    id: r.id,
    code: r.code,
    title: r.title,
    description: r.description ?? undefined,
    department: r.department ?? undefined,
    type: r.type ?? undefined,
    abbreviation: r.abbreviation ?? undefined,
    priority: r.priority !== null ? Number(r.priority) : undefined,
    budget: r.budget !== null ? Number(r.budget) : null,
    ownerEmployeeIds: r.owner_employee_ids ? JSON.parse(r.owner_employee_ids) : [],
    memberEmployeeIds: r.member_employee_ids ? JSON.parse(r.member_employee_ids) : [],
    memberDuties: r.member_duties ? JSON.parse(r.member_duties) : undefined,
    docFolderId: r.doc_folder_id,
    progress: r.progress,
    startDate: formatThaiDateShort(r.start_date),
    endDate: formatThaiDateShort(r.end_date),
    startDateISO: r.start_date,
    endDateISO: r.end_date,
    createdDate: formatThaiDateShort(r.created_at ? r.created_at.slice(0, 10) : null),
    // Never stored — it's "days from right now", so it's computed fresh on every read.
    daysUntilDue: daysUntilBangkokDate(r.end_date),
    status: r.status,
    createdByEmployeeId: r.created_by ?? undefined,
    parentProjectId: r.parent_project_id ?? undefined,
    // แม่แบบการส่งงานที่ใช้ตอนสร้าง (sql/055) — null = ไม่ได้เลือก
    templateId: r.template_id ?? undefined,
    // บริษัท (sql/066) — tags, a project may belong to several.
    companyIds: r.company_ids ? JSON.parse(r.company_ids) as string[] : [],
    // ตั้งค่าโครงการ (sql/067): new tasks wait for an executive / the delegate before they start.
    taskApproval: Boolean(Number(r.task_approval ?? 0)),
    approvalDelegateId: r.approval_delegate_id ?? undefined,
    // what the delegate may do here (sql/068) — empty column = task_start + flag (the 067 behaviour)
    delegatePerms: parseDelegatePerms(r.delegate_perms),
    // ระยะเวลาการทำงาน: when an executive last approved it (sql/056) — the ดอง clock of its tasks starts no earlier.
    approvedAt: r.approved_at ?? undefined,
  };
}

// A parent is only meaningful for a "โครงการย่อย" (type SP) and must itself be a top-level
// "โครงการ" (type P) — never another sub-project, so a chain can never nest more than one level
// deep. Anything else (missing, wrong type, or the project pointing at itself) silently becomes
// no parent, same defensive fallback isValidProjectType/isValidProjectStatus already use for a
// bad value rather than hard-erroring the whole request over one field.
async function resolveParentProjectId(type: string | null, candidateId: unknown, ownId: string | null): Promise<string | null> {
  if (type !== 'SP' || typeof candidateId !== 'string' || !candidateId || candidateId === ownId) return null;
  const [[parent]] = await pool.query<RowDataPacket[]>('SELECT id FROM project WHERE id = ? AND type = ?', [candidateId, 'P']);
  return parent ? candidateId : null;
}

projectsRouter.get('/', async (_req, res) => {
  try {
    const [rows] = await pool.query<ProjectRowDb[]>(
      `SELECT id, code, title, description, department, type, abbreviation, priority, budget, owner_employee_ids,
              member_employee_ids, member_duties, doc_folder_id, progress, start_date, end_date, status, created_by, parent_project_id, template_id, company_ids, task_approval, approval_delegate_id, delegate_perms, created_at, ${APPROVED_AT_SQL}
       FROM project ORDER BY created_at DESC`
    );
    res.json(rows.map(toProjectRow));
  } catch (err) {
    console.error('GET /api/projects failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

// Generates both the internal id and the human-facing code server-side (see generateProjectCode)
// — the client used to guess the next code from the length of its own local array, which only
// worked because nothing else could ever be creating a project at the same time.
projectsRouter.post('/', async (req, res) => {
  const p = req.body ?? {};
  if (!p.title || typeof p.title !== 'string' || !p.title.trim()) {
    return res.status(400).json({ message: 'กรุณาระบุชื่อโครงการ' });
  }
  const priority = PRIORITIES.includes(p.priority) ? p.priority : null;
  const abbreviation = typeof p.abbreviation === 'string' ? p.abbreviation.trim().toUpperCase() : '';
  const ownerEmployeeIds = sanitizeIds(p.ownerEmployeeIds);
  const memberEmployeeIds = sanitizeIds(p.memberEmployeeIds);
  const memberDuties = sanitizeMemberDuties(p.memberDuties);
  // The name of the Drive folder to create for this project (CreateProjectModal's "สร้างโฟลเดอร์เอกสาร"
  // checkbox). Empty = no folder.
  const createFolderName = typeof p.createFolderName === 'string' ? p.createFolderName.trim() : '';

  try {
    const requested = (await isValidProjectStatus(p.status)) ? p.status : 'draft';
    // อนุมัติโครงการ (sql/056): only an executive's project starts approved; anyone else's starts as ร่าง/ไอเดีย.
    // An executive among the main owners counts as approved too (ผู้ใช้ 2569-12-08) — a ร่าง starts right away, a ไอเดีย stays one.
    const execOwned = await hasExecutiveOwner(ownerEmployeeIds);
    const status = (await isExecutiveActor(req.actorId)) ? requested
      : execOwned ? (requested === 'idea' ? 'idea' : ['draft', 'pending_review'].includes(requested) ? 'in_progress' : requested)
      : requested === 'idea' ? 'idea' : 'draft';
    const type = (await isValidProjectType(p.type)) ? p.type : null;
    const code = await generateProjectCode(abbreviation, type);
    // Server-generated. (An older browser tab may still send its own id along with a folder it made
    // itself before this request — that path is honoured unchanged.)
    const id = typeof p.id === 'string' && p.id ? p.id : `PROJ_${Date.now()}`;
    const parentProjectId = await resolveParentProjectId(type, p.parentProjectId, id);
    // Only a template that exists is remembered; anything else = no template.
    let templateId: string | null = null;
    if (typeof p.templateId === 'string' && p.templateId) {
      const [[tpl]] = await pool.query<RowDataPacket[]>('SELECT id FROM review_template WHERE id = ?', [p.templateId]);
      templateId = tpl ? p.templateId : null;
    }
    const companyIds = await sanitizeCompanyIds(p.companyIds);
    const now = nowBangkokDateTime();

    // The folder and the project are written in ONE transaction, so one can never exist without the
    // other: if the project can't be saved, the folder is rolled back with it instead of being left
    // behind in Drive (and a retry can't pile up duplicates).
    let createdFolderId: string | null = null;
    await withTransaction(async (conn) => {
      let docFolderId: string | null = p.docFolderId || null;
      if (createFolderName) {
        const [[actor]] = await conn.query<RowDataPacket[]>('SELECT name FROM employee WHERE id = ?', [req.actorId]);
        const actorName: string = actor?.name ?? '';
        const stamp = now.slice(0, 16); // Drive timestamps are minute-precision "YYYY-MM-DD HH:mm"
        createdFolderId = newId('DOC');
        await conn.query(
          `INSERT INTO document
             (id, name, kind, parent_id, url, file_data_url, file_mime_type, file_size, scope, project_id,
              task_id, creator_employee_id, version, last_updated, updated_by, history, created_at, updated_at)
           VALUES (?, ?, 'folder', NULL, NULL, NULL, NULL, NULL, 'โครงการ', ?, NULL, ?, 1, ?, ?, ?, ?, ?)`,
          [
            createdFolderId, createFolderName, id, req.actorId, stamp, actorName,
            JSON.stringify([{ version: 1, updatedBy: actorName, date: stamp, note: 'สร้างโฟลเดอร์จากการสร้างโครงการใหม่' }]),
            now, now,
          ]
        );
        docFolderId = createdFolderId;
      }

      await conn.query(
        `INSERT INTO project
           (id, code, title, description, department, type, abbreviation, priority, budget, owner_employee_ids,
            member_employee_ids, member_duties, doc_folder_id, progress, start_date, end_date, status, created_by, parent_project_id, template_id, company_ids, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id, code, p.title.trim(), p.description?.trim() || null, p.department || null, type, abbreviation || null, priority,
          p.budget ?? null, ownerEmployeeIds.length ? JSON.stringify(ownerEmployeeIds) : null, memberEmployeeIds.length ? JSON.stringify(memberEmployeeIds) : null,
          Object.keys(memberDuties).length ? JSON.stringify(memberDuties) : null,
          docFolderId, p.progress ?? 0, p.startDate || null, p.endDate || null, status, req.actorId, parentProjectId, templateId, companyIds.length ? JSON.stringify(companyIds) : null, now, now,
        ]
      );
    });

    const [[row]] = await pool.query<ProjectRowDb[]>(
      `SELECT id, code, title, description, department, type, abbreviation, priority, budget, owner_employee_ids,
              member_employee_ids, member_duties, doc_folder_id, progress, start_date, end_date, status, created_by, parent_project_id, template_id, company_ids, task_approval, approval_delegate_id, delegate_perms, created_at, ${APPROVED_AT_SQL}
       FROM project WHERE id = ?`,
      [id]
    );
    if (createdFolderId) {
      // Hand the new folder back with the project so the client can show it in Drive straight away.
      const [[folderRow]] = await pool.query<DocumentRowDb[]>(`SELECT ${DOCUMENT_SELECT_FIELDS} FROM document WHERE id = ?`, [createdFolderId]);
      return res.status(201).json({ ...toProjectRow(row), createdFolder: toLinkedDoc(folderRow) });
    }
    res.status(201).json(toProjectRow(row));
  } catch (err) {
    console.error('POST /api/projects failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

// Shared by the public PUT route and change-requests.ts's approve-an-edit-request path, so the
// exact same field-mapping logic applies a change whether it went through the instant path or the
// approval path — only whichever CALLER is trusted differs (the public route re-checks ownership
// each time; change-requests.ts applies straight through since a request only ever exists because
// the ownership check already sent it there instead of here).
export async function applyProjectFields(id: string, p: any) {
  const fields: string[] = [];
  const values: unknown[] = [];

  if (typeof p.title === 'string' && p.title.trim()) { fields.push('title = ?'); values.push(p.title.trim()); }
  if ('description' in p) { fields.push('description = ?'); values.push((p.description as string | undefined)?.trim() || null); }
  if ('department' in p) { fields.push('department = ?'); values.push(p.department || null); }
  // type/abbreviation are editable after creation (per spec), but the code itself — already
  // generated from whatever they were at creation time — is intentionally never regenerated, so
  // a project's code stays a stable identifier even if its type/abbreviation are corrected later.
  if ('type' in p) { fields.push('type = ?'); values.push((await isValidProjectType(p.type)) ? p.type : null); }
  if ('abbreviation' in p) { fields.push('abbreviation = ?'); values.push(typeof p.abbreviation === 'string' && p.abbreviation.trim() ? p.abbreviation.trim().toUpperCase() : null); }
  if ('priority' in p) { fields.push('priority = ?'); values.push(PRIORITIES.includes(p.priority) ? p.priority : null); }
  if ('budget' in p) { fields.push('budget = ?'); values.push(p.budget ?? null); }
  if ('ownerEmployeeIds' in p) {
    const ownerEmployeeIds = sanitizeIds(p.ownerEmployeeIds);
    fields.push('owner_employee_ids = ?');
    values.push(ownerEmployeeIds.length ? JSON.stringify(ownerEmployeeIds) : null);
  }
  if ('companyIds' in p) { const c = await sanitizeCompanyIds(p.companyIds); fields.push('company_ids = ?'); values.push(c.length ? JSON.stringify(c) : null); }
  if ('docFolderId' in p) { fields.push('doc_folder_id = ?'); values.push(p.docFolderId || null); }
  if ('memberEmployeeIds' in p) {
    const memberEmployeeIds = sanitizeIds(p.memberEmployeeIds);
    fields.push('member_employee_ids = ?');
    values.push(memberEmployeeIds.length ? JSON.stringify(memberEmployeeIds) : null);
  }
  if ('memberDuties' in p) {
    const memberDuties = sanitizeMemberDuties(p.memberDuties);
    fields.push('member_duties = ?');
    values.push(Object.keys(memberDuties).length ? JSON.stringify(memberDuties) : null);
  }
  if (typeof p.progress === 'number') { fields.push('progress = ?'); values.push(p.progress); }
  if ('startDate' in p) { fields.push('start_date = ?'); values.push(p.startDate || null); }
  if ('endDate' in p) { fields.push('end_date = ?'); values.push(p.endDate || null); }
  if (typeof p.status === 'string' && (await isValidProjectStatus(p.status))) { fields.push('status = ?'); values.push(p.status); }
  if ('parentProjectId' in p) {
    // Needs the project's own effective type to validate against — either what THIS same request
    // is also setting `type` to, or (if `type` isn't part of this update) whatever it's already
    // stored as.
    let effectiveType: string | null;
    if ('type' in p) {
      effectiveType = (await isValidProjectType(p.type)) ? p.type : null;
    } else {
      const [[current]] = await pool.query<RowDataPacket[]>('SELECT type FROM project WHERE id = ?', [id]);
      effectiveType = current?.type ?? null;
    }
    fields.push('parent_project_id = ?');
    values.push(await resolveParentProjectId(effectiveType, p.parentProjectId, id));
  }

  if (fields.length === 0) return null;

  fields.push('updated_at = ?');
  values.push(nowBangkokDateTime());
  await pool.query(`UPDATE project SET ${fields.join(', ')} WHERE id = ?`, [...values, id]);

  const [[row]] = await pool.query<ProjectRowDb[]>(
    `SELECT id, code, title, description, department, type, abbreviation, priority, budget, owner_employee_ids,
            member_employee_ids, member_duties, doc_folder_id, progress, start_date, end_date, status, created_by, parent_project_id, template_id, company_ids, task_approval, approval_delegate_id, delegate_perms, created_at, ${APPROVED_AT_SQL}
     FROM project WHERE id = ?`,
    [id]
  );
  return row ? toProjectRow(row) : null;
}

// Partial update — only touches fields actually present in the body.
projectsRouter.put('/:id', async (req, res) => {
  const p = req.body ?? {};

  try {
    // Once a project has ≥1 owner, only one of them may edit it directly — anyone else must file a
    // change_request instead (see change-requests.ts). An unowned project stays open to everyone,
    // same as before this feature existed.
    const [[existing]] = await pool.query<RowDataPacket[]>('SELECT owner_employee_ids FROM project WHERE id = ?', [req.params.id]);
    if (!existing) return res.status(404).json({ message: 'ไม่พบโครงการนี้' });
    const currentOwnerIds: string[] = existing.owner_employee_ids ? JSON.parse(existing.owner_employee_ids) : [];
    const validOwnerIds = await resolveValidOwnerIds(currentOwnerIds);
    // ผู้บริหาร (ผู้ใช้ 9 ธ.ค.): ลบ/ตั้งค่าโครงการได้ แต่แก้ข้อมูลโครงการได้เฉพาะที่ตัวเองเป็นผู้รับผิดชอบหลัก · Super Admin แก้ได้ทุกโครงการ
    if (!isOwner(validOwnerIds, p.actorEmployeeId) && !(await isSuperadminActor(p.actorEmployeeId)) && !(await isProjectDelegate(req.params.id, req.actorId, 'edit'))) {
      return res.status(409).json({ message: 'ต้องขออนุมัติจากผู้รับผิดชอบหลักก่อนจึงจะแก้ไขได้', requiresApproval: true });
    }

    if (typeof p.status === 'string') {
      const [[cur]] = await pool.query<RowDataPacket[]>('SELECT status FROM project WHERE id = ?', [req.params.id]);
      const why = projectStatusChangeError(cur?.status ?? null, p.status, await isExecutiveActor(req.actorId));
      if (why) return res.status(403).json({ message: why });
    }
    const row = await applyProjectFields(req.params.id, p);
    if (!row) return res.status(400).json({ message: 'ไม่มีข้อมูลที่จะอัปเดต' });
    // Returns the freshly-formatted row (not just {id}) so the client can replace its local copy
    // outright — updates may include raw ISO dates, which must never leak into the Thai-formatted
    // display fields the rest of the UI reads directly off ProjectRow.
    res.json(row);
  } catch (err) {
    console.error('PUT /api/projects/:id failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

// Deleting a project takes its tasks with it (FK cascade), and now also everything else that only
// makes sense inside it: its Drive files/folders and any pending change requests. Vault secrets
// filed under the project are never destroyed — they move back to their creator's personal vault,
// so nobody loses a password just because a project ended.
export async function deleteProjectCascade(projectId: string): Promise<void> {
  await withTransaction(async (conn) => {
    await conn.query(
      `DELETE FROM change_request
       WHERE (entity_type = 'project' AND entity_id = ?)
          OR (entity_type = 'project_task' AND entity_id IN (SELECT id FROM project_task WHERE project_id = ?))`,
      [projectId, projectId]
    );
    await conn.query(
      `DELETE FROM deadline_reminder
       WHERE (entity_type = 'project' AND entity_id = ?)
          OR (entity_type = 'task' AND entity_id IN (SELECT id FROM project_task WHERE project_id = ?))`,
      [projectId, projectId]
    );
    await conn.query('DELETE FROM document WHERE project_id = ?', [projectId]);
    await conn.query(
      `UPDATE credential SET scope = 'ส่วนตัว', project_id = NULL, team = NULL, updated_at = ? WHERE scope = 'โครงการ' AND project_id = ?`,
      [nowBangkokDateTime(), projectId]
    );
    // Approval history (sql/056) and task folders (sql/076) — tolerated while those tables don't exist yet.
    await conn.query('DELETE FROM project_approval_log WHERE project_id = ?', [projectId]).catch((err) => { if ((err as { code?: string }).code !== 'ER_NO_SUCH_TABLE') throw err; });
    await conn.query('DELETE FROM project_task_folder WHERE project_id = ?', [projectId]).catch((err) => { if ((err as { errno?: number; code?: string }).errno !== 1146 && (err as { code?: string }).code !== 'ER_NO_SUCH_TABLE') throw err; });
    await conn.query('DELETE FROM project WHERE id = ?', [projectId]);
  });
}

// One project in the shape GET /api/projects returns (used by project-approvals.ts).
export async function fetchProjectRow(id: string) {
  const [[row]] = await pool.query<ProjectRowDb[]>(
    `SELECT id, code, title, description, department, type, abbreviation, priority, budget, owner_employee_ids,
            member_employee_ids, member_duties, doc_folder_id, progress, start_date, end_date, status, created_by, parent_project_id, template_id, company_ids, task_approval, approval_delegate_id, delegate_perms, created_at, ${APPROVED_AT_SQL}
     FROM project WHERE id = ?`,
    [id]
  );
  return row ? toProjectRow(row) : null;
}


// ตั้งค่าโครงการ (sql/067 + 068) — executives: อนุมัติงานก่อนเริ่ม on/off + ผู้แทนผู้บริหารของโครงการนี้ + what the delegate may do.
// A delegate holding 'edit' may flip the switch only (never who the delegate is or their rights).
// Turning it off lets every task still waiting go ahead (ones already ไม่อนุมัติ stay so).
projectsRouter.put('/:id/settings', async (req, res) => {
  const exec = await isExecutiveActor(req.actorId);
  // ผู้ใช้ 14 ธ.ค. 2569: the project's ผู้รับผิดชอบหลัก may flip อนุมัติงานก่อนเริ่ม too (like a delegate with edit) — not the delegate or its rights.
  const [[own]] = await pool.query<RowDataPacket[]>(`SELECT id FROM project WHERE id = ? AND JSON_CONTAINS(COALESCE(owner_employee_ids, '[]'), JSON_QUOTE(?))`, [req.params.id, req.actorId]);
  if (!exec && !own && !(await isProjectDelegate(req.params.id, req.actorId, 'edit'))) return res.status(403).json({ message: 'เฉพาะผู้บริหาร ผู้รับผิดชอบหลัก หรือผู้แทนที่ได้รับสิทธิ์' });
  const b = req.body ?? {};
  try {
    const [[cur]] = await pool.query<RowDataPacket[]>('SELECT id, approval_delegate_id, delegate_perms FROM project WHERE id = ?', [req.params.id]);
    if (!cur) return res.status(404).json({ message: 'ไม่พบโครงการนี้' });
    const on = b.taskApproval === true;
    // ผู้ใช้ 14 ธ.ค. 2569: the owner may pick the ผู้แทน too, but only hand out อนุมัติงานก่อนเริ่ม (task_start) —
    // the steps that stand in for an executive (🚩, closing the project, settings) stay the executives' call.
    const ownerSets = !exec && !!own && 'approvalDelegateId' in b;
    const asked = typeof b.approvalDelegateId === 'string' && b.approvalDelegateId ? b.approvalDelegateId as string : null;
    let delegate: string | null = exec || ownerSets ? asked : cur.approval_delegate_id ?? null;
    let perms = !exec ? parseDelegatePerms(cur.delegate_perms)
      : Array.isArray(b.delegatePerms) ? DELEGATE_PERMS.filter((x) => b.delegatePerms.includes(x)) : parseDelegatePerms(cur.delegate_perms);
    if (ownerSets) {
      const wantStart = Array.isArray(b.delegatePerms) && b.delegatePerms.includes('task_start');
      const kept = delegate && delegate === cur.approval_delegate_id ? perms.filter((x) => x !== 'task_start') : [];
      perms = wantStart ? ['task_start', ...kept] : kept;
    }
    if ((exec || ownerSets) && delegate) {
      const [[e]] = await pool.query<RowDataPacket[]>('SELECT e.id FROM employee e LEFT JOIN login l ON l.employee_id = e.id WHERE e.id = ? AND COALESCE(l.is_active, 1) = 1', [delegate]);
      if (!e) delegate = null;
    }
    const now = nowBangkokDateTime();
    await pool.query('UPDATE project SET task_approval = ?, approval_delegate_id = ?, delegate_perms = ?, updated_at = ? WHERE id = ?', [on ? 1 : 0, delegate, JSON.stringify(perms), now, req.params.id]);
    if (delegate) await notifyProjectRole('delegate', cur.approval_delegate_id ? [cur.approval_delegate_id] : [], [delegate], req.params.id, req.actorId).catch((e) => console.error('notify delegate failed:', e));
    if (!on) await pool.query("UPDATE project_task SET exec_ok = NULL, exec_ok_at = NULL WHERE project_id = ? AND exec_ok = 'wait'", [req.params.id]);
    const [[row]] = await pool.query<ProjectRowDb[]>(
      `SELECT id, code, title, description, department, type, abbreviation, priority, budget, owner_employee_ids,
              member_employee_ids, member_duties, doc_folder_id, progress, start_date, end_date, status, created_by, parent_project_id, template_id, company_ids, task_approval, approval_delegate_id, delegate_perms, created_at, ${APPROVED_AT_SQL}
       FROM project WHERE id = ?`, [req.params.id]);
    res.json(toProjectRow(row));
  } catch (err) {
    console.error('PUT /api/projects/:id/settings failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

// ลบโครงการเอง (ผู้ใช้ 21 ธ.ค. 2569): what a delete takes with it, and whose — "others" = a task someone else
// created or works on, a file someone else uploaded.
async function projectDeleteImpact(projectId: string, me: string) {
  const [tasks] = await pool.query<RowDataPacket[]>('SELECT creator_employee_id, assignee_employee_ids FROM project_task WHERE project_id = ?', [projectId]);
  const [docs] = await pool.query<RowDataPacket[]>("SELECT creator_employee_id FROM document WHERE project_id = ? AND kind <> 'folder'", [projectId]);
  const others = new Set<string>();
  let otherTasks = 0;
  for (const t of tasks) {
    let a: string[] = [];
    try { a = t.assignee_employee_ids ? JSON.parse(String(t.assignee_employee_ids)) : []; } catch { /* none */ }
    const people = [t.creator_employee_id, ...a].filter((x): x is string => typeof x === 'string' && !!x && x !== me);
    if (people.length) { otherTasks++; people.forEach((p) => others.add(p)); }
  }
  let otherFiles = 0;
  for (const d of docs) if (d.creator_employee_id && d.creator_employee_id !== me) { otherFiles++; others.add(d.creator_employee_id); }
  return { tasks: tasks.length, files: docs.length, otherTasks, otherFiles, otherPeople: [...others] };
}
/** The person who created the project may delete it themselves (no executive needed) — only while they're still
 * one of its ผู้รับผิดชอบหลัก (a creator later moved to plain member can't), or nobody is. */
async function isProjectCreator(projectId: string, me: string | undefined): Promise<boolean> {
  if (!me) return false;
  const [[p]] = await pool.query<RowDataPacket[]>('SELECT created_by, owner_employee_ids FROM project WHERE id = ?', [projectId]);
  if (!p || p.created_by !== me) return false;
  let owners: string[] = [];
  try { const v = p.owner_employee_ids ? JSON.parse(String(p.owner_employee_ids)) : []; owners = Array.isArray(v) ? v : []; } catch { /* none */ }
  return owners.length === 0 || owners.includes(me);
}

projectsRouter.get('/:id/delete-impact', async (req, res) => {
  try {
    const me = req.actorId as string;
    if (!(await isProjectDeleterActor(me)) && !(await isProjectCreator(req.params.id, me))) return res.status(403).json({ message: 'ไม่มีสิทธิ์ลบโครงการนี้' });
    const { otherPeople, ...counts } = await projectDeleteImpact(req.params.id, me);
    res.json({ ...counts, otherPeople: otherPeople.length });
  } catch (err) {
    console.error('GET /api/projects/:id/delete-impact failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

projectsRouter.delete('/:id', async (req, res) => {
  try {
    const deleteActorId = req.actorId;
    // The creator deletes their own project right away (ผู้ใช้ 21 ธ.ค. 2569). If other people's work goes with
    // it, the executives and everyone involved are told. Otherwise only admin / Super Admin / ผู้บริหาร may.
    if (!(await isProjectDeleterActor(deleteActorId))) {
      if (!(await isProjectCreator(req.params.id, deleteActorId))) {
        return res.status(403).json({ message: 'ลบได้เฉพาะคนที่สร้างโครงการ (หรือ Admin / ผู้บริหาร)' });
      }
      const me = deleteActorId as string;
      const [[p]] = await pool.query<RowDataPacket[]>('SELECT title, owner_employee_ids, member_employee_ids FROM project WHERE id = ?', [req.params.id]);
      const impact = await projectDeleteImpact(req.params.id, me);
      await deleteProjectCascade(req.params.id);
      if (impact.otherTasks + impact.otherFiles > 0) {
        const ids = (v: unknown): string[] => { try { const x = v ? JSON.parse(String(v)) : []; return Array.isArray(x) ? x : []; } catch { return []; } };
        const [execs] = await pool.query<RowDataPacket[]>(`SELECT e.id FROM employee e LEFT JOIN login l ON l.employee_id = e.id WHERE e.account_type = 'executive' AND COALESCE(l.is_active, 1) = 1`);
        const [[who]] = await pool.query<RowDataPacket[]>('SELECT name, nickname FROM employee WHERE id = ?', [me]);
        const whoName = who ? (who.nickname ? `${who.name} (${who.nickname})` : who.name) : 'ผู้สร้างโครงการ';
        const parts = [impact.tasks ? `งาน ${impact.tasks} งาน` : '', impact.files ? `ไฟล์ ${impact.files} ไฟล์` : ''].filter(Boolean).join(' และ ');
        const message = `โครงการ "${p?.title ?? ''}" ถูกลบโดย ${whoName}${parts ? ` · ${parts}ในโครงการถูกลบไปด้วย` : ''}`;
        const targets = new Set([...execs.map((e) => e.id as string), ...ids(p?.owner_employee_ids), ...ids(p?.member_employee_ids), ...impact.otherPeople]);
        targets.delete(me);
        const now = nowBangkokDateTime();
        for (const target of targets) {
          const nid = newId('notif');
          await pool.query(
            `INSERT INTO notification (id, target_employee_id, title, message, type, category, is_read, created_at) VALUES (?, ?, 'โครงการถูกลบ', ?, 'warning', 'assignment', FALSE, ?)`,
            [nid, target, message, now]);
          void sendLineForNotification({ id: nid, targetEmployeeId: target, title: 'โครงการถูกลบ', message, category: 'assignment', actorId: me });
        }
      }
      return res.status(204).end();
    }
    const [[existing]] = await pool.query<RowDataPacket[]>('SELECT owner_employee_ids FROM project WHERE id = ?', [req.params.id]);
    if (!existing) return res.status(404).json({ message: 'ไม่พบโครงการนี้' });
    const currentOwnerIds: string[] = existing.owner_employee_ids ? JSON.parse(existing.owner_employee_ids) : [];
    const validOwnerIds = await resolveValidOwnerIds(currentOwnerIds);
    if (!isOwner(validOwnerIds, deleteActorId) && !(await canOverrideActor(deleteActorId))) {
      return res.status(409).json({ message: 'ต้องขออนุมัติจากผู้รับผิดชอบหลักก่อนจึงจะลบได้', requiresApproval: true });
    }

    await deleteProjectCascade(req.params.id);
    res.status(204).end();
  } catch (err) {
    console.error('DELETE /api/projects/:id failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});
