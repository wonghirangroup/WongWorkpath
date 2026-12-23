import { Router, type Request, type Response } from 'express';
import type { RowDataPacket } from 'mysql2';
import { pool, withTransaction } from '../db.ts';
import { sendLineForNotification } from '../lib/line.ts';
import { nowBangkokDateTime, formatThaiDateShort, daysUntilBangkokDate, bangkokDateTimeFrom } from '../lib/datetime.ts';
import { newId } from '../lib/ids.ts';
import { freeDocName } from '../lib/docNames.ts';
import { ensureProjectDocRoot, ensureTaskFolderDoc, relocateTaskDocs } from '../lib/taskFolderDrive.ts';
import { isOwner, isExecutiveActor, resolveValidOwnerIds, isEmployeeManagerActor, canOverrideActor, isSuperadminActor, isProjectDelegate, parseDelegatePerms, type DelegatePerm } from '../lib/ownership.ts';
import { isApprovalGated, projectStatusOf, taskStatusChangeError, TASK_BLOCKED_BY_APPROVAL_MESSAGE } from '../lib/projectApproval.ts';

export const projectTasksRouter = Router();

const STATUSES = ['todo', 'in_progress', 'review', 'blocked', 'done'];
const PRIORITIES = [1, 2, 3, 4, 5]; // numeric 1-5 scale, 1 = most important — same scale as project.priority

interface ProjectTaskRowDb extends RowDataPacket {
  id: string;
  project_id: string;
  title: string;
  description: string | null;
  status: string;
  priority: string | null; // VARCHAR column storing '1'-'5' — converted to a number in toProjectTask
  assignee_employee_ids: string | null;
  reviewer_employee_ids: string | null;
  creator_employee_id: string | null;
  start_date: string | null;
  due_date: string | null;
  due_time: string | null;
  progress: number;
  checklist: string | null;
  submission_note: string | null;
  submission_file_ids: string | null;
  review_note: string | null;
  blocked_reason: string | null;
  parent_task_id: string | null;
  folder_id: string | null;
  is_important: number;
  template_id?: string | null;
  visibility: string;
  review_stage: number;
  from_executive_id: string | null;
  relay_legs: string | null;
  relay_leg: number | null;
  accepted_at: string | null;
  routine_id?: string | null;
  phase_no: number | null;
  ack_status: string | null;
  ack_head_id: string | null;
  ack_reason: string | null;
  ack_by?: string | null;
  ack_at: string | null;
  exec_ok?: string | null;
  exec_ok_reason?: string | null;
  exec_ok_by?: string | null;
  unread_comment_count: number;
}

// ส่งต่อแผนก (migration 058): one leg per ฝ่าย, in order. A leg's people are filled in when the task reaches it
// (that ฝ่าย's head, or deputy) and kept after it's passed so relay_back can hand it back to them.
interface RelayLeg {
  divisionId: string;
  division: string;
  assigneeIds?: string[];
  reviewerIds?: string[];
  passedAt?: string | null;
}
function parseLegs(raw: string | null | undefined): RelayLeg[] {
  if (!raw) return [];
  try { const v = JSON.parse(raw); return Array.isArray(v) ? v : []; } catch { return []; }
}

// Same JSON-array-as-TEXT convention as project.member_employee_ids.
function sanitizeChecklist(raw: unknown): { label: string; done: boolean }[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is { label: unknown; done: unknown } => typeof item === 'object' && item !== null)
    .map((item) => ({ label: typeof item.label === 'string' ? item.label : '', done: Boolean(item.done) }));
}

// Same JSON-array-as-TEXT convention, for the Doc Vault file ids attached at submission time, and
// for assignee/reviewer employee ids (a task can have more than one of either).
function sanitizeIds(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : [];
}

// startDateISO/dueDateISO mirror ProjectRow's own startDateISO/endDateISO pattern — the display
// fields (startDate/dueDate) stay pre-formatted Thai text so ProjectDetail's tables/team tab need
// no changes, while the *ISO fields let AddTaskModal's edit mode populate <input type="date">.
function toProjectTask(r: ProjectTaskRowDb) {
  return {
    id: r.id,
    projectId: r.project_id,
    title: r.title,
    description: r.description ?? undefined,
    status: r.status,
    priority: r.priority !== null ? Number(r.priority) : undefined,
    assigneeEmployeeIds: r.assignee_employee_ids ? JSON.parse(r.assignee_employee_ids) : [],
    reviewerEmployeeIds: r.reviewer_employee_ids ? JSON.parse(r.reviewer_employee_ids) : [],
    creatorEmployeeId: r.creator_employee_id ?? undefined,
    startDate: formatThaiDateShort(r.start_date),
    dueDate: formatThaiDateShort(r.due_date),
    startDateISO: r.start_date,
    dueDateISO: r.due_date,
    dueTime: r.due_time,
    daysUntilDue: daysUntilBangkokDate(r.due_date),
    progress: r.progress,
    checklist: r.checklist ? JSON.parse(r.checklist) : [],
    submissionNote: r.submission_note ?? undefined,
    submissionFileIds: r.submission_file_ids ? JSON.parse(r.submission_file_ids) : [],
    reviewNote: r.review_note ?? undefined,
    blockedReason: r.blocked_reason ?? undefined,
    parentTaskId: r.parent_task_id ?? undefined,
    folderId: r.folder_id ?? undefined,
    // วงจรงาน ขั้น 1 (migration 052): 🚩 two-step review, which step a 'review' task waits on, who assigned it.
    isImportant: Boolean(r.is_important),
    // งานเดี่ยว (no project) can be ส่วนตัว — seen only by its creator and doer.
    visibility: r.visibility === 'private' ? 'private' : 'public',
    reviewStage: r.status === 'review' ? (Number(r.review_stage) || 1) : 0,
    fromExecutiveId: r.from_executive_id ?? undefined,
    relayLegs: r.relay_leg === null || r.relay_leg === undefined ? undefined
      : parseLegs(r.relay_legs).map((l) => ({ division: l.division, passedAt: l.passedAt ?? undefined })),
    relayLeg: r.relay_leg ?? undefined,
    // รับงานแล้ว (migration 059): the doer accepted a topic an executive handed them.
    acceptedAt: r.accepted_at ?? undefined,
    // งานประจำ (migration 075): made by a routine.
    routineId: r.routine_id ?? undefined,
    // Phase (migration 060): the closed phase this task was filed under — undefined = the current one.
    phaseNo: r.phase_no ?? undefined,
    // หัวหน้ารับทราบ (migration 063): wait / ok / no — undefined = this task needs no acknowledgement.
    ackStatus: r.ack_status === 'wait' || r.ack_status === 'ok' || r.ack_status === 'no' ? r.ack_status : undefined,
    ackHeadId: r.ack_head_id ?? undefined,
    ackReason: r.ack_reason ?? undefined,
    ackAt: r.ack_at ?? undefined,
    ackBy: r.ack_by ?? undefined,
    // ตั้งค่าโครงการ → อนุมัติงานก่อนเริ่ม (migration 067): wait / ok / no — undefined = no approval needed.
    execOk: r.exec_ok === 'wait' || r.exec_ok === 'ok' || r.exec_ok === 'no' ? r.exec_ok : undefined,
    execOkReason: r.exec_ok_reason ?? undefined,
    execOkBy: r.exec_ok_by ?? undefined,
    templateId: r.template_id ?? undefined,
    // How many of this task's comments the CURRENT viewer hasn't seen yet (not the thread's total
    // size) — see the unread_comment_count subquery below and task_comment_read's own comment.
    commentCount: Number(r.unread_comment_count ?? 0),
  };
}

// unread_comment_count is a correlated subquery bound to the viewing employee (the leading `?` —
// every caller must pass req.actorId as the FIRST bind param, before any of the query's own), not a
// join — every query below does a plain `FROM project_task` with no alias, so `project_task.id` here
// always resolves unambiguously regardless of how many rows (one or the whole table) it selects.
// No task_comment_read row for this employee+task = they've never opened it, so every comment in it
// still counts (the '1970-01-01' fallback is older than anything real).
const SELECT_FIELDS = `id, project_id, title, description, status, priority, assignee_employee_ids, reviewer_employee_ids, creator_employee_id, start_date, due_date, due_time, progress, checklist, submission_note, submission_file_ids, review_note, blocked_reason, parent_task_id, folder_id, is_important, review_stage, from_executive_id, visibility, relay_legs, relay_leg, accepted_at, phase_no, ack_status, ack_head_id, ack_reason, ack_at, ack_by, exec_ok, exec_ok_reason, exec_ok_by, template_id, routine_id,
  (SELECT COUNT(*) FROM task_comment tc WHERE tc.task_id = project_task.id
     AND tc.created_at > COALESCE((SELECT tcr.last_read_at FROM task_comment_read tcr WHERE tcr.employee_id = ? AND tcr.task_id = project_task.id), '1970-01-01 00:00:00')
  ) AS unread_comment_count`;

// A task ("หัวข้อ" is just this same task type, created through a differently-labeled tab — see
// AddTaskModal.tsx) with 1+ subtasks has its own status fully derived from them, never manually
// set: 'in_progress' the moment it has any subtask that isn't 'done' — including the instant it
// gains its very first one — and 'done' only once every one of its subtasks is. Called after any
// create/update/delete that could change what a parent's children look like; walks upward through
// as many levels of nesting as exist (a topic's own parent could itself be someone else's subtask),
// stopping the moment a level's derived status doesn't actually need to change, since its own
// parent's status only depends on whether ITS children just changed.
export async function recomputeAncestorStatuses(startParentId: string): Promise<void> {
  let pid: string | null = startParentId;
  while (pid) {
    const [children] = await pool.query<RowDataPacket[]>('SELECT status FROM project_task WHERE parent_task_id = ?', [pid]);
    if (children.length === 0) break; // no subtasks (any longer) — leave its status exactly as it already is, freely editable again
    // H9 (2569-12-01): the parent is never marked done for you any more — its doer sends it once every
    // subtask is done (submit refuses earlier). It's only nudged from ยังไม่เริ่ม to กำลังทำ.
    const open = children.some((c) => c.status !== 'done' && c.status !== 'cancelled');
    const [[parentRow]] = await pool.query<RowDataPacket[]>('SELECT status, parent_task_id FROM project_task WHERE id = ?', [pid]);
    if (!parentRow || !open || parentRow.status !== 'todo') break;
    const nextStatus = 'in_progress';
    await pool.query('UPDATE project_task SET status = ?, updated_at = ? WHERE id = ?', [nextStatus, nowBangkokDateTime(), pid]);
    pid = parentRow.parent_task_id;
  }
}

// คำขอย้ายงานเข้าโครงการที่ชื่อซ้ำ — pending ones I may decide (creator of the existing task / executive) or that I sent.
projectTasksRouter.get('/move-requests', async (req, res) => {
  try {
    const me = req.actorId as string;
    const exec = await isExecutiveActor(me);
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT r.id, r.task_id, r.requester_id, r.reason, r.created_at, r.target_project_id, r.target_task_id,
              t.title AS task_title, d.title AS target_title, d.creator_employee_id AS target_creator, p.title AS project_title
       FROM task_request r JOIN project_task t ON t.id = r.task_id
       LEFT JOIN project_task d ON d.id = r.target_task_id LEFT JOIN project p ON p.id = r.target_project_id
       WHERE r.kind = 'move' AND r.status = 'pending' ORDER BY r.created_at`);
    res.json(rows.filter((r) => exec || r.target_creator === me || r.requester_id === me).map((r) => ({
      id: r.id, taskId: r.task_id, taskTitle: r.task_title, requesterId: r.requester_id, reason: r.reason, createdAt: r.created_at,
      projectId: r.target_project_id, projectTitle: r.project_title, targetTaskId: r.target_task_id, targetTitle: r.target_title,
      canDecide: exec || r.target_creator === me,
    })));
  } catch (err) {
    if ((err as { code?: string }).code === 'ER_BAD_FIELD_ERROR') return res.json([]);
    console.error('GET /api/project-tasks/move-requests failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});
projectTasksRouter.post('/move-requests/:rid/decide', async (req, res) => {
  const me = req.actorId as string;
  const choice = req.body?.choice;
  const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
  if (!['replace', 'copy', 'reject'].includes(choice)) return res.status(400).json({ message: 'กรุณาเลือก ย้ายทับ / เก็บทั้งคู่ / ไม่ย้าย' });
  try {
    const [[r]] = await pool.query<RowDataPacket[]>(`SELECT * FROM task_request WHERE id = ? AND kind = 'move'`, [req.params.rid]);
    if (!r) return res.status(404).json({ message: 'ไม่พบคำขอนี้' });
    if (r.status !== 'pending') return res.status(409).json({ message: 'คำขอนี้ตัดสินไปแล้ว' });
    const exec = await isExecutiveActor(me);
    const [[dup]] = await pool.query<RowDataPacket[]>('SELECT id, title, creator_employee_id, status, assignee_employee_ids, parent_task_id FROM project_task WHERE id = ?', [r.target_task_id]);
    if (!exec && dup?.creator_employee_id !== me) return res.status(403).json({ message: 'เฉพาะคนสร้างงานเดิมหรือผู้บริหาร' });
    const [[t]] = await pool.query<RowDataPacket[]>('SELECT id, project_id, status, creator_employee_id, visibility, parent_task_id, ack_status, exec_ok, title, assignee_employee_ids, reviewer_employee_ids FROM project_task WHERE id = ?', [r.task_id]);
    const close = async (status: string) => pool.query('UPDATE task_request SET status = ?, decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?', [status, me, nowBangkokDateTime(), note || choice, r.id]);
    if (choice === 'reject') {
      await close('rejected');
      await notifyTask([r.requester_id], me, 'ไม่อนุมัติย้ายงานเข้าโครงการ', `งาน "${t?.title ?? ''}"${note ? `: ${note}` : ''}`, r.target_project_id, 'warning');
      return res.json({ ok: true });
    }
    if (!t || t.status === 'cancelled') { await close('withdrawn'); return res.status(409).json({ message: 'งานที่ขอย้ายถูกลบไปแล้ว' }); }
    // Checked again as the requester: the task may have moved, the project closed, or they left the team since.
    const chk = await moveCheck(t, r.target_project_id, t.creator_employee_id, await isExecutiveActor(t.creator_employee_id));
    if ('error' in chk) { await close('withdrawn'); return res.status(chk.status).json({ message: chk.error }); }
    const live = dup && dup.status !== 'cancelled' && dup.title.trim().toLowerCase() === t.title.trim().toLowerCase();
    if (live && choice === 'replace') await replaceTask(dup, me, t.title);
    const set = await moveFields(t, chk.p, me);
    if (live && choice === 'copy') set.title = await copyTitle(chk.p.id, t.title, t.id);
    set.updated_at = nowBangkokDateTime();
    await pool.query(`UPDATE project_task SET ${Object.keys(set).map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...Object.values(set), t.id]);
    await logTaskEvent(t.id, me, 'moved_to_project', choice === 'replace' ? 'ย้ายทับงานเดิม' : 'เก็บทั้งคู่');
    await close('approved');
    await notifyTask([r.requester_id], me, 'ย้ายงานเข้าโครงการแล้ว', `งาน "${t.title}" เข้าโครงการ "${chk.p.title}" แล้ว · ${choice === 'replace' ? 'แทนที่งานเดิม' : `เก็บทั้งคู่ · ชื่อใหม่ "${set.title ?? t.title}"`}`, chk.p.id, 'success');
    res.json({ ok: true });
  } catch (err) {
    console.error('POST /api/project-tasks/move-requests/:rid/decide failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

// ลบแล้ว (H2): tasks deleted with their history kept — read-only, newest first, same visibility rule.
// ถังขยะ keeps a deleted task for TRASH_DAYS (ผู้ใช้ 2569-12-09, like Google Drive). After that it leaves the trash and
// can't be restored — the row and its history stay in the table (nothing is erased), it just isn't offered any more.
const TRASH_DAYS = 30;
const trashCutoff = () => bangkokDateTimeFrom(new Date(Date.now() - TRASH_DAYS * 86_400_000));
projectTasksRouter.get('/cancelled', async (req, res) => {
  try {
    const [rows] = await pool.query<ProjectTaskRowDb[]>(
      `SELECT ${SELECT_FIELDS}, cancelled_reason, cancelled_by, cancelled_at FROM project_task
       WHERE status = 'cancelled' AND (cancelled_at IS NULL OR cancelled_at >= ?) AND (visibility = 'public' OR creator_employee_id = ? OR JSON_CONTAINS(COALESCE(assignee_employee_ids, '[]'), JSON_QUOTE(?)))
       ORDER BY cancelled_at DESC`,
      [req.actorId, trashCutoff(), req.actorId, req.actorId]
    );
    res.json(rows.map((r) => ({ ...toProjectTask(r), cancelledReason: r.cancelled_reason ?? undefined, cancelledBy: r.cancelled_by ?? undefined, cancelledAt: r.cancelled_at ?? undefined })));
  } catch (err) {
    console.error('GET /api/project-tasks/cancelled failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

// ลบถาวรจากถังขยะ (2569-12-21): permanently removes one or more trashed tasks deleted by this user (or Super Admin).
projectTasksRouter.post('/cancelled/purge', async (req, res) => {
  const me = req.actorId as string;
  const rawIds: unknown[] = Array.isArray(req.body?.ids) ? req.body.ids : [];
  const ids = [...new Set(rawIds.filter((x): x is string => typeof x === 'string' && x.length > 0))];
  if (ids.length === 0) return res.status(400).json({ message: 'กรุณาเลือกรายการที่ต้องการลบ' });

  try {
    const superadmin = await isSuperadminActor(me);
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id, status, cancelled_by FROM project_task WHERE id IN (${ids.map(() => '?').join(',')})`,
      ids,
    );
    const allowedIds = rows
      .filter((r) => r.status === 'cancelled' && (r.cancelled_by === me || superadmin))
      .map((r) => String(r.id));

    if (allowedIds.length === 0) {
      return res.status(403).json({ message: 'ลบถาวรได้เฉพาะรายการที่คุณเป็นคนลบในถังขยะ' });
    }

    for (const id of allowedIds) {
      await deleteTaskCascade(id);
    }
    res.json({ deletedIds: allowedIds });
  } catch (err) {
    console.error('POST /api/project-tasks/cancelled/purge failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

projectTasksRouter.get('/', async (req, res) => {
  try {
    const [rows] = await pool.query<ProjectTaskRowDb[]>(
      `SELECT ${SELECT_FIELDS} FROM project_task
       WHERE status <> 'cancelled' AND (visibility = 'public' OR creator_employee_id = ? OR JSON_CONTAINS(COALESCE(assignee_employee_ids, '[]'), JSON_QUOTE(?)))
       ORDER BY created_at DESC`,
      [req.actorId, req.actorId, req.actorId]
    );
    res.json(rows.map(toProjectTask));
  } catch (err) {
    console.error('GET /api/project-tasks failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

// ระยะเวลาการทำงาน (หน้ารายงาน): the steps that move a task's clock, for every task the caller can see — oldest
// first. Same visibility rule as the list above (a private task only for its creator / doers).
const TIMING_KINDS = ['created', 'assigned', 'reassigned', 'relayed', 'relayed_back', 'start', 'split', 'submit', 'passed',
  'passed_to_exec', 'approve', 'send_back', 'reopen', 'closed_self'];
projectTasksRouter.get('/timing', async (req, res) => {
  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT e.task_id, e.kind, e.data, e.created_at FROM task_event e JOIN project_task t ON t.id = e.task_id
       WHERE t.status <> 'cancelled' AND e.kind IN (?)
         AND (t.visibility = 'public' OR t.creator_employee_id = ? OR JSON_CONTAINS(COALESCE(t.assignee_employee_ids, '[]'), JSON_QUOTE(?)))
       ORDER BY e.created_at ASC, e.id ASC`,
      [TIMING_KINDS, req.actorId, req.actorId]
    );
    const people = (v: unknown) => {
      try {
        const d = typeof v === 'string' ? JSON.parse(v) : v;
        if (!d || typeof d !== 'object') return undefined;
        const { ids, prevIds } = d as { ids?: string[]; prevIds?: string[] };
        return ids || prevIds ? { ids, prevIds } : undefined;
      } catch { return undefined; }
    };
    res.json(rows.map((r) => ({ taskId: r.task_id, kind: r.kind, at: r.created_at, data: people(r.data) })));
  } catch (err) {
    console.error('GET /api/project-tasks/timing failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

// ── ส่งต่อแผนก helpers ──
// Who takes a ฝ่าย's leg: its head, else its deputy — active accounts only. null = nobody to send it to.
async function divisionReceiver(divisionId: string): Promise<{ id: string; name: string; receiver: string | null } | null> {
  const [[d]] = await pool.query<RowDataPacket[]>(
    `SELECT d.id, d.name,
       (SELECT e.id FROM employee e LEFT JOIN login l ON l.employee_id = e.id WHERE e.id = d.head_employee_id AND (l.is_active IS NULL OR l.is_active = 1)) AS head,
       (SELECT e.id FROM employee e LEFT JOIN login l ON l.employee_id = e.id WHERE e.id = d.deputy_employee_id AND (l.is_active IS NULL OR l.is_active = 1)) AS deputy
     FROM org_division d WHERE d.id = ?`, [divisionId]);
  return d ? { id: d.id, name: d.name, receiver: d.head ?? d.deputy ?? null } : null;
}

// หัวหน้ารับทราบ is gone for new tasks (ผู้ใช้ 16 ธ.ค. 2569) — this only serves rows still waiting from before.
/** Who to tell again on ขอใหม่: the head named on the task, else the executives. */
async function ackNotifyAgain(headId: string | null): Promise<string[]> {
  return headId ? [headId] : activeExecutiveIds();
}

// ตั้งค่าโครงการ (migration 067): with อนุมัติงานก่อนเริ่ม on, a new task in the project waits for an executive or
// the project's delegate — unless one of them made it. Returns who to notify, or null when no approval is needed.
async function execGateFor(projectId: string | null, creatorId: string): Promise<string[] | null> {
  if (!projectId) return null;
  const [[p]] = await pool.query<RowDataPacket[]>('SELECT task_approval, approval_delegate_id, delegate_perms FROM project WHERE id = ?', [projectId]);
  if (!p || !Number(p.task_approval)) return null;
  const delegate = p.approval_delegate_id && parseDelegatePerms(p.delegate_perms).includes('task_start') ? p.approval_delegate_id as string : null;
  if (delegate === creatorId || (await isExecutiveActor(creatorId))) return null;
  const [rows] = await pool.query<RowDataPacket[]>(`SELECT e.id FROM employee e LEFT JOIN login l ON l.employee_id = e.id WHERE e.account_type = 'executive' AND COALESCE(l.is_active, 1) = 1`);
  return [...rows.map((r) => r.id as string), ...(delegate ? [delegate] : [])];
}
async function canExecApprove(projectId: string | null, me: string, perm: DelegatePerm = 'task_start'): Promise<boolean> {
  if (await isExecutiveActor(me)) return true;
  return isProjectDelegate(projectId, me, perm);
}
const EXEC_WAIT_MESSAGE = 'งานนี้รอผู้บริหารอนุมัติก่อนเริ่ม';
const EXEC_NO_MESSAGE = 'ผู้บริหารไม่อนุมัติงานนี้ · เริ่มหรือส่งงานไม่ได้จนกว่าจะเปลี่ยนเป็นอนุมัติ';

// Turns ฝ่าย names (as the site knows them) into new legs to append after `lastDivisionId`. Error text on failure.
async function buildNextLegs(names: unknown, lastDivisionId: string | null): Promise<RelayLeg[] | string> {
  const list = Array.isArray(names) ? names.filter((x): x is string => typeof x === 'string' && !!x.trim()) : [];
  if (list.length === 0) return 'กรุณาเลือกแผนกถัดไป';
  if (list.length > 10) return 'ส่งต่อได้ไม่เกิน 10 แผนก';
  const legs: RelayLeg[] = [];
  let prev = lastDivisionId;
  for (const name of list) {
    const [[d]] = await pool.query<RowDataPacket[]>('SELECT id FROM org_division WHERE name = ?', [name.trim()]);
    if (!d) return `ไม่พบฝ่าย "${name}"`;
    const info = await divisionReceiver(d.id);
    if (!info?.receiver) return `ฝ่าย "${name}" ยังไม่ได้ตั้งหัวหน้าหรือผู้แทน`;
    if (d.id === prev) return `ส่งต่อให้ฝ่ายเดิมติดกันไม่ได้ ("${name}")`;
    legs.push({ divisionId: d.id, division: info.name });
    prev = d.id;
  }
  return legs;
}

// The first leg = the doer's own ฝ่าย, holding the task's current people.
async function firstLeg(assigneeIds: string[], reviewerIds: string[]): Promise<RelayLeg | string> {
  if (assigneeIds.length !== 1) return 'งานส่งต่อแผนกต้องมีผู้รับผิดชอบ 1 คน';
  const [[e]] = await pool.query<RowDataPacket[]>('SELECT division FROM employee WHERE id = ?', [assigneeIds[0]]);
  const [[d]] = e?.division ? await pool.query<RowDataPacket[]>('SELECT id, name FROM org_division WHERE name = ?', [e.division]) : [[undefined]];
  if (!d) return 'ผู้รับผิดชอบยังไม่ได้อยู่ในฝ่ายใด จึงส่งต่อแผนกไม่ได้';
  return { divisionId: d.id, division: d.name, assigneeIds, reviewerIds };
}

// The next ฝ่าย's people join the project team by themselves (ผู้ใช้เลือก 2569-12-01).
async function ensureProjectMember(projectId: string | null, employeeId: string): Promise<void> {
  if (!projectId) return;
  const [[p]] = await pool.query<RowDataPacket[]>('SELECT owner_employee_ids, member_employee_ids FROM project WHERE id = ?', [projectId]);
  if (!p) return;
  const owners: string[] = p.owner_employee_ids ? JSON.parse(p.owner_employee_ids) : [];
  const members: string[] = p.member_employee_ids ? JSON.parse(p.member_employee_ids) : [];
  if (owners.includes(employeeId) || members.includes(employeeId)) return;
  await pool.query('UPDATE project SET member_employee_ids = ?, updated_at = ? WHERE id = ?', [JSON.stringify([...members, employeeId]), nowBangkokDateTime(), projectId]);
}

projectTasksRouter.post('/', async (req, res) => {
  const t = req.body ?? {};
  if (!t.title || typeof t.title !== 'string' || !t.title.trim()) {
    return res.status(400).json({ message: 'กรุณาระบุชื่องาน' });
  }
  // งานเดี่ยว (2569-11-30): a task may live outside any project — no executive approval for it either.
  const projectId = typeof t.projectId === 'string' && t.projectId ? t.projectId : null;
  const visibility = !projectId && t.visibility === 'private' ? 'private' : 'public';
  // A new task is always ยังไม่เริ่ม (or ติดปัญหา) — กำลังทำ/รอตรวจ/เสร็จ only come from the actions (start/submit/…), so the
  // start is logged and ระยะเวลาการทำงาน is right. Older web builds sent 'in_progress' for any task with a doer.
  let status = t.status === 'blocked' ? 'blocked' : 'todo';
  const priority = PRIORITIES.includes(t.priority) ? t.priority : null;
  const checklist = sanitizeChecklist(t.checklist);
  const assigneeIds = sanitizeIds(t.assigneeEmployeeIds);
  const reviewerIds = sanitizeIds(t.reviewerEmployeeIds);
  const parentTaskId = typeof t.parentTaskId === 'string' && t.parentTaskId ? t.parentTaskId : null;
  let isImportant = t.isImportant === true;
  // รูปแบบการส่งงาน (sql/070): which one this task uses — its 🚩 rule is applied here, reviewers come filled in by the form.
  let templateId: string | null = null;
  if (typeof t.templateId === 'string' && t.templateId) {
    const [[tpl]] = await pool.query<RowDataPacket[]>('SELECT id, auto_flag FROM review_template WHERE id = ?', [t.templateId]);
    if (tpl) { templateId = tpl.id; if (Number(tpl.auto_flag)) isImportant = true; }
  }

  try {
    const fromExecutiveId = (await isExecutiveActor(req.actorId)) && !assigneeIds.includes(req.actorId as string) ? req.actorId : null;
    // A subtask always lives in the same project as the task it hangs under, and nests at most 1 level deep.
    let folderId: string | null = typeof t.folderId === 'string' && t.folderId ? t.folderId : null;
    if (parentTaskId) {
      if (await hiddenFrom(parentTaskId, req.actorId)) return res.status(404).json(NOT_FOUND);
      const [[parent]] = await pool.query<RowDataPacket[]>('SELECT project_id, parent_task_id, folder_id, status FROM project_task WHERE id = ?', [parentTaskId]);
      if (!parent || (parent.project_id ?? null) !== projectId) {
        return res.status(400).json({ message: 'งานหลักของงานย่อยต้องอยู่ในโครงการเดียวกัน' });
      }
      if (parent.status === 'cancelled') {
        return res.status(409).json({ message: 'งานหลักถูกลบแล้ว สร้างงานย่อยไม่ได้' });
      }
      if (parent.parent_task_id) {
        return res.status(400).json({ message: 'สร้างงานย่อยซ้อนในงานย่อยไม่ได้ (รองรับสูงสุด 1 ชั้น)' });
      }
      folderId = parent.folder_id ?? null;
    } else if (!projectId) {
      folderId = null;
    } else if (folderId) {
      if (!(await folderBelongsToProject(folderId, projectId))) {
        return res.status(400).json({ message: 'ไม่พบโฟลเดอร์นี้ในโครงการ' });
      }
    }

    // ส่งต่อแผนก: optional ฝ่าย names after the doer's own — project tasks only, not subtasks.
    let relayLegs: RelayLeg[] | null = null;
    if (Array.isArray(t.relayDivisions) && t.relayDivisions.length > 0) {
      if (!projectId || parentTaskId) return res.status(400).json({ message: 'ส่งต่อแผนกได้เฉพาะงานหลักในโครงการ' });
      const first = await firstLeg(assigneeIds, reviewerIds);
      if (typeof first === 'string') return res.status(400).json({ message: first });
      const next = await buildNextLegs(t.relayDivisions, first.divisionId);
      if (typeof next === 'string') return res.status(400).json({ message: next });
      relayLegs = [first, ...next];
    }

    // อนุมัติโครงการ: a task can be planned in an unapproved project but stays ยังไม่เริ่ม.
    if (projectId && isApprovalGated(await projectStatusOf(projectId))) status = 'todo';
    const id = newId('PTASK');
    const now = nowBangkokDateTime();
    // No หัวหน้ารับทราบ any more (ผู้ใช้ 16 ธ.ค. 2569): a project task tells the project's ผู้รับผิดชอบหลัก, a
    // standalone one tells its ผู้ตรวจ — a notification only, nothing to press.
    const execGate = await execGateFor(projectId, req.actorId as string);
    await pool.query(
      `INSERT INTO project_task
         (id, project_id, title, description, status, priority, assignee_employee_ids, reviewer_employee_ids,
          creator_employee_id, start_date, due_date, due_time, progress, checklist, parent_task_id, folder_id, is_important, from_executive_id, visibility, relay_legs, relay_leg, ack_status, ack_head_id, ack_at, exec_ok, exec_ok_at, template_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id, projectId, t.title.trim(), t.description?.trim() || null, status, priority,
        assigneeIds.length ? JSON.stringify(assigneeIds) : null, reviewerIds.length ? JSON.stringify(reviewerIds) : null,
        req.actorId, t.startDate || null, t.dueDate || null, t.dueTime || null, t.progress ?? 0,
        checklist.length ? JSON.stringify(checklist) : null, parentTaskId, folderId, isImportant && visibility === 'public' ? 1 : 0, fromExecutiveId, visibility,
        relayLegs ? JSON.stringify(relayLegs) : null, relayLegs ? 0 : null,
        null, null, null, execGate ? 'wait' : null, execGate ? now : null, templateId, now, now,
      ]
    );
    // ระยะเวลาการทำงาน: who the task went to, so the waiting clock knows whose it is.
    await logTaskEvent(id, req.actorId, 'created', null, { ids: assigneeIds });
    if (projectId) await notifyTask((await projectOwnerIds(projectId)).filter((o) => !assigneeIds.includes(o)), req.actorId as string, NEW_IN_PROJECT, `งาน "${t.title.trim()}"`, projectId);
    else if (visibility === 'public') await notifyTask(reviewerIds.filter((r) => !assigneeIds.includes(r)), req.actorId as string, NEW_TO_REVIEW, `งาน "${t.title.trim()}"`, null);
    if (execGate) await notifyTask(execGate, req.actorId as string, 'มีงานรออนุมัติก่อนเริ่ม', `งาน "${t.title.trim()}" ในโครงการรอคุณอนุมัติ`, projectId);

    // (The old "first task turns a ร่าง project into กำลังดำเนินการ" was removed 2569-12-01: a project only
    // starts once an executive approves it — server/routes/project-approvals.ts.)

    // A brand-new subtask makes its parent "have subtasks" for the first time (or just adds one
    // more) — recompute right away rather than waiting for some later edit to notice.
    if (parentTaskId) await recomputeAncestorStatuses(parentTaskId);

    const [[row]] = await pool.query<ProjectTaskRowDb[]>(`SELECT ${SELECT_FIELDS} FROM project_task WHERE id = ?`, [req.actorId, id]);
    res.status(201).json(toProjectTask(row));
  } catch (err) {
    console.error('POST /api/project-tasks failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

async function folderBelongsToProject(folderId: string, projectId: string): Promise<boolean> {
  const [[row]] = await pool.query<RowDataPacket[]>(
    'SELECT id FROM project_task_folder WHERE id = ? AND project_id = ? LIMIT 1',
    [folderId, projectId]
  );
  return Boolean(row);
}

// Shared by the public PUT route and change-requests.ts's approve-an-edit-request path — see the
// identical rationale on projects.ts's applyProjectFields. actorId is whoever is making this
// request (the editor, or the approver deciding someone else's change-request) — it's only used to
// pick whose unread-comment-count perspective the returned row reflects, since that's also whoever
// receives this response and updates their own local task list with it.
export async function applyTaskFields(id: string, t: any, actorId: string) {
  const fields: string[] = [];
  const values: unknown[] = [];

  // A task with 1+ subtasks has a fully derived status (see recomputeAncestorStatuses) — a manual
  // status field on it is silently ignored rather than rejected, same "just don't touch that
  // column" treatment every other absent/inapplicable field here already gets.
  const [[childCountRow]] = await pool.query<RowDataPacket[]>(
    'SELECT COUNT(*) AS cnt FROM project_task WHERE parent_task_id = ?', [id]
  );
  const hasSubtasks = Number(childCountRow?.cnt ?? 0) > 0;

  if (typeof t.title === 'string' && t.title.trim()) { fields.push('title = ?'); values.push(t.title.trim()); }
  if ('description' in t) { fields.push('description = ?'); values.push((t.description as string | undefined)?.trim() || null); }
  // Editing only switches ติดปัญหา on/off — every other move goes through the actions (start/submit/pass…), so the
  // history and ระยะเวลาการทำงาน stay right. Leaving ติดปัญหา goes back to กำลังทำ.
  const [[cur]] = await pool.query<RowDataPacket[]>('SELECT status, project_id, parent_task_id FROM project_task WHERE id = ?', [id]);
  if (typeof t.status === 'string' && t.status !== cur?.status) {
    if (t.status === 'blocked') { /* ok */ } else if (cur?.status === 'blocked') t.status = 'in_progress'; else delete t.status;
  }
  if (!hasSubtasks && typeof t.status === 'string' && STATUSES.includes(t.status)) {
    fields.push('status = ?');
    values.push(t.status);
    // A reason only makes sense while the task is actually blocked — clear any stale one the
    // moment the status moves anywhere else, so an old blocker never resurfaces on a later block.
    if (t.status !== 'blocked' && !('blockedReason' in t)) { fields.push('blocked_reason = ?'); values.push(null); }
  }
  if ('priority' in t) { fields.push('priority = ?'); values.push(PRIORITIES.includes(t.priority) ? t.priority : null); }
  let assigneeChange: { prevIds: string[]; ids: string[] } | null = null;
  if ('assigneeEmployeeIds' in t) {
    const assigneeIds = sanitizeIds(t.assigneeEmployeeIds);
    fields.push('assignee_employee_ids = ?');
    values.push(assigneeIds.length ? JSON.stringify(assigneeIds) : null);
    // ระยะเวลาการทำงาน: a new doer starts their own clock — log it when the set of people really changes.
    const [[before]] = await pool.query<RowDataPacket[]>('SELECT assignee_employee_ids FROM project_task WHERE id = ?', [id]);
    const prevIds: string[] = before?.assignee_employee_ids ? JSON.parse(before.assignee_employee_ids) : [];
    const same = prevIds.length === assigneeIds.length && prevIds.every((x) => assigneeIds.includes(x));
    if (!same) assigneeChange = { prevIds, ids: assigneeIds };
  }
  if ('reviewerEmployeeIds' in t) {
    const reviewerIds = sanitizeIds(t.reviewerEmployeeIds);
    fields.push('reviewer_employee_ids = ?');
    values.push(reviewerIds.length ? JSON.stringify(reviewerIds) : null);
  }
  if ('startDate' in t) { fields.push('start_date = ?'); values.push(t.startDate || null); }
  if ('dueDate' in t) { fields.push('due_date = ?'); values.push(t.dueDate || null); }
  // Only meaningful for a same-day task (see ProjectTaskItem.dueTime's own comment) — AddTaskModal
  // clears it back to null itself the moment the task stops being same-day, so a stale time can
  // never resurface if the dates are later changed apart.
  if ('dueTime' in t) { fields.push('due_time = ?'); values.push(t.dueTime || null); }
  if (typeof t.progress === 'number') { fields.push('progress = ?'); values.push(t.progress); }
  if ('checklist' in t) {
    const checklist = sanitizeChecklist(t.checklist);
    fields.push('checklist = ?');
    values.push(checklist.length ? JSON.stringify(checklist) : null);
  }
  // submissionNote/submissionFileIds are written together by the "ส่งงาน" flow; reviewNote by the
  // "ตรวจงาน" flow (pass clears it, reject sets it) — see MyWorkspace.tsx's two modals.
  if ('submissionNote' in t) { fields.push('submission_note = ?'); values.push((t.submissionNote as string | undefined)?.trim() || null); }
  if ('submissionFileIds' in t) {
    const fileIds = sanitizeIds(t.submissionFileIds);
    fields.push('submission_file_ids = ?');
    values.push(fileIds.length ? JSON.stringify(fileIds) : null);
  }
  if ('reviewNote' in t) { fields.push('review_note = ?'); values.push((t.reviewNote as string | undefined)?.trim() || null); }
  if ('blockedReason' in t) { fields.push('blocked_reason = ?'); values.push((t.blockedReason as string | undefined)?.trim() || null); }
  let folderChanged: string | null | undefined = undefined;
  if ('folderId' in t && cur && !cur.parent_task_id && cur.project_id) {
    const nextFolder = typeof t.folderId === 'string' && t.folderId ? t.folderId : null;
    if (!nextFolder || (await folderBelongsToProject(nextFolder, cur.project_id))) {
      folderChanged = nextFolder;
      fields.push('folder_id = ?');
      values.push(folderChanged);
    }
  }

  if (fields.length === 0) return null;

  fields.push('updated_at = ?');
  values.push(nowBangkokDateTime());
  await pool.query(`UPDATE project_task SET ${fields.join(', ')} WHERE id = ?`, [...values, id]);
  if (folderChanged !== undefined && hasSubtasks) {
    await pool.query('UPDATE project_task SET folder_id = ? WHERE parent_task_id = ?', [folderChanged, id]);
  }
  // Moved to another โฟลเดอร์งาน — its files follow it in Drive (ผู้ใช้ 2569-12-21).
  if (folderChanged !== undefined) await relocateTaskDocs(id).catch((e) => console.error('relocate task files failed:', e));
  if (assigneeChange) await logTaskEvent(id, actorId, 'assigned', null, assigneeChange);

  const [[row]] = await pool.query<ProjectTaskRowDb[]>(`SELECT ${SELECT_FIELDS} FROM project_task WHERE id = ?`, [actorId, id]);

  // This task's own status may have just changed — recompute every ancestor up the chain now
  // that one of a parent's children may look different. A no-op (single lookup) when this task
  // has no parent, or when hasSubtasks above already meant status couldn't have changed anyway.
  if (row?.parent_task_id) await recomputeAncestorStatuses(row.parent_task_id);

  return row ? toProjectTask(row) : null;
}

projectTasksRouter.put('/:id', async (req, res) => {
  const t = req.body ?? {};

  try {
    if (await hiddenFrom(req.params.id, req.actorId)) return res.status(404).json(NOT_FOUND);
    // Once a task has ≥1 assignee, only one of them (or one of its reviewers — ReviewTaskModal's
    // "ผ่าน"/"ตีกลับ" go through this same route) may edit it directly — anyone else must file a
    // change_request instead (see change-requests.ts). A task with no assignees yet stays open to
    // everyone. Reviewers are trusted with this same edit right, not just a narrower "decide"
    // action, since this app has no real per-field permission model to split the two.
    // งานย่อย (a row with parent_task_id set) is exempt from this gate entirely — per the product
    // decision, only the main task goes through approval, so anyone can edit a subtask directly.
    const [[existing]] = await pool.query<RowDataPacket[]>('SELECT assignee_employee_ids, reviewer_employee_ids, parent_task_id, project_id, folder_id, creator_employee_id, from_executive_id FROM project_task WHERE id = ?', [req.params.id]);
    if (!existing) return res.status(404).json({ message: 'ไม่พบงานนี้' });
    const currentAssigneeIds: string[] = existing.assignee_employee_ids ? JSON.parse(existing.assignee_employee_ids) : [];
    let ownerFolderMove = false;
    if (!(await isTaskDoer(existing, t.actorEmployeeId)) && !(await mayOverrideTask(existing, t.actorEmployeeId))) {
      // จัดโฟลเดอร์ (ผู้ใช้ 23 ธ.ค. 2569): the project's ผู้รับผิดชอบหลัก may move anyone's main task in / out of a folder —
      // only that, nothing else about the task. The doer gets a web notification (no LINE).
      const onlyFolder = 'folderId' in t && Object.keys(t).every((k) => k === 'folderId' || k === 'actorEmployeeId');
      if (onlyFolder && existing.project_id && !existing.parent_task_id && (await isProjectMainOwner(existing.project_id, req.actorId))) ownerFolderMove = true;
      else return res.status(403).json({ message: 'แก้ไขได้เฉพาะผู้รับผิดชอบงานนี้' });
    }

    if ('folderId' in t) {
      const wantFolder = typeof t.folderId === 'string' && t.folderId ? t.folderId : null;
      if (existing.parent_task_id) {
        if (wantFolder !== (existing.folder_id ?? null)) {
          return res.status(400).json({ message: 'ย้ายโฟลเดอร์ของงานย่อยแยกจากงานหลักไม่ได้' });
        }
      } else if (!existing.project_id) {
        if (wantFolder !== null) {
          return res.status(400).json({ message: 'งานเดี่ยวไม่สามารถใส่ในโฟลเดอร์โครงการได้' });
        }
      } else if (wantFolder && !(await folderBelongsToProject(wantFolder, existing.project_id))) {
        return res.status(400).json({ message: 'ไม่พบโฟลเดอร์นี้ในโครงการ' });
      }
    }

    const blocked = await taskStatusChangeError(req.params.id, t.status);
    if (blocked) return res.status(403).json({ message: blocked });
    const row = await applyTaskFields(req.params.id, ownerFolderMove ? { folderId: t.folderId } : t, req.actorId);
    if (!row) return res.status(400).json({ message: 'ไม่มีข้อมูลที่จะอัปเดต' });
    if (ownerFolderMove && (existing.folder_id ?? null) !== (row.folderId ?? null)) await notifyFolderMove(req.params.id, existing, row.folderId ?? null, req.actorId as string);
    res.json(row);
  } catch (err) {
    console.error('PUT /api/project-tasks/:id failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

// ─── วงจรงาน (docs/handoff/task-lifecycle-backend.md §3) ───────────────────────────────────────────────
// The step a task is on changes here, checked against who is asking — not through PUT (which still accepts
// status for the live site on `main` until it moves over). Every action is written to task_event.

export async function logTaskEvent(taskId: string, actorId: string | undefined | null, kind: string, note?: string | null, data?: unknown) {
  await pool.query('INSERT INTO task_event (id, task_id, actor_id, kind, note, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [newId('TEV'), taskId, actorId ?? null, kind, note?.trim() || null, data === undefined ? null : JSON.stringify(data), nowBangkokDateTime()]);
}

const ACTIONS = ['start', 'submit', 'withdraw', 'pass', 'approve', 'send_back', 'reopen', 'flag', 'unflag', 'close_self',
  'cancel', 'reassign', 'request_extension', 'decide_extension', 'request_give_back', 'decide_give_back', 'make_public', 'move_to_project', 'add_relay', 'relay_back', 'accept', 'split', 'ack', 'ack_reject', 'ack_rerequest', 'ack_undo', 'exec_ok', 'exec_reject', 'exec_rerequest', 'request_move', 'restore'] as const;
type TaskAction = (typeof ACTIONS)[number];
// Edit / delete a task without asking its doer: Super Admin, or an executive who made or handed down this task
// (ผู้ใช้ 9 ธ.ค. — executives no longer edit other people's tasks).
async function mayOverrideTask(t: RowDataPacket, actorId: string | undefined | null): Promise<boolean> {
  if (!actorId) return false;
  return isSuperadminActor(actorId);
}
// งานใครงานมัน (ผู้ใช้ 23 ธ.ค. 2569): edit / move / delete = the doer only (nobody assigned yet = whoever made it) ·
// Super Admin via mayOverrideTask. Project owners, the creator who handed it out, reviewers, executives: follow only.
async function isTaskDoer(t: RowDataPacket, actorId: string | undefined | null): Promise<boolean> {
  if (!actorId) return false;
  const assignees = await resolveValidOwnerIds(t.assignee_employee_ids ? JSON.parse(t.assignee_employee_ids) as string[] : []);
  return assignees.length > 0 ? assignees.includes(actorId) : t.creator_employee_id === actorId;
}

const ACK_BLOCKED_MESSAGE = 'หัวหน้าไม่อนุมัติงานนี้ · เริ่มหรือส่งงานไม่ได้จนกว่าหัวหน้าจะเปลี่ยนเป็นอนุมัติ';

// Who may cancel / reassign / answer a request on a task (task-lifecycle-backend.md §3): its creator, the executive
// who assigned it, a reviewer, or an owner of its project. `override` = Super Admin. Executives get no blanket right
// any more (ผู้บริหาร 9 ธ.ค.: ติดตามงาน ไม่แก้งานคนอื่น) · `noReviewer` = an executive reviewer can't delete/reassign.
async function managesTask(t: RowDataPacket, me: string, override: boolean, noReviewer = false): Promise<boolean> {
  if (override || t.creator_employee_id === me || t.from_executive_id === me) return true;
  if (!noReviewer && (t.reviewer_employee_ids ? JSON.parse(t.reviewer_employee_ids) as string[] : []).includes(me)) return true;
  if (!t.project_id) return false;
  const [[p]] = await pool.query<RowDataPacket[]>('SELECT owner_employee_ids FROM project WHERE id = ?', [t.project_id]);
  return (p?.owner_employee_ids ? JSON.parse(p.owner_employee_ids) as string[] : []).includes(me);
}
// Is this person one of the project's ผู้รับผิดชอบหลัก? (a project with none = nobody, unlike isOwner)
async function isProjectMainOwner(projectId: string, actorId: string | undefined | null): Promise<boolean> {
  if (!actorId) return false;
  const [[p]] = await pool.query<RowDataPacket[]>('SELECT owner_employee_ids FROM project WHERE id = ?', [projectId]);
  const owners = await resolveValidOwnerIds(p?.owner_employee_ids ? JSON.parse(p.owner_employee_ids) as string[] : []);
  return owners.includes(actorId);
}

// เจ้าของโครงการย้ายงานของคนอื่นเข้า/ออกโฟลเดอร์ → tell its doer (nobody assigned = its creator) · web only, no LINE.
async function notifyFolderMove(taskId: string, existing: RowDataPacket, folderId: string | null, me: string) {
  const [[task]] = await pool.query<RowDataPacket[]>('SELECT title FROM project_task WHERE id = ?', [taskId]);
  const assignees: string[] = existing.assignee_employee_ids ? JSON.parse(existing.assignee_employee_ids) : [];
  const targets = [...new Set((assignees.length ? assignees : [existing.creator_employee_id]).filter((x) => x && x !== me))];
  if (!task || !targets.length) return;
  const [[who]] = await pool.query<RowDataPacket[]>('SELECT name, nickname FROM employee WHERE id = ?', [me]);
  const name = who ? (who.nickname || who.name) : 'เจ้าของโครงการ';
  let where = 'ออกจากโฟลเดอร์';
  if (folderId) {
    const [[f]] = await pool.query<RowDataPacket[]>('SELECT name FROM project_task_folder WHERE id = ?', [folderId]);
    where = `ไปโฟลเดอร์ "${f?.name ?? ''}"`;
  }
  const now = nowBangkokDateTime();
  for (const target of targets) {
    await pool.query(
      `INSERT INTO notification (id, target_employee_id, title, message, type, category, link_type, link_id, task_id, is_read, created_at)
       VALUES (?, ?, 'งานถูกย้ายโฟลเดอร์', ?, 'info', 'assignment', 'project', ?, ?, FALSE, ?)`,
      [newId('notif'), target, `${name} ย้ายงาน "${task.title}" ${where}`, existing.project_id, taskId, now]);
  }
}

async function notifyTask(targets: string[], me: string, title: string, message: string, projectId: string | null, type: 'info' | 'success' | 'warning' = 'info') {
  const now = nowBangkokDateTime();
  for (const target of new Set(targets.filter((x) => x && x !== me))) {
    const nid = newId('notif');
    await pool.query(
      `INSERT INTO notification (id, target_employee_id, title, message, type, category, link_type, link_id, is_read, created_at)
       VALUES (?, ?, ?, ?, ?, 'assignment', ?, ?, FALSE, ?)`,
      [nid, target, title, message, type, projectId ? 'project' : null, projectId, now]);
    void sendLineForNotification({ id: nid, targetEmployeeId: target, title, message, category: 'assignment', actorId: me });
  }
}

// ─── ย้ายงานเดี่ยวเข้าโครงการ (move_to_project / request_move / move-requests) ───
type MoveProject = { id: string; title: string; status: string };
async function moveCheck(t: RowDataPacket, pid: string, me: string, isExec: boolean): Promise<{ p: MoveProject } | { error: string; status: number }> {
  if (t.creator_employee_id !== me) return { error: 'เฉพาะคนสร้างงาน', status: 403 };
  if (t.project_id) return { error: 'งานนี้อยู่ในโครงการแล้ว', status: 409 };
  if (t.parent_task_id) return { error: 'ย้ายงานย่อยไม่ได้ ย้ายงานหลักแทน', status: 409 };
  const [[p]] = await pool.query<RowDataPacket[]>('SELECT id, title, status, owner_employee_ids, member_employee_ids FROM project WHERE id = ?', [pid]);
  if (!p) return { error: 'ไม่พบโครงการนี้', status: 400 };
  const team = [...(p.owner_employee_ids ? JSON.parse(p.owner_employee_ids) : []), ...(p.member_employee_ids ? JSON.parse(p.member_employee_ids) : [])];
  if (!isExec && !team.includes(me)) return { error: 'คุณไม่ได้อยู่ในทีมโครงการนี้', status: 403 };
  if (['completed', 'cancelled'].includes(p.status)) return { error: 'โครงการนี้ปิดแล้ว', status: 409 };
  if (isApprovalGated(p.status) && t.status !== 'todo') return { error: TASK_BLOCKED_BY_APPROVAL_MESSAGE, status: 409 };
  return { p: { id: p.id, title: p.title, status: p.status } };
}
// A main task in the project with the same title (case / spaces ignored), not deleted.
async function findDuplicate(projectId: string, title: string, excludeId: string): Promise<RowDataPacket | null> {
  const [[d]] = await pool.query<RowDataPacket[]>(
    `SELECT id, title, creator_employee_id, assignee_employee_ids, parent_task_id FROM project_task
     WHERE project_id = ? AND parent_task_id IS NULL AND status <> 'cancelled' AND id <> ? AND LOWER(TRIM(title)) = LOWER(TRIM(?)) LIMIT 1`, [projectId, excludeId, title]);
  return d ?? null;
}
// เก็บทั้งคู่ → "ชื่อ (สำเนา 1)", then (สำเนา 2), … — never two tasks with the same copy name (ผู้ใช้ 2569-12-21).
async function copyTitle(projectId: string, title: string, excludeId: string): Promise<string> {
  const root = title.trim().replace(/\s\(สำเนา(?:\s\d+)?\)$/, '');
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT LOWER(TRIM(title)) t FROM project_task WHERE project_id = ? AND parent_task_id IS NULL AND status <> 'cancelled' AND id <> ?`, [projectId, excludeId]);
  const used = new Set(rows.map((r) => String(r.t)));
  for (let n = 1; n < 1000; n++) {
    const next = `${root} (สำเนา ${n})`;
    if (!used.has(next.toLowerCase())) return next;
  }
  return `${root} (สำเนา ${Date.now()})`;
}
// ย้ายทับ: the existing task goes to ลบแล้ว (restorable), its history kept.
async function replaceTask(dup: RowDataPacket, me: string, newTitle: string) {
  const why = `ถูกแทนที่ด้วยงานที่ย้ายเข้ามา "${newTitle}"`;
  await pool.query(`UPDATE project_task SET status = 'cancelled', review_stage = 0, cancelled_reason = ?, cancelled_by = ?, cancelled_at = ?, updated_at = ? WHERE id = ?`,
    [why, me, nowBangkokDateTime(), nowBangkokDateTime(), dup.id]);
  await pool.query(`UPDATE task_request SET status = 'withdrawn', decided_at = ? WHERE task_id = ? AND status = 'pending'`, [nowBangkokDateTime(), dup.id]);
  await logTaskEvent(dup.id, me, 'cancelled', why);
}
// The row changes of a move (subtasks follow · private → public waits for the head · the project's approval gate).
async function moveFields(t: RowDataPacket, p: MoveProject, me: string, folderId: string | null = null): Promise<Record<string, unknown>> {
  // The project's task folder (กลุ่มงาน) picked in the move dialog — only one that belongs to this project.
  let folder: string | null = null;
  if (folderId) {
    const [[f]] = await pool.query<RowDataPacket[]>('SELECT id FROM project_task_folder WHERE id = ? AND project_id = ?', [folderId, p.id]);
    folder = f ? String(f.id) : null;
  }
  const set: Record<string, unknown> = { project_id: p.id, visibility: 'public', folder_id: folder };
  await pool.query('UPDATE project_task SET project_id = ?, folder_id = ? WHERE parent_task_id = ?', [p.id, folder, t.id]);
  await moveTaskDocs(t.id, p.id, folder);
  // งานของฉัน (no reviewer) arriving in a project (ผู้ใช้ 2569-12-09): it's work I've been doing — it lands as
  // กำลังทำ with the project's reviewers (ตั้งค่าโครงการ → its ผู้แทน → the executives), ready to send.
  let reviewersNow: string[] = [];
  try { reviewersNow = t.reviewer_employee_ids ? JSON.parse(t.reviewer_employee_ids) : []; } catch { /* none */ }
  if (reviewersNow.length === 0) {
    let assignees: string[] = [];
    try { assignees = t.assignee_employee_ids ? JSON.parse(t.assignee_employee_ids) : []; } catch { /* none */ }
    const next = (await projectReviewerDefault(p.id)).filter((id) => !assignees.includes(id));
    if (next.length) set.reviewer_employee_ids = JSON.stringify(next);
    if (t.status === 'todo' || t.status === 'done') { set.status = 'in_progress'; set.review_stage = 0; }
  }
  // A project task needs no หัวหน้ารับทราบ (ผู้ใช้ 16 ธ.ค. 2569): a still-waiting one is dropped, and the
  // project's ผู้รับผิดชอบหลัก are told a task arrived instead.
  if (t.ack_status === 'wait') { set.ack_status = null; set.ack_head_id = null; set.ack_at = null; }
  let movedAssignees: string[] = [];
  try { movedAssignees = t.assignee_employee_ids ? JSON.parse(t.assignee_employee_ids) : []; } catch { /* none */ }
  await notifyTask((await projectOwnerIds(p.id)).filter((o) => !movedAssignees.includes(o)), me, NEW_IN_PROJECT, `งาน "${t.title}"`, p.id);
  if (!t.exec_ok) {
    const gate = await execGateFor(p.id, t.creator_employee_id);
    if (gate) { set.exec_ok = 'wait'; set.exec_ok_at = nowBangkokDateTime(); await notifyTask(gate, me, 'มีงานรออนุมัติก่อนเริ่ม', `งาน "${t.title}" ย้ายเข้าโครงการ รอคุณอนุมัติ`, p.id); }
  }
  return set;
}
// The งานเดี่ยว's files go with it (ผู้ใช้ 2569-12-21): everything tagged with the task or its subtasks that isn't in a
// project yet (plus what sits inside those folders) becomes the project's — the team can open it, the task still lists it.
// Top-level ones land in the project's Drive folder; a name already used there becomes "ชื่อ (1).ext".
async function moveTaskDocs(taskId: string, projectId: string, taskFolderId: string | null = null) {
  const [subs] = await pool.query<RowDataPacket[]>('SELECT id FROM project_task WHERE parent_task_id = ?', [taskId]);
  const taskIds = [taskId, ...subs.map((r) => String(r.id))];
  const [tagged] = await pool.query<RowDataPacket[]>(
    `SELECT id, kind, parent_id, name, task_id FROM document WHERE task_id IN (?) AND project_id IS NULL AND scope <> 'ส่วนตัว'`, [taskIds]);
  if (tagged.length === 0) return;
  const all = new Map<string, RowDataPacket>(tagged.map((r) => [String(r.id), r]));
  let frontier = tagged.filter((r) => r.kind === 'folder').map((r) => String(r.id));
  while (frontier.length) {
    const [kids] = await pool.query<RowDataPacket[]>('SELECT id, kind, parent_id, name, task_id FROM document WHERE parent_id IN (?)', [frontier]);
    frontier = [];
    for (const k of kids) if (!all.has(String(k.id))) { all.set(String(k.id), k); if (k.kind === 'folder') frontier.push(String(k.id)); }
  }
  // Into the picked โฟลเดอร์งาน's Drive folder, else the project's Drive folder (each made when missing).
  const root: string | null = (taskFolderId ? await ensureTaskFolderDoc(taskFolderId, null) : null) ?? await ensureProjectDocRoot(projectId, null);
  const now = nowBangkokDateTime();
  await pool.query(`UPDATE document SET project_id = ?, scope = 'โครงการ', updated_at = ? WHERE id IN (?)`, [projectId, now, [...all.keys()]]);
  for (const r of all.values()) {
    if (r.parent_id && all.has(String(r.parent_id))) continue; // inside a folder that moves along
    const name = r.kind === 'folder' ? String(r.name)
      : await freeDocName(String(r.name), { parentId: root, projectId, taskId: r.task_id ?? null, scope: 'โครงการ', creatorId: null }, [String(r.id)]);
    await pool.query('UPDATE document SET parent_id = ?, name = ? WHERE id = ?', [root, name, r.id]);
  }
}
const NEW_IN_PROJECT = 'มีงานใหม่ในโครงการ';
const NEW_TO_REVIEW = 'มีงานใหม่ที่คุณเป็นผู้ตรวจ';
async function projectOwnerIds(projectId: string): Promise<string[]> {
  const [[p]] = await pool.query<RowDataPacket[]>('SELECT owner_employee_ids FROM project WHERE id = ?', [projectId]);
  try { const v = p?.owner_employee_ids ? JSON.parse(String(p.owner_employee_ids)) : []; return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; } catch { return []; }
}
async function projectReviewerDefault(projectId: string): Promise<string[]> {
  const [[s]] = await pool.query<RowDataPacket[]>('SELECT v FROM app_setting WHERE k = ?', [`review.project.${projectId}`.slice(0, 64)]);
  try { const v = s?.v ? JSON.parse(String(s.v)) : []; if (Array.isArray(v) && v.length) return v.filter((x): x is string => typeof x === 'string'); } catch { /* fall through */ }
  // ผู้ใช้ 14 ธ.ค. 2569: then the project's ผู้รับผิดชอบหลัก — never the executives by default (they review 🚩 tasks).
  const [[p]] = await pool.query<RowDataPacket[]>('SELECT owner_employee_ids FROM project WHERE id = ?', [projectId]);
  try { const v = p?.owner_employee_ids ? JSON.parse(String(p.owner_employee_ids)) : []; return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; } catch { return []; }
}
async function activeExecutiveIds(): Promise<string[]> {
  const [rows] = await pool.query<RowDataPacket[]>(`SELECT e.id FROM employee e LEFT JOIN login l ON l.employee_id = e.id WHERE e.account_type = 'executive' AND COALESCE(l.is_active, 1) = 1`);
  return rows.map((r) => r.id as string);
}

// Also called by the LINE webhook (server/routes/lineWebhook.ts) with that person as req.actorId — one set of rules.
export async function taskActionHandler(req: Request, res: Response) {
  const body = req.body ?? {};
  const action = body.action as TaskAction;
  const note = typeof body.note === 'string' ? body.note.trim() : '';
  const me = req.actorId as string;
  if (!ACTIONS.includes(action)) return res.status(400).json({ message: 'ไม่รู้จักคำสั่งนี้' });
  try {
    const [[t]] = await pool.query<RowDataPacket[]>(
      'SELECT id, project_id, status, assignee_employee_ids, reviewer_employee_ids, creator_employee_id, visibility, is_important, review_stage, from_executive_id, parent_task_id, submission_file_ids, relay_legs, relay_leg, accepted_at, ack_status, ack_head_id, ack_by, exec_ok, title, cancelled_by, cancelled_at FROM project_task WHERE id = ?', [req.params.id]);
    if (!t) return res.status(404).json({ message: 'ไม่พบงานนี้' });
    const assigneesAll: string[] = t.assignee_employee_ids ? JSON.parse(t.assignee_employee_ids) : [];
    if (t.visibility === 'private' && t.creator_employee_id !== me && !assigneesAll.includes(me)) return res.status(404).json({ message: 'ไม่พบงานนี้' });
    const assignees: string[] = t.assignee_employee_ids ? JSON.parse(t.assignee_employee_ids) : [];
    let reviewers: string[] = t.reviewer_employee_ids ? JSON.parse(t.reviewer_employee_ids) : [];
    const isExec = await isExecutiveActor(me);
    const stage = t.status === 'review' ? (Number(t.review_stage) || 1) : 0;
    // ขั้นผู้บริหาร (แบบ ข): the assigning executive only; anyone executive when nobody assigned it.
    // ผู้แทนผู้บริหารของโครงการ (067) may also take the executive step — not on a task an executive handed down.
    const canApprove = isExec ? (!t.from_executive_id || t.from_executive_id === me) : (!t.from_executive_id && (await canExecApprove(t.project_id, me, 'flag')));
    const deny = (m: string) => res.status(403).json({ message: m });
    const conflict = (m: string) => res.status(409).json({ message: m });
    const set: Record<string, unknown> = {};
    let kind: string = action;
    let eventData: unknown;
    const legs = parseLegs(t.relay_legs);
    const legNo: number | null = t.relay_leg === null || t.relay_leg === undefined ? null : Number(t.relay_leg);

    // กู้คืนงานจากแท็บ ลบแล้ว (ผู้ใช้ 2569-12-08): owner of its project / an executive / superadmin · a standalone one: its creator too.
    // + whoever deleted it (ผู้ใช้ 2569-12-09: เหมือน Google Drive).
    if (action === 'restore') {
      if (t.status !== 'cancelled') return conflict('งานนี้ไม่ได้ถูกลบ');
      if (t.cancelled_at && String(t.cancelled_at) < trashCutoff()) return conflict(`งานนี้อยู่ในถังขยะเกิน ${TRASH_DAYS} วันแล้ว กู้คืนไม่ได้`);
      let may = isExec || t.cancelled_by === me || (await isSuperadminActor(me));
      if (!may && t.project_id) {
        const [[p]] = await pool.query<RowDataPacket[]>('SELECT owner_employee_ids, status FROM project WHERE id = ?', [t.project_id]);
        may = (p?.owner_employee_ids ? JSON.parse(p.owner_employee_ids) as string[] : []).includes(me);
      } else if (!may) may = t.creator_employee_id === me;
      if (!may) return deny('เฉพาะคนที่ลบ เจ้าของโครงการ หรือผู้บริหาร');
      if (t.project_id && ['completed', 'cancelled'].includes((await projectStatusOf(t.project_id)) ?? '')) return conflict('โครงการนี้ปิดแล้ว');
      const [[full]] = await pool.query<RowDataPacket[]>('SELECT progress FROM project_task WHERE id = ?', [t.id]);
      const [[started]] = await pool.query<RowDataPacket[]>(`SELECT id FROM task_event WHERE task_id = ? AND kind IN ('start', 'started') LIMIT 1`, [t.id]);
      const back = Number(full?.progress) >= 100 ? 'done' : started ? 'in_progress' : 'todo';
      await pool.query('UPDATE project_task SET status = ?, review_stage = 0, cancelled_reason = NULL, cancelled_by = NULL, cancelled_at = NULL, updated_at = ? WHERE id = ?', [back, nowBangkokDateTime(), t.id]);
      await logTaskEvent(t.id, me, 'restored', note || null);
      await notifyTask(assigneesAll, me, 'งานถูกกู้คืน', `งาน "${t.title}" ถูกกู้คืนจากรายการที่ลบแล้ว`, t.project_id, 'success');
      if (t.parent_task_id) await recomputeAncestorStatuses(t.parent_task_id);
      const [[row]] = await pool.query<ProjectTaskRowDb[]>(`SELECT ${SELECT_FIELDS} FROM project_task WHERE id = ?`, [me, t.id]);
      return res.json(toProjectTask(row));
    }
    if (t.status === 'cancelled') return conflict('งานนี้ถูกลบแล้ว');
    // อนุมัติโครงการ: nothing in an unapproved project starts, gets sent or closes (planning only).
    if (['start', 'submit', 'close_self', 'split'].includes(action) && t.project_id && isApprovalGated(await projectStatusOf(t.project_id))) return deny(TASK_BLOCKED_BY_APPROVAL_MESSAGE);
    // หัวหน้าไม่อนุมัติ (ข้อ 2): the task can't move on until the head changes their mind.
    if (t.ack_status === 'no' && ['start', 'submit', 'close_self', 'split', 'pass', 'approve'].includes(action)) return conflict(ACK_BLOCKED_MESSAGE);
    // อนุมัติงานก่อนเริ่ม (067): nothing starts or is sent until an executive / the project's delegate says yes.
    if ((t.exec_ok === 'wait' || t.exec_ok === 'no') && ['start', 'submit', 'close_self', 'split', 'pass', 'approve'].includes(action)) return conflict(t.exec_ok === 'no' ? EXEC_NO_MESSAGE : EXEC_WAIT_MESSAGE);
    switch (action) {
      // ── หัวหน้ารับทราบ (ข้อ 1–2) — the head asked (or any executive) answers; the creator/doer asks again ──
      case 'ack':
      case 'ack_reject': {
        if (!t.ack_status) return conflict('งานนี้ไม่ต้องให้หัวหน้ารับทราบ');
        if (t.ack_head_id !== me && !isExec) return deny('เฉพาะหัวหน้าฝ่ายที่รับทราบงานนี้');
        const quoted = `"${t.title}"`;
        const people = [t.creator_employee_id, ...assignees];
        const who = isExec ? 'ผู้บริหาร' : 'หัวหน้า';
        if (action === 'ack') {
          if (t.ack_status === 'ok') return conflict('รับทราบงานนี้แล้ว');
          set.ack_status = 'ok'; set.ack_reason = null; set.ack_at = nowBangkokDateTime(); set.ack_by = me;
          if (t.ack_status === 'no') {
            await notifyTask(people, me, `${who}เปลี่ยนเป็นอนุมัติแล้ว`, `อนุมัติงาน ${quoted} แล้ว ทำงานต่อได้`, t.project_id, 'success');
            kind = 'ack_changed';
          } else {
            await notifyTask([t.creator_employee_id], me, `${who}รับทราบงานแล้ว`, `รับทราบงาน ${quoted} แล้ว`, t.project_id, 'success');
            kind = 'ack_ok';
          }
        } else {
          if (!note) return res.status(400).json({ message: 'กรุณาระบุเหตุผล' });
          if (t.ack_status === 'no') return conflict('ไม่อนุมัติงานนี้ไปแล้ว');
          if (t.status === 'done') return conflict('งานนี้เสร็จแล้ว');
          set.ack_status = 'no'; set.ack_reason = note; set.ack_at = nowBangkokDateTime(); set.ack_by = me;
          await notifyTask(people, me, `${who}ไม่อนุมัติงาน`, `ไม่อนุมัติงาน ${quoted}: ${note}`, t.project_id, 'warning');
          kind = 'ack_rejected';
        }
        break;
      }
      case 'exec_ok':
      case 'exec_reject': {
        if (!t.exec_ok) return conflict('งานนี้ไม่ต้องให้ผู้บริหารอนุมัติ');
        if (!(await canExecApprove(t.project_id, me))) return deny('เฉพาะผู้บริหารหรือผู้แทนของโครงการนี้');
        const people = [t.creator_employee_id, ...assignees];
        if (action === 'exec_ok') {
          if (t.exec_ok === 'ok') return conflict('อนุมัติงานนี้แล้ว');
          set.exec_ok = 'ok'; set.exec_ok_reason = null; set.exec_ok_by = me; set.exec_ok_at = nowBangkokDateTime();
          await notifyTask(people, me, 'งานได้รับอนุมัติให้เริ่มแล้ว', `งาน "${t.title}" เริ่มทำได้แล้ว`, t.project_id, 'success');
          kind = 'exec_ok';
        } else {
          if (!note) return res.status(400).json({ message: 'กรุณาระบุเหตุผล' });
          if (t.exec_ok === 'no') return conflict('ไม่อนุมัติงานนี้ไปแล้ว');
          set.exec_ok = 'no'; set.exec_ok_reason = note; set.exec_ok_by = me; set.exec_ok_at = nowBangkokDateTime();
          await notifyTask(people, me, 'ผู้บริหารไม่อนุมัติงาน', `ไม่อนุมัติงาน "${t.title}": ${note}`, t.project_id, 'warning');
          kind = 'exec_rejected';
        }
        break;
      }
      case 'exec_rerequest': {
        if (t.exec_ok !== 'no') return conflict('งานนี้ไม่ได้ถูกไม่อนุมัติ');
        if (t.creator_employee_id !== me && !assignees.includes(me)) return deny('เฉพาะคนสร้างหรือผู้รับผิดชอบงานนี้');
        set.exec_ok = 'wait'; set.exec_ok_at = nowBangkokDateTime();
        const who = await execGateFor(t.project_id, '') ?? [];
        await notifyTask(who, me, 'มีงานรออนุมัติก่อนเริ่ม', `แก้งาน "${t.title}" แล้วขออนุมัติใหม่`, t.project_id);
        kind = 'exec_rerequested';
        break;
      }
      // ยกเลิกรับทราบ (ผู้ใช้ 14 ธ.ค. 2569: กดพลาด → ปุ่มเดิมกลับมา): only whoever acknowledged it, until the task is done.
      // Back to waiting, no new notification — the "รับทราบงานแล้ว" sent to the creator is taken back.
      case 'ack_undo': {
        if (t.ack_status !== 'ok') return conflict('งานนี้ยังไม่ได้รับทราบ');
        if (t.status === 'done') return conflict('งานนี้เสร็จแล้ว');
        if (t.ack_by ? t.ack_by !== me : (t.ack_head_id !== me && !isExec)) return deny('เฉพาะคนที่กดรับทราบงานนี้');
        set.ack_status = 'wait'; set.ack_at = nowBangkokDateTime(); set.ack_by = null;
        await pool.query(
          `DELETE FROM notification WHERE target_employee_id = ? AND title LIKE '%รับทราบงานแล้ว' AND message = ? ORDER BY created_at DESC LIMIT 1`,
          [t.creator_employee_id, `รับทราบงาน "${t.title}" แล้ว`]).catch(() => undefined);
        kind = 'ack_undone';
        break;
      }
      case 'ack_rerequest':
        if (t.ack_status !== 'no') return conflict('งานนี้ไม่ได้ถูกไม่อนุมัติ');
        if (t.creator_employee_id !== me && !assignees.includes(me)) return deny('เฉพาะคนสร้างหรือผู้รับผิดชอบงานนี้');
        set.ack_status = 'wait'; set.ack_at = nowBangkokDateTime();
        await notifyTask(await ackNotifyAgain(t.ack_head_id), me, 'มีงานขอรับทราบอีกครั้ง', `แก้งาน "${t.title}" แล้วขอใหม่`, t.project_id);
        kind = 'ack_rerequested';
        break;
      case 'start':
        if (!assignees.includes(me)) return deny('เฉพาะผู้รับผิดชอบงานนี้');
        if (t.status !== 'todo') return conflict('งานนี้เริ่มไปแล้ว');
        set.status = 'in_progress';
        // Starting an executive's topic straight away = accepting it too.
        if (t.from_executive_id && !t.parent_task_id && !t.accepted_at) set.accepted_at = nowBangkokDateTime();
        break;
      case 'submit': {
        {
          const [[open]] = await pool.query<RowDataPacket[]>(`SELECT COUNT(*) n FROM project_task WHERE parent_task_id = ? AND status NOT IN ('done', 'cancelled')`, [t.id]);
          if (Number(open.n) > 0) return conflict(`งานย่อยยังไม่เสร็จ ${open.n} งาน · ครบแล้วจึงส่งงานได้`);
        }
        if (!assignees.includes(me)) return deny('เฉพาะผู้รับผิดชอบงานนี้');
        if (!['todo', 'in_progress', 'blocked'].includes(t.status)) return conflict('งานนี้ส่งไปแล้ว');
        // An old task without a reviewer may name one while sending.
        if (reviewers.length === 0) {
          reviewers = Array.isArray(body.reviewerIds) ? body.reviewerIds.filter((x: unknown): x is string => typeof x === 'string' && !assignees.includes(x)) : [];
          if (reviewers.length === 0) return conflict('ต้องเลือกผู้ตรวจก่อนส่งงาน');
          set.reviewer_employee_ids = JSON.stringify(reviewers);
        }
        const fileIds: string[] = Array.isArray(body.fileIds) ? body.fileIds.filter((x: unknown): x is string => typeof x === 'string') : [];
        let before: string[] = t.submission_file_ids ? JSON.parse(t.submission_file_ids) : [];
        // The doer may drop files sent earlier (e.g. wrong file after ดึงงานคืน): keepFileIds = the earlier ones still wanted.
        if (Array.isArray(body.keepFileIds)) before = before.filter((x) => (body.keepFileIds as unknown[]).includes(x));
        set.status = 'review';
        set.review_stage = 1;
        set.submission_note = note || null;
        set.submission_file_ids = JSON.stringify([...before, ...fileIds.filter((x) => !before.includes(x))]);
        set.review_note = null;
        break;
      }
      case 'withdraw':
        // ดึงงานคืน (ผู้ใช้ 2569-12-08): the doer takes a sent task back while the reviewer hasn't checked it yet.
        if (!assignees.includes(me)) return deny('เฉพาะผู้รับผิดชอบงานนี้');
        if (stage !== 1) return conflict(stage === 2 ? 'ผู้ตรวจตรวจผ่านแล้ว ดึงงานคืนไม่ได้' : 'งานนี้ไม่ได้รอตรวจ');
        set.status = 'in_progress'; set.review_stage = 0;
        await notifyTask(reviewers, me, 'ผู้ส่งดึงงานคืน', `ดึงงาน "${t.title}" คืนไปแก้ไข จะส่งมาให้ตรวจใหม่`, t.project_id);
        kind = 'withdrawn';
        break;
      case 'pass':
        if (stage !== 1) return conflict('งานนี้ไม่ได้รอตรวจ');
        if (!reviewers.includes(me)) return deny('เฉพาะผู้ตรวจของงานนี้');
        // ส่งต่อแผนก: not the last leg yet → the next ฝ่าย's head (or deputy) takes it as doer + reviewer.
        if (legNo !== null && legNo + 1 < legs.length) {
          const next = legs[legNo + 1];
          const info = await divisionReceiver(next.divisionId);
          if (!info?.receiver) return conflict(`ฝ่าย "${next.division}" ยังไม่มีหัวหน้าหรือผู้แทน ส่งต่อไม่ได้`);
          const now = nowBangkokDateTime();
          legs[legNo] = { ...legs[legNo], assigneeIds: assignees, reviewerIds: reviewers, passedAt: now };
          legs[legNo + 1] = { ...next, division: info.name, assigneeIds: [info.receiver], reviewerIds: [info.receiver], passedAt: null };
          set.relay_legs = JSON.stringify(legs); set.relay_leg = legNo + 1;
          set.assignee_employee_ids = JSON.stringify([info.receiver]); set.reviewer_employee_ids = JSON.stringify([info.receiver]);
          set.status = 'todo'; set.review_stage = 0; set.progress = 0; set.review_note = null;
          await ensureProjectMember(t.project_id, info.receiver);
          await notifyTask([info.receiver], me, 'มีงานส่งต่อมาที่ฝ่ายของคุณ', `จากฝ่าย ${legs[legNo].division} → ${info.name}`, t.project_id);
          await notifyTask(assignees, me, 'งานของคุณผ่านแล้ว', `ส่งต่อไปฝ่าย ${info.name}`, t.project_id, 'success');
          kind = 'relayed'; eventData = { from: legs[legNo].division, to: info.name, prevIds: assignees, ids: [info.receiver] };
          break;
        }
        // 🚩 goes on to the executive — unless the reviewer already is one (no second executive step).
        if (Number(t.is_important) && !isExec) { set.review_stage = 2; kind = 'passed_to_exec'; }
        else { set.status = 'done'; set.review_stage = 0; set.progress = 100; set.review_note = null; kind = 'passed'; }
        break;
      case 'approve':
        if (stage !== 2) return conflict('งานนี้ไม่ได้รอผู้บริหารอนุมัติ');
        if (!canApprove) return deny('เฉพาะผู้บริหารที่มอบงานนี้');
        set.status = 'done'; set.review_stage = 0; set.progress = 100; set.review_note = null;
        break;
      case 'send_back':
        if (!note) return res.status(400).json({ message: 'กรุณาระบุสิ่งที่ต้องแก้ไข' });
        if (stage === 1 && !reviewers.includes(me)) return deny('เฉพาะผู้ตรวจของงานนี้');
        if (stage === 2 && !canApprove) return deny('เฉพาะผู้บริหารที่มอบงานนี้');
        if (stage === 0) return conflict('งานนี้ไม่ได้รอตรวจ');
        set.status = 'in_progress'; set.review_stage = 0; set.review_note = note;
        break;
      case 'reopen': {
        if (t.status !== 'done') return conflict('งานนี้ยังไม่เสร็จ');
        // งานของฉัน (no reviewer, 2569-12-09): its doer picks it up again — ทำต่อ, no reason needed.
        const ownWork = reviewers.length === 0 && assignees.includes(me);
        // งานใครงานมัน (ผู้ใช้ 23 ธ.ค. 2569): whoever checked it, the executive who handed it down, or its own doer — not every executive.
        if (!reviewers.includes(me) && t.from_executive_id !== me && !ownWork) return deny('เฉพาะผู้ตรวจหรือผู้บริหารที่มอบงานนี้');
        if (!note && !ownWork) return res.status(400).json({ message: 'กรุณาระบุเหตุผล' });
        set.status = 'in_progress'; set.review_stage = 0; set.review_note = note || null;
        break;
      }
      case 'close_self': {
        // No reviewer (a งานเดี่ยว or subtask with no reviewer): the doer marks it done, optionally attaching files/note.
        {
          const [[open]] = await pool.query<RowDataPacket[]>(`SELECT COUNT(*) n FROM project_task WHERE parent_task_id = ? AND status NOT IN ('done', 'cancelled')`, [t.id]);
          if (Number(open.n) > 0) return conflict(`งานย่อยยังไม่เสร็จ ${open.n} งาน · ครบแล้วจึงปิดงานได้`);
        }
        if (!assignees.includes(me)) return deny('เฉพาะผู้รับผิดชอบงานนี้');
        if (reviewers.length > 0) return conflict('งานนี้มีผู้ตรวจ ต้องส่งงาน');
        if (t.status === 'done') return conflict('งานนี้เสร็จแล้ว');
        if (t.status === 'review') return conflict('งานนี้ส่งรอผู้บริหารอนุมัติแล้ว');
        const closeFileIds = sanitizeIds(body.fileIds);
        if (note) set.submission_note = note;
        if (closeFileIds.length > 0 || Array.isArray(body.keepFileIds)) {
          let before: string[] = t.submission_file_ids ? JSON.parse(t.submission_file_ids) : [];
          if (Array.isArray(body.keepFileIds)) before = before.filter((x) => (body.keepFileIds as unknown[]).includes(x));
          const merged = [...before, ...closeFileIds.filter((x) => !before.includes(x))];
          set.submission_file_ids = merged.length ? JSON.stringify(merged) : null;
        }
        // 🚩 on a task with no reviewer: closing it hands it to the executive step instead.
        if (Number(t.is_important) && !isExec) { set.status = 'review'; set.review_stage = 2; kind = 'passed_to_exec'; break; }
        set.status = 'done'; set.review_stage = 0; set.progress = 100;
        kind = 'closed_self';
        break;
      }
      // ── ลบงานแบบเก็บประวัติ (H2) ──
      case 'cancel': {
        // Deleting your own work (only you do it, nobody reviews) needs no reason — nobody else would read it (ผู้ใช้ 2569-12-21).
        const soleMine = reviewers.length === 0 && assignees.every((a) => a === me) && (assignees.length > 0 || t.creator_employee_id === me);
        if (!note && !soleMine) return res.status(400).json({ message: 'กรุณาระบุเหตุผล' });
        if (!(await isTaskDoer(t, me)) && !(await isSuperadminActor(me))) return deny('ลบได้เฉพาะผู้รับผิดชอบงานนี้');
        set.status = 'cancelled'; set.cancelled_reason = note || 'ลบงานของตัวเอง'; set.cancelled_by = me; set.cancelled_at = nowBangkokDateTime(); set.review_stage = 0;
        await pool.query(`UPDATE task_request SET status = 'withdrawn', decided_at = ? WHERE task_id = ? AND status = 'pending'`, [nowBangkokDateTime(), t.id]);
        await notifyTask(assignees, me, 'งานถูกลบ', `งานที่คุณรับผิดชอบถูกลบ: ${note}`, t.project_id, 'warning');
        kind = 'cancelled';
        break;
      }
      // ── เปลี่ยนคนทำ (H5) — also how a give-back request gets approved ──
      case 'reassign': {
        const to = typeof body.to === 'string' ? body.to : '';
        if (!to) return res.status(400).json({ message: 'กรุณาเลือกคนทำคนใหม่' });
        if (!(await managesTask(t, me, await isSuperadminActor(me), isExec))) return deny('ไม่มีสิทธิ์เปลี่ยนคนทำ');
        if (t.status === 'done') return conflict('งานนี้เสร็จแล้ว');
        const [[who]] = await pool.query<RowDataPacket[]>('SELECT e.id, l.is_active FROM employee e LEFT JOIN login l ON l.employee_id = e.id WHERE e.id = ?', [to]);
        if (!who || who.is_active === 0) return res.status(400).json({ message: 'ไม่พบคนทำคนใหม่ หรือบัญชีถูกปิดใช้งาน' });
        // A ฝ่าย head handing a relay leg to someone in their team: they join the project by themselves.
        if (t.project_id && legNo !== null) await ensureProjectMember(t.project_id, to);
        else if (t.project_id) {
          const [[p]] = await pool.query<RowDataPacket[]>('SELECT owner_employee_ids, member_employee_ids FROM project WHERE id = ?', [t.project_id]);
          const team = [...(p?.owner_employee_ids ? JSON.parse(p.owner_employee_ids) : []), ...(p?.member_employee_ids ? JSON.parse(p.member_employee_ids) : [])];
          if (!team.includes(to)) return res.status(400).json({ message: 'คนทำต้องอยู่ในทีมโครงการ' });
        }
        if (reviewers.includes(to) && reviewers.length === 1) return res.status(400).json({ message: 'คนทำกับผู้ตรวจเป็นคนเดียวกันไม่ได้' });
        set.assignee_employee_ids = JSON.stringify([to]);
        await pool.query(`UPDATE task_request SET status = 'approved', decided_by = ?, decided_at = ? WHERE task_id = ? AND kind = 'give_back' AND status = 'pending'`, [me, nowBangkokDateTime(), t.id]);
        await notifyTask([to], me, 'คุณได้รับงาน', 'มีงานถูกโอนมาให้คุณ', t.project_id);
        await notifyTask(assignees, me, 'งานถูกโอนให้คนอื่น', 'งานที่คุณรับผิดชอบถูกโอนให้คนอื่นแล้ว', t.project_id);
        kind = 'reassigned'; eventData = { prevIds: assignees, ids: [to] };
        break;
      }
      // ── ขอเลื่อนกำหนดส่ง (H4) ──
      case 'request_extension': {
        const date = typeof body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : '';
        if (!assignees.includes(me)) return deny('เฉพาะผู้รับผิดชอบงานนี้');
        if (!date) return res.status(400).json({ message: 'กรุณาเลือกวันใหม่' });
        if (!note) return res.status(400).json({ message: 'กรุณาระบุเหตุผล' });
        if (t.status === 'done') return conflict('งานนี้เสร็จแล้ว');
        const [[dup]] = await pool.query<RowDataPacket[]>(`SELECT id FROM task_request WHERE task_id = ? AND kind = 'extension' AND status = 'pending'`, [t.id]);
        if (dup) return conflict('มีคำขอเลื่อนรออยู่แล้ว');
        await pool.query('INSERT INTO task_request (id, task_id, kind, requester_id, new_due_date, reason, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [newId('TREQ'), t.id, 'extension', me, date, note, 'pending', nowBangkokDateTime()]);
        await notifyTask([...reviewers, t.creator_employee_id, t.from_executive_id], me, 'มีคำขอเลื่อนกำหนดส่ง', `ขอเลื่อนเป็น ${date}: ${note}`, t.project_id);
        kind = 'extension_requested';
        break;
      }
      case 'decide_extension':
      case 'decide_give_back': {
        const want = action === 'decide_extension' ? 'extension' : 'give_back';
        const [[r]] = await pool.query<RowDataPacket[]>(`SELECT * FROM task_request WHERE task_id = ? AND kind = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1`, [t.id, want]);
        if (!r) return conflict('ไม่มีคำขอที่รออยู่');
        if (!(await managesTask(t, me, false))) return deny('ไม่มีสิทธิ์ตอบคำขอนี้');
        const ok = body.approve === true;
        if (want === 'give_back' && ok) return res.status(400).json({ message: 'อนุมัติคืนงาน = เลือกคนทำคนใหม่ (เปลี่ยนคนทำ)' });
        if (!ok && !note) return res.status(400).json({ message: 'กรุณาระบุเหตุผล' });
        await pool.query('UPDATE task_request SET status = ?, decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?', [ok ? 'approved' : 'rejected', me, nowBangkokDateTime(), note || null, r.id]);
        if (ok) set.due_date = r.new_due_date;
        await notifyTask([r.requester_id], me, ok ? 'อนุมัติเลื่อนกำหนดส่งแล้ว' : want === 'extension' ? 'ไม่อนุมัติเลื่อนกำหนดส่ง' : 'ไม่อนุมัติคืนงาน', ok ? `กำหนดส่งใหม่ ${r.new_due_date}` : note, t.project_id, ok ? 'success' : 'warning');
        kind = ok ? 'extension_approved' : want === 'extension' ? 'extension_rejected' : 'give_back_rejected';
        break;
      }
      // ── ขอคืนงาน (H5) ──
      case 'request_give_back': {
        if (!assignees.includes(me)) return deny('เฉพาะผู้รับผิดชอบงานนี้');
        if (!note) return res.status(400).json({ message: 'กรุณาระบุเหตุผล' });
        if (t.status === 'done') return conflict('งานนี้เสร็จแล้ว');
        const [[dup]] = await pool.query<RowDataPacket[]>(`SELECT id FROM task_request WHERE task_id = ? AND kind = 'give_back' AND status = 'pending'`, [t.id]);
        if (dup) return conflict('มีคำขอคืนงานรออยู่แล้ว');
        await pool.query('INSERT INTO task_request (id, task_id, kind, requester_id, reason, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [newId('TREQ'), t.id, 'give_back', me, note, 'pending', nowBangkokDateTime()]);
        await notifyTask([...reviewers, t.creator_employee_id, t.from_executive_id], me, 'มีคำขอคืนงาน', note, t.project_id);
        kind = 'give_back_requested';
        break;
      }
      // ── งานเดี่ยว (H8) ──
      case 'make_public': {
        if (t.creator_employee_id !== me) return deny('เฉพาะคนสร้างงาน');
        if (t.visibility !== 'private') return conflict('งานนี้เป็นสาธารณะอยู่แล้ว');
        set.visibility = 'public';
        // Now its ผู้ตรวจ can see it → they're told, like any new standalone task (ผู้ใช้ 16 ธ.ค. 2569).
        await notifyTask(reviewers.filter((r) => !assignees.includes(r)), me, NEW_TO_REVIEW, `งาน "${t.title}"`, t.project_id);
        kind = 'made_public';
        break;
      }
      case 'move_to_project': {
        const chk = await moveCheck(t, typeof body.projectId === 'string' ? body.projectId : '', me, isExec);
        if ('error' in chk) return res.status(chk.status).json({ message: chk.error });
        // ชื่อซ้ำกับงานในโครงการ (ผู้ใช้ 2569-12-08): the creator of the existing task or an executive decides —
        // ย้ายทับ (old one → ลบแล้ว) · เก็บทั้งคู่ (+ " (สำเนา)") · ไม่ย้าย. Anyone else files a request (request_move).
        const dup = await findDuplicate(chk.p.id, t.title, t.id);
        const choice = body.onDuplicate === 'replace' || body.onDuplicate === 'copy' ? body.onDuplicate : null;
        if (dup && !choice) {
          return res.status(409).json({ message: `โครงการนี้มีงานชื่อ "${dup.title}" อยู่แล้ว`, duplicate: { taskId: dup.id, title: dup.title, creatorId: dup.creator_employee_id, canDecide: isExec || dup.creator_employee_id === me } });
        }
        if (dup && !(isExec || dup.creator_employee_id === me)) return deny('เฉพาะคนสร้างงานเดิมหรือผู้บริหาร · ส่งคำขอแทน');
        if (dup && choice === 'replace') await replaceTask(dup, me, t.title);
        Object.assign(set, await moveFields(t, chk.p, me, typeof body.folderId === 'string' ? body.folderId : null));
        if (dup && choice === 'copy') set.title = await copyTitle(chk.p.id, t.title, t.id);
        kind = 'moved_to_project';
        break;
      }
      case 'request_move': {
        const chk = await moveCheck(t, typeof body.projectId === 'string' ? body.projectId : '', me, isExec);
        if ('error' in chk) return res.status(chk.status).json({ message: chk.error });
        const dup = await findDuplicate(chk.p.id, t.title, t.id);
        if (!dup) return conflict('ไม่มีงานชื่อซ้ำแล้ว ย้ายได้เลย');
        const [[pending]] = await pool.query<RowDataPacket[]>(`SELECT id FROM task_request WHERE task_id = ? AND kind = 'move' AND status = 'pending'`, [t.id]);
        if (pending) return conflict('ส่งคำขอย้ายงานนี้ไปแล้ว รอการตัดสิน');
        await pool.query('INSERT INTO task_request (id, task_id, kind, requester_id, reason, status, created_at, target_project_id, target_task_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [newId('TREQ'), t.id, 'move', me, note || 'ขอย้ายงานเข้าโครงการ', 'pending', nowBangkokDateTime(), chk.p.id, dup.id]);
        await notifyTask([dup.creator_employee_id, ...(await activeExecutiveIds())], me, 'มีคำขอย้ายงานเข้าโครงการ',
          `งาน "${t.title}" ขอย้ายเข้าโครงการ "${chk.p.title}" แต่ชื่อซ้ำกับงานเดิม · เลือก ย้ายทับ / เก็บทั้งคู่ / ไม่ย้าย`, chk.p.id);
        kind = 'move_requested';
        break;
      }
      // ── หัวหน้ารับหัวข้อจากผู้บริหาร: รับงาน → ทำเอง (start) หรือ แตกงาน (split) ──
      case 'accept':
        if (!assignees.includes(me)) return deny('เฉพาะผู้รับผิดชอบงานนี้');
        if (!t.from_executive_id || t.parent_task_id) return conflict('รับงานได้เฉพาะหัวข้อที่ผู้บริหารมอบ');
        if (t.status !== 'todo') return conflict('งานนี้เริ่มไปแล้ว');
        if (t.accepted_at) return conflict('รับงานนี้ไปแล้ว');
        set.accepted_at = nowBangkokDateTime();
        await notifyTask([t.from_executive_id], me, 'หัวหน้ารับงานแล้ว', `รับหัวข้อ "${t.title}" แล้ว`, t.project_id, 'success');
        kind = 'accepted';
        break;
      case 'split': {
        // Subtasks for anyone in the company (they join the project team by themselves). The topic's doer reviews
        // each one · 🚩 ones go on to the executive who handed down the topic (แบบ ข) after that.
        if (!assignees.includes(me)) return deny('เฉพาะผู้รับผิดชอบงานนี้');
        if (!t.from_executive_id || t.parent_task_id) return conflict('แตกงานได้เฉพาะหัวข้อที่ผู้บริหารมอบ');
        if (!['todo', 'in_progress', 'blocked'].includes(t.status)) return conflict('งานนี้ส่งไปแล้ว');
        const raw: unknown[] = Array.isArray(body.items) ? body.items : [];
        const items = raw
          .map((x) => (typeof x === 'object' && x ? x as Record<string, unknown> : {}))
          .map((x) => ({ title: typeof x.title === 'string' ? x.title.trim() : '', to: typeof x.assigneeId === 'string' ? x.assigneeId : '', important: x.important === true }));
        if (items.length === 0) return res.status(400).json({ message: 'กรุณาเพิ่มงานย่อยอย่างน้อย 1 งาน' });
        if (items.length > 30) return res.status(400).json({ message: 'แตกงานได้ไม่เกิน 30 งานต่อครั้ง' });
        if (items.some((i) => !i.title || !i.to)) return res.status(400).json({ message: 'ทุกงานย่อยต้องมีชื่องานและคนทำ' });
        for (const to of new Set(items.map((i) => i.to))) {
          const [[who]] = await pool.query<RowDataPacket[]>('SELECT e.id, e.account_type, l.is_active FROM employee e LEFT JOIN login l ON l.employee_id = e.id WHERE e.id = ?', [to]);
          if (!who || who.is_active === 0) return res.status(400).json({ message: 'ไม่พบคนทำบางคน หรือบัญชีถูกปิดใช้งาน' });
          if (who.account_type === 'executive') return res.status(400).json({ message: 'มอบงานย่อยให้ผู้บริหารไม่ได้' });
        }
        const now = nowBangkokDateTime();
        const [[topic]] = await pool.query<RowDataPacket[]>('SELECT due_date, priority, folder_id FROM project_task WHERE id = ?', [t.id]);
        for (const i of items) {
          // My own piece: nobody else to check it — I close it myself, unless 🚩 (then I pass it on to the executive).
          const self = i.to === me;
          const reviewersOf = self && !i.important ? [] : [me];
          const sid = newId('PTASK');
          await pool.query(
            `INSERT INTO project_task (id, project_id, title, status, priority, assignee_employee_ids, reviewer_employee_ids, creator_employee_id,
               due_date, progress, parent_task_id, folder_id, is_important, from_executive_id, visibility, created_at, updated_at)
             VALUES (?, ?, ?, 'todo', ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 'public', ?, ?)`,
            [sid, t.project_id, i.title, topic?.priority ?? null, JSON.stringify([i.to]), reviewersOf.length ? JSON.stringify(reviewersOf) : null, me,
              topic?.due_date ?? null, t.id, topic?.folder_id ?? null, i.important ? 1 : 0, t.from_executive_id, now, now]);
          await logTaskEvent(sid, me, 'created', null, { ids: [i.to] });
          await ensureProjectMember(t.project_id, i.to);
        }
        await notifyTask(items.map((i) => i.to), me, 'คุณได้รับงานย่อย', `จากหัวข้อ "${t.title}"`, t.project_id);
        if (!t.accepted_at) set.accepted_at = now;
        if (t.status === 'todo') set.status = 'in_progress';
        kind = 'split'; eventData = { count: items.length };
        break;
      }
      // ── ส่งต่อแผนก (F) ──
      case 'add_relay': {
        // Adds ฝ่าย after the last one — the task goes there once the current leg (and any before them) passes.
        if (!assignees.includes(me) && !reviewers.includes(me) && !(await managesTask(t, me, false))) return deny('เฉพาะผู้รับผิดชอบหรือผู้ตรวจของงานนี้');
        if (!t.project_id || t.parent_task_id) return conflict('ส่งต่อแผนกได้เฉพาะงานหลักในโครงการ');
        if (t.status === 'done') return conflict('งานนี้เสร็จแล้ว');
        let current = legs;
        if (legNo === null) {
          const first = await firstLeg(assignees, reviewers);
          if (typeof first === 'string') return conflict(first);
          current = [first];
          set.relay_leg = 0;
        }
        const added = await buildNextLegs(body.divisions, current[current.length - 1].divisionId);
        if (typeof added === 'string') return res.status(400).json({ message: added });
        set.relay_legs = JSON.stringify([...current, ...added]);
        kind = 'relay_added'; eventData = { divisions: added.map((l) => l.division) };
        break;
      }
      case 'relay_back': {
        // The current ฝ่าย hands it back to the one before (something there needs fixing) — note required.
        if (legNo === null || legNo === 0) return conflict('งานนี้ไม่มีแผนกก่อนหน้า');
        if (!assignees.includes(me) && !reviewers.includes(me) && !isExec) return deny('เฉพาะผู้รับผิดชอบหรือผู้ตรวจของแผนกนี้');
        if (t.status === 'done') return conflict('งานนี้เสร็จแล้ว');
        if (!note) return res.status(400).json({ message: 'กรุณาระบุสิ่งที่ต้องแก้ไข' });
        const prev = legs[legNo - 1];
        const prevAssignees = prev.assigneeIds ?? [];
        if (prevAssignees.length === 0) return conflict('ไม่พบผู้รับผิดชอบของแผนกก่อนหน้า');
        legs[legNo] = { ...legs[legNo], assigneeIds: assignees, reviewerIds: reviewers, passedAt: null };
        legs[legNo - 1] = { ...prev, passedAt: null };
        set.relay_legs = JSON.stringify(legs); set.relay_leg = legNo - 1;
        set.assignee_employee_ids = JSON.stringify(prevAssignees);
        set.reviewer_employee_ids = (prev.reviewerIds ?? []).length ? JSON.stringify(prev.reviewerIds) : null;
        set.status = 'in_progress'; set.review_stage = 0; set.review_note = note;
        await notifyTask(prevAssignees, me, 'งานถูกส่งกลับจากฝ่ายถัดไป', note, t.project_id, 'warning');
        kind = 'relayed_back'; eventData = { from: legs[legNo].division, to: prev.division, prevIds: assignees, ids: prevAssignees };
        break;
      }
      case 'flag':
      case 'unflag': {
        if (t.visibility === 'private') return conflict('งานส่วนตัวตั้งเป็นงานสำคัญไม่ได้');
        if (assignees.includes(me)) return deny('ตั้งงานของตัวเองเป็นงานสำคัญไม่ได้');
        let owner = false;
        if (!isExec) {
          const [[p]] = await pool.query<RowDataPacket[]>('SELECT owner_employee_ids FROM project WHERE id = ?', [t.project_id]);
          owner = (p?.owner_employee_ids ? JSON.parse(p.owner_employee_ids) as string[] : []).includes(me);
        }
        // The head who took an executive's topic may flag its subtasks too.
        if (!isExec && !owner && t.parent_task_id && t.from_executive_id) {
          const [[parent]] = await pool.query<RowDataPacket[]>('SELECT assignee_employee_ids, from_executive_id FROM project_task WHERE id = ?', [t.parent_task_id]);
          owner = !!parent?.from_executive_id && (parent.assignee_employee_ids ? JSON.parse(parent.assignee_employee_ids) as string[] : []).includes(me);
        }
        if (!isExec && !owner) return deny('เฉพาะผู้บริหาร เจ้าของโครงการ หรือหัวหน้าที่รับหัวข้อ');
        if (action === 'flag') {
          if (Number(t.is_important)) return conflict('เป็นงานสำคัญอยู่แล้ว');
          set.is_important = 1;
          // Already passed by the reviewer → straight to the executive, no need to send again.
          if (t.status === 'done') { set.status = 'review'; set.review_stage = 2; }
        } else {
          if (!Number(t.is_important)) return conflict('ไม่ได้เป็นงานสำคัญ');
          if (stage === 2 && !isExec) return deny('เฉพาะผู้บริหาร');
          set.is_important = 0;
          if (stage === 2) { set.status = 'done'; set.review_stage = 0; set.progress = 100; }
        }
        break;
      }
    }

    const cols = Object.keys(set);
    if (cols.length === 0) {
      // Request-only actions don't change the task row.
      await logTaskEvent(t.id, me, kind, note || null);
      const [[row0]] = await pool.query<ProjectTaskRowDb[]>(`SELECT ${SELECT_FIELDS} FROM project_task WHERE id = ?`, [me, t.id]);
      return res.json(toProjectTask(row0));
    }
    set.updated_at = nowBangkokDateTime();
    await pool.query(`UPDATE project_task SET ${[...cols, 'updated_at'].map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...Object.values(set), t.id]);
    await logTaskEvent(t.id, me, kind, note || null, eventData);
    // A task that's finished or deleted has nothing left to postpone or hand back: close any open
    // ขอเลื่อน / ขอคืนงาน so it doesn't sit there "รอคำตอบ" forever.
    if (set.status === 'done' || set.status === 'cancelled') {
      await pool.query(`UPDATE task_request SET status = 'withdrawn', decided_at = ? WHERE task_id = ? AND kind IN ('extension', 'give_back') AND status = 'pending'`, [nowBangkokDateTime(), t.id]);
    }
    if (t.parent_task_id && 'status' in set) await recomputeAncestorStatuses(t.parent_task_id);
    const [[row]] = await pool.query<ProjectTaskRowDb[]>(`SELECT ${SELECT_FIELDS} FROM project_task WHERE id = ?`, [me, t.id]);
    res.json(toProjectTask(row));
  } catch (err) {
    console.error('POST /api/project-tasks/:id/actions failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
}
projectTasksRouter.post('/:id/actions', taskActionHandler);

// ประวัติงาน — newest first.
// งานส่วนตัว: to anyone but its creator and doers a private task doesn't exist (404) — every route that takes a
// task id checks this, not just the list (2569-12-01: events/comments were readable by anyone who knew the id).
export async function hiddenFrom(taskId: string, actorId: string | undefined): Promise<boolean> {
  const [[t]] = await pool.query<RowDataPacket[]>('SELECT visibility, creator_employee_id, assignee_employee_ids FROM project_task WHERE id = ?', [taskId]);
  if (!t || t.visibility !== 'private') return false;
  const doers: string[] = t.assignee_employee_ids ? JSON.parse(t.assignee_employee_ids) : [];
  return t.creator_employee_id !== actorId && !doers.includes(actorId ?? '');
}
const NOT_FOUND = { message: 'ไม่พบงานนี้' };

// คำขอของงาน (ขอเลื่อน / ขอคืนงาน) — newest first.
projectTasksRouter.get('/:id/requests', async (req, res) => {
  try {
    if (await hiddenFrom(req.params.id, req.actorId)) return res.status(404).json(NOT_FOUND);
    const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM task_request WHERE task_id = ? ORDER BY created_at DESC', [req.params.id]);
    res.json(rows.map((r) => ({ id: r.id, kind: r.kind, requesterId: r.requester_id, newDueDate: r.new_due_date ?? undefined, reason: r.reason, status: r.status, decidedBy: r.decided_by ?? undefined, decidedAt: r.decided_at ?? undefined, decisionNote: r.decision_note ?? undefined, createdAt: r.created_at })));
  } catch (err) {
    if ((err as { code?: string }).code === 'ER_NO_SUCH_TABLE') return res.json([]);
    console.error('GET /api/project-tasks/:id/requests failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

projectTasksRouter.get('/:id/events', async (req, res) => {
  try {
    if (await hiddenFrom(req.params.id, req.actorId)) return res.status(404).json(NOT_FOUND);
    const [rows] = await pool.query<RowDataPacket[]>('SELECT id, actor_id, kind, note, data, created_at FROM task_event WHERE task_id = ? ORDER BY created_at DESC, id DESC', [req.params.id]);
    const parse = (v: unknown) => { if (v === null || v === undefined) return undefined; if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return undefined; } };
    res.json(rows.map((r) => ({ id: r.id, actorId: r.actor_id, kind: r.kind, note: r.note ?? undefined, data: parse(r.data), at: r.created_at })));
  } catch (err) {
    console.error('GET /api/project-tasks/:id/events failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

// Removes a task (its subtasks go with it via the parent_task_id FK cascade) together with any
// change requests that pointed at it or at those subtasks, then re-derives its parent's status —
// shared by the direct DELETE route and change-requests.ts's approve-a-delete path so both behave
// the same.
export async function deleteTaskCascade(taskId: string): Promise<void> {
  const [[row]] = await pool.query<RowDataPacket[]>('SELECT parent_task_id FROM project_task WHERE id = ?', [taskId]);
  if (!row) return;

  const doomedIds = [taskId];
  let frontier = [taskId];
  while (frontier.length > 0) {
    const [children] = await pool.query<RowDataPacket[]>(
      `SELECT id FROM project_task WHERE parent_task_id IN (${frontier.map(() => '?').join(',')})`,
      frontier
    );
    frontier = children.map((c) => c.id as string);
    doomedIds.push(...frontier);
  }

  await withTransaction(async (conn) => {
    await conn.query(
      `UPDATE document SET task_id = NULL WHERE task_id IN (${doomedIds.map(() => '?').join(',')})`,
      doomedIds
    );
    await conn.query(
      `DELETE FROM change_request WHERE entity_type = 'project_task' AND entity_id IN (${doomedIds.map(() => '?').join(',')})`,
      doomedIds
    );
    await conn.query(
      `DELETE FROM deadline_reminder WHERE entity_type = 'task' AND entity_id IN (${doomedIds.map(() => '?').join(',')})`,
      doomedIds
    );
    await conn.query('DELETE FROM project_task WHERE id = ?', [taskId]);
  });

  // A deleted subtask may have been the deciding one keeping its parent 'in_progress' (or the last
  // one at all, in which case the parent's status simply falls back to being freely editable again
  // — see recomputeAncestorStatuses' own early-out for zero remaining children).
  if (row.parent_task_id) await recomputeAncestorStatuses(row.parent_task_id);
}

interface TaskCommentRowDb extends RowDataPacket {
  id: string;
  task_id: string;
  author_employee_id: string | null;
  content: string;
  created_at: string;
}

function toTaskComment(r: TaskCommentRowDb) {
  return {
    id: r.id,
    taskId: r.task_id,
    authorEmployeeId: r.author_employee_id ?? undefined,
    content: r.content,
    createdAt: r.created_at,
  };
}

// ความคิดเห็น (comments) — a plain discussion thread per task/งานย่อย ("เพิ่ม comment งาน หรืองาน
// ย่อย" requirement, 2569-10-01). Open to anyone who can already see the task — reading tasks is
// company-wide by design everywhere else in this app (see server/lib/access.ts's own notes), so a
// comment thread isn't gated behind the assignee/reviewer ownership check that editing a task's own
// fields goes through. A งานย่อย row (parent_task_id set) is commentable the exact same way as a
// top-level task — both are just project_task rows here, no special-casing needed.
// Upserts "this employee has seen this task's comments as of now" — called whenever they actually
// look at the thread (opening it, or posting into it), so the unread-count subquery in SELECT_FIELDS
// above stops counting what they've already seen. Never fails the caller's own request if this
// write has a problem — the badge just staying stale is a much smaller issue than the comment
// fetch/post itself failing because of it.
async function markCommentsRead(actorId: string, taskId: string): Promise<void> {
  try {
    await pool.query(
      `INSERT INTO task_comment_read (employee_id, task_id, last_read_at)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE last_read_at = VALUES(last_read_at)`,
      [actorId, taskId, nowBangkokDateTime()]
    );
  } catch (err) {
    console.error('markCommentsRead failed:', err);
  }
}

projectTasksRouter.get('/:id/comments', async (req, res) => {
  try {
    if (await hiddenFrom(req.params.id, req.actorId)) return res.status(404).json(NOT_FOUND);
    const [[task]] = await pool.query<RowDataPacket[]>('SELECT id FROM project_task WHERE id = ?', [req.params.id]);
    if (!task) return res.status(404).json({ message: 'ไม่พบงานนี้' });
    const [rows] = await pool.query<TaskCommentRowDb[]>(
      'SELECT id, task_id, author_employee_id, content, created_at FROM task_comment WHERE task_id = ? ORDER BY created_at ASC',
      [req.params.id]
    );
    // ?peek=1 = the web preloading the task on hover — not opened yet, so don't mark the thread read.
    if (req.query.peek !== '1') await markCommentsRead(req.actorId, req.params.id);
    res.json(rows.map(toTaskComment));
  } catch (err) {
    console.error('GET /api/project-tasks/:id/comments failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

// Who a comment may tag (same list the box offers): a project task → the project team + the task's own
// people · a public task outside any project → anyone · a private task → only its own people.
// Deactivated accounts, Super Admin and the author are never tagged. At most 20 per comment.
async function mentionTargets(raw: unknown, task: RowDataPacket, taskPeople: string[], me: string): Promise<string[]> {
  if (!Array.isArray(raw)) return [];
  const asked = [...new Set(raw.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 64))].filter((x) => x !== me).slice(0, 20);
  if (asked.length === 0) return [];
  let allowed: Set<string> | null = new Set(taskPeople);
  if (task.project_id) {
    const [[p]] = await pool.query<RowDataPacket[]>('SELECT owner_employee_ids, member_employee_ids FROM project WHERE id = ?', [task.project_id]);
    for (const id of [...(p?.owner_employee_ids ? JSON.parse(p.owner_employee_ids) : []), ...(p?.member_employee_ids ? JSON.parse(p.member_employee_ids) : [])]) allowed.add(String(id));
  } else if (task.visibility !== 'private') {
    allowed = null;
  }
  const ids = allowed ? asked.filter((x) => allowed!.has(x)) : asked;
  if (ids.length === 0) return [];
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT e.id FROM employee e LEFT JOIN login l ON l.employee_id = e.id
     WHERE e.id IN (?) AND e.account_type <> 'superadmin' AND (l.is_active IS NULL OR l.is_active = 1)`, [ids]);
  return rows.map((r) => String(r.id));
}

projectTasksRouter.post('/:id/comments', async (req, res) => {
  const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
  if (!content) return res.status(400).json({ message: 'กรุณากรอกข้อความ' });

  try {
    if (await hiddenFrom(req.params.id, req.actorId)) return res.status(404).json(NOT_FOUND);
    const [[task]] = await pool.query<RowDataPacket[]>('SELECT id, title, project_id, assignee_employee_ids, reviewer_employee_ids, creator_employee_id, visibility FROM project_task WHERE id = ?', [req.params.id]);
    if (!task) return res.status(404).json({ message: 'ไม่พบงานนี้' });

    const id = newId('TCMT');
    const now = nowBangkokDateTime();
    // author_employee_id comes from the authenticated session (req.actorId), never the request
    // body — same "who did it is never taken from the client" rule audit-logs.ts follows.
    await pool.query(
      'INSERT INTO task_comment (id, task_id, author_employee_id, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      [id, req.params.id, req.actorId, content, now, now]
    );
    const [[row]] = await pool.query<TaskCommentRowDb[]>(
      'SELECT id, task_id, author_employee_id, content, created_at FROM task_comment WHERE id = ?', [id]
    );
    // Posting into a thread implies having just seen it — without this, the poster's own comment
    // would show as "1 unread" to themselves the next time they load the task list.
    await markCommentsRead(req.actorId, req.params.id);
    // ความคิดเห็นใหม่ (3 ธ.ค. 2569): the task's doers, reviewers and creator hear about it — not the author.
    // แท็กชื่อ @ (22 ธ.ค. 2569): people picked in the box get "คุณถูกกล่าวถึง…" instead (never both).
    const [[author]] = await pool.query<RowDataPacket[]>('SELECT COALESCE(nickname, name) n FROM employee WHERE id = ?', [req.actorId]);
    const people: string[] = [...(task.assignee_employee_ids ? JSON.parse(task.assignee_employee_ids) : []), ...(task.reviewer_employee_ids ? JSON.parse(task.reviewer_employee_ids) : []), task.creator_employee_id].filter(Boolean);
    const mentioned = await mentionTargets(req.body?.mentionIds, task, people, req.actorId as string);
    const message = `${author?.n ?? 'มีคน'} ในงาน "${task.title}": ${content.slice(0, 120)}`;
    await notifyTask(mentioned, req.actorId as string, 'คุณถูกกล่าวถึงในความคิดเห็น', message, task.project_id);
    await notifyTask(people.filter((p) => !mentioned.includes(p)), req.actorId as string, 'มีความคิดเห็นใหม่', message, task.project_id);
    res.status(201).json(toTaskComment(row));
  } catch (err) {
    console.error('POST /api/project-tasks/:id/comments failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

// Only the comment's own author, or an admin-like account (mirrors isEmployeeManagerActor
// elsewhere), may remove it — same "clean up your own mess, or an admin can" rule as other
// lightly-moderated lists in this app.
projectTasksRouter.delete('/:id/comments/:commentId', async (req, res) => {
  try {
    if (await hiddenFrom(req.params.id, req.actorId)) return res.status(404).json(NOT_FOUND);
    const [[comment]] = await pool.query<RowDataPacket[]>(
      'SELECT author_employee_id FROM task_comment WHERE id = ? AND task_id = ?', [req.params.commentId, req.params.id]
    );
    if (!comment) return res.status(404).json({ message: 'ไม่พบความคิดเห็นนี้' });
    if (comment.author_employee_id !== req.actorId && !(await isEmployeeManagerActor(req.actorId))) {
      return res.status(403).json({ message: 'ไม่มีสิทธิ์ลบความคิดเห็นนี้' });
    }
    await pool.query('DELETE FROM task_comment WHERE id = ?', [req.params.commentId]);
    res.status(204).end();
  } catch (err) {
    console.error('DELETE /api/project-tasks/:id/comments/:commentId failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});

projectTasksRouter.delete('/:id', async (req, res) => {
  try {
    if (await hiddenFrom(req.params.id, req.actorId)) return res.status(404).json(NOT_FOUND);
    const [[existing]] = await pool.query<RowDataPacket[]>('SELECT assignee_employee_ids, parent_task_id, creator_employee_id, from_executive_id FROM project_task WHERE id = ?', [req.params.id]);
    if (!existing) return res.status(404).json({ message: 'ไม่พบงานนี้' });
    const deleteActorId = typeof req.query.actorEmployeeId === 'string' ? req.query.actorEmployeeId : undefined;
    if (!(await isTaskDoer(existing, deleteActorId)) && !(await mayOverrideTask(existing, deleteActorId))) {
      return res.status(403).json({ message: 'ลบได้เฉพาะผู้รับผิดชอบงานนี้' });
    }

    // H2: a task someone already worked on is kept — the client asks for a reason and cancels it instead.
    const [[st]] = await pool.query<RowDataPacket[]>('SELECT status, submission_file_ids FROM project_task WHERE id = ?', [req.params.id]);
    const [[ev]] = await pool.query<RowDataPacket[]>(`SELECT COUNT(*) n FROM task_event WHERE task_id = ? AND kind <> 'created'`, [req.params.id]);
    const [[cm]] = await pool.query<RowDataPacket[]>('SELECT COUNT(*) n FROM task_comment WHERE task_id = ?', [req.params.id]);
    const files = st?.submission_file_ids ? (JSON.parse(st.submission_file_ids) as unknown[]).length : 0;
    if (st?.status !== 'todo' || Number(ev.n) > 0 || Number(cm.n) > 0 || files > 0) {
      return res.status(409).json({ message: 'งานนี้มีการทำไปแล้ว · ลบแบบเก็บประวัติ (ต้องใส่เหตุผล)', requiresReason: true });
    }
    await deleteTaskCascade(req.params.id);
    res.status(204).end();
  } catch (err) {
    console.error('DELETE /api/project-tasks/:id failed:', err);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
  }
});
