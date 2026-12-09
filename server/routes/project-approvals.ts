import { Router } from 'express';
import type { RowDataPacket } from 'mysql2';
import type { PoolConnection } from 'mysql2/promise';
import { pool, withTransaction } from '../db.ts';
import { sendLineForNotification } from '../lib/line.ts';
import { nowBangkokDateTime } from '../lib/datetime.ts';
import { newId } from '../lib/ids.ts';
import { isOwner, isExecutiveActor, resolveValidOwnerIds, isProjectDelegate, parseDelegatePerms, hasExecutiveOwner } from '../lib/ownership.ts';
import { fetchProjectRow } from './projects.ts';

// อนุมัติโครงการ (sql/056, 2569-12-01) — docs/handoff/project-approval-backend.md + the close/reopen flow
// agreed in the mockup (24–30 พ.ย.):
//   ร่าง/ไอเดีย ──submit──▶ รออนุมัติ ──approve──▶ กำลังดำเนินการ ──close_request──▶ (รออนุมัติปิด) ──close_approve──▶ เสร็จสิ้น
//                   ▲          │ reject (เหตุผล) / withdraw                         │ close_reject (เหตุผล)
//                   └──────────┘                                                    └──▶ ยังดำเนินการต่อ
//   เสร็จสิ้น/ยกเลิก ──reopen (ผู้บริหาร: เปิดเลย · เจ้าของ: ส่งคำขอ)──▶ reopen_approve / reopen_reject
// The status lives in project.status. "Waiting to close / to reopen" isn't a status: it's the latest
// close/reopen entry in project_approval_log being a *_requested one. Executives skip every request:
// they close or reopen directly.
export const projectApprovalsRouter = Router();

type Action = 'submitted' | 'approved' | 'rejected' | 'withdrawn'
  | 'close_requested' | 'closed' | 'close_rejected' | 'close_withdrawn'
  | 'reopen_requested' | 'reopened' | 'reopen_rejected';

interface LogRow extends RowDataPacket { id: string; project_id: string; action: Action; actor_employee_id: string | null; note: string | null; created_at: string }
const toLog = (r: LogRow) => ({ id: r.id, projectId: r.project_id, action: r.action, actorEmployeeId: r.actor_employee_id ?? undefined, note: r.note ?? undefined, createdAt: r.created_at });

const NOT_INSTALLED = { message: 'ระบบอนุมัติโครงการยังไม่พร้อมใช้งาน (ยังไม่ได้รัน migration 056)' };
const isMissingTable = (err: unknown) => (err as { code?: string })?.code === 'ER_NO_SUCH_TABLE';
const fail = (res: import('express').Response, err: unknown, where: string) => {
  if (isMissingTable(err)) return res.status(503).json(NOT_INSTALLED);
  console.error(`${where} failed:`, err);
  return res.status(500).json({ message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
};

interface Project { id: string; title: string; status: string; ownerIds: string[]; createdBy: string | null }
async function loadProject(id: string): Promise<Project | null> {
  const [[row]] = await pool.query<RowDataPacket[]>('SELECT id, title, status, owner_employee_ids, created_by FROM project WHERE id = ?', [id]);
  if (!row) return null;
  return { id: row.id, title: row.title, status: row.status, ownerIds: await resolveValidOwnerIds(row.owner_employee_ids ? JSON.parse(row.owner_employee_ids) : []), createdBy: row.created_by ?? null };
}
// A main owner, or whoever created it (an unowned project stays open to everyone — the isOwner rule).
const isResponsible = (p: Project, actorId?: string) => Boolean(actorId) && (isOwner(p.ownerIds, actorId) || p.createdBy === actorId);
const responsibleIds = (p: Project) => [...p.ownerIds, ...(p.createdBy ? [p.createdBy] : [])];

async function executiveIds(): Promise<string[]> {
  const [rows] = await pool.query<RowDataPacket[]>(`SELECT e.id FROM employee e LEFT JOIN login l ON l.employee_id = e.id WHERE e.account_type = 'executive' AND COALESCE(l.is_active, 1) = 1`);
  return rows.map((r) => r.id as string);
}

// The pending close/reopen request, if the latest close/reopen entry is a request.
async function pendingRequest(projectId: string): Promise<'close' | 'reopen' | null> {
  const [[row]] = await pool.query<RowDataPacket[]>(
    `SELECT action FROM project_approval_log WHERE project_id = ? AND (action LIKE 'close%' OR action LIKE 'reopen%') ORDER BY created_at DESC, id DESC LIMIT 1`, [projectId]);
  return row?.action === 'close_requested' ? 'close' : row?.action === 'reopen_requested' ? 'reopen' : null;
}

// Who filed the pending close/reopen request — a delegate may not approve their own (sql/068).
async function requestActor(projectId: string): Promise<string | null> {
  const [[row]] = await pool.query<RowDataPacket[]>(
    `SELECT actor_employee_id FROM project_approval_log WHERE project_id = ? AND (action LIKE 'close%' OR action LIKE 'reopen%') ORDER BY created_at DESC, id DESC LIMIT 1`, [projectId]);
  return row?.actor_employee_id ?? null;
}
// Executives + the project's delegate when they hold the อนุมัติปิด/เปิดโครงการ right (sql/068).
async function closeApproverIds(projectId: string): Promise<string[]> {
  const ids = await executiveIds();
  const [[p]] = await pool.query<RowDataPacket[]>('SELECT approval_delegate_id, delegate_perms FROM project WHERE id = ?', [projectId]);
  if (p?.approval_delegate_id && parseDelegatePerms(p.delegate_perms).includes('close') && !ids.includes(p.approval_delegate_id)) ids.push(p.approval_delegate_id);
  return ids;
}

type Note = { targets: string[]; title: string; message: string; type: 'info' | 'success' | 'warning' };
async function notify(conn: PoolConnection, n: Note, projectId: string, actorId: string) {
  const now = nowBangkokDateTime();
  for (const target of new Set(n.targets.filter((id) => id !== actorId))) {
    const nid = newId('notif');
    await conn.query(
      `INSERT INTO notification (id, target_employee_id, title, message, type, category, link_type, link_id, is_read, created_at)
       VALUES (?, ?, ?, ?, ?, 'approval', 'project', ?, FALSE, ?)`,
      [nid, target, n.title, n.message, n.type, projectId, now]);
    void sendLineForNotification({ id: nid, targetEmployeeId: target, title: n.title, message: n.message, category: 'approval', actorId });
  }
}

// One step in one transaction: the log row first (a missing table fails before the status changes),
// then the status (when it changes), then the notifications.
async function step(p: Project, action: Action, actorId: string, note: string | null, nextStatus: string | null, n: Note | null) {
  await withTransaction(async (conn) => {
    const now = nowBangkokDateTime();
    await conn.query('INSERT INTO project_approval_log (id, project_id, action, actor_employee_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [newId('PAPPR'), p.id, action, actorId, note, now]);
    if (nextStatus && nextStatus !== p.status) await conn.query('UPDATE project SET status = ?, updated_at = ? WHERE id = ?', [nextStatus, now, p.id]);
    if (n) await notify(conn, n, p.id, actorId);
  });
  return fetchProjectRow(p.id);
}

projectApprovalsRouter.get('/requests', async (req, res) => {
  // ผู้บริหาร's queue: projects whose latest close/reopen entry is still a request.
  try {
    const exec = await isExecutiveActor(req.actorId);
    let mineOnly: string[] | null = null;
    if (!exec) {
      // a delegate with the close right sees requests of their projects only
      const [ps] = await pool.query<RowDataPacket[]>('SELECT id, delegate_perms FROM project WHERE approval_delegate_id = ?', [req.actorId]);
      mineOnly = ps.filter((p) => parseDelegatePerms(p.delegate_perms).includes('close')).map((p) => p.id as string);
      if (!mineOnly.length) return res.json([]);
    }
    const [rows] = await pool.query<LogRow[]>(
      `SELECT l.* FROM project_approval_log l
       JOIN (SELECT project_id, MAX(CONCAT(created_at, '|', id)) k FROM project_approval_log WHERE action LIKE 'close%' OR action LIKE 'reopen%' GROUP BY project_id) last
         ON last.project_id = l.project_id AND CONCAT(l.created_at, '|', l.id) = last.k
       WHERE l.action IN ('close_requested', 'reopen_requested') ORDER BY l.created_at`);
    res.json(rows.filter((r) => !mineOnly || mineOnly.includes(r.project_id)).map(toLog));
  } catch (err) { fail(res, err, 'GET /api/project-approvals/requests'); }
});

projectApprovalsRouter.get('/:projectId', async (req, res) => {
  try {
    const [rows] = await pool.query<LogRow[]>('SELECT * FROM project_approval_log WHERE project_id = ? ORDER BY created_at DESC, id DESC', [req.params.projectId]);
    res.json(rows.map(toLog));
  } catch (err) { fail(res, err, 'GET /api/project-approvals/:projectId'); }
});

const STEPS = ['submit', 'withdraw', 'approve', 'reject', 'close_request', 'close_withdraw', 'close_approve', 'close_reject', 'reopen', 'reopen_approve', 'reopen_reject'] as const;
type Step = typeof STEPS[number];
const NEEDS_REASON: Step[] = ['reject', 'close_reject', 'reopen_reject'];
const ACTIVE = ['in_progress', 'on_hold'];
const CLOSED = ['completed', 'cancelled'];

projectApprovalsRouter.post('/:projectId/:step', async (req, res) => {
  const s = req.params.step.replace(/-/g, '_') as Step;
  if (!STEPS.includes(s)) return res.status(404).json({ message: 'ไม่พบขั้นตอนนี้' });
  const text = typeof req.body?.reason === 'string' ? req.body.reason.trim() : typeof req.body?.note === 'string' ? req.body.note.trim() : '';
  if (NEEDS_REASON.includes(s) && !text) return res.status(400).json({ message: 'กรุณาระบุเหตุผล' });
  const note = text || null;
  try {
    const p = await loadProject(req.params.projectId);
    if (!p) return res.status(404).json({ message: 'ไม่พบโครงการนี้' });
    const me = req.actorId!;
    const exec = await isExecutiveActor(me);
    const mine = isResponsible(p, me);
    // ผู้แทนที่มีสิทธิ์อนุมัติปิด/เปิดโครงการ — answers requests, never their own (sql/068)
    const closer = exec || ((s.endsWith('_approve') || s.endsWith('_reject')) && s !== 'reject' && (await isProjectDelegate(p.id, me, 'close')) && (await requestActor(p.id)) !== me);
    const forbid = (m: string) => res.status(403).json({ message: m });
    const conflict = (m: string) => res.status(409).json({ message: m });
    const t = `โครงการ "${p.title}"`;

    switch (s) {
      case 'submit':
        if (!mine) return forbid('เฉพาะผู้รับผิดชอบหลักหรือผู้สร้างโครงการเท่านั้นที่ส่งขออนุมัติได้');
        if (p.status !== 'draft' && p.status !== 'idea') return conflict('ส่งขออนุมัติได้เฉพาะโครงการที่เป็นร่างหรือไอเดีย');
        // ผู้บริหารเป็นผู้รับผิดชอบหลัก (หรือผู้บริหารกดเอง) = ไม่ต้องขออนุมัติ — เริ่มโครงการได้เลย (ผู้ใช้ 2569-12-08)
        if (exec || (await hasExecutiveOwner(p.ownerIds))) {
          return res.json(await step(p, 'approved', me, note ?? 'มีผู้บริหารเป็นผู้รับผิดชอบหลัก', 'in_progress', { targets: responsibleIds(p), title: 'โครงการเริ่มแล้ว', message: `${t} เริ่มดำเนินงานแล้ว (มีผู้บริหารเป็นผู้รับผิดชอบหลัก)`, type: 'success' }));
        }
        return res.json(await step(p, 'submitted', me, note, 'pending_review', { targets: await executiveIds(), title: 'มีโครงการรออนุมัติ', message: `${t} ส่งมาขออนุมัติก่อนเริ่มงาน`, type: 'info' }));
      case 'withdraw':
        if (!mine) return forbid('เฉพาะผู้รับผิดชอบหลักหรือผู้สร้างโครงการเท่านั้นที่ดึงคำขอคืนได้');
        if (p.status !== 'pending_review') return conflict('โครงการนี้ไม่ได้อยู่ระหว่างรออนุมัติ');
        return res.json(await step(p, 'withdrawn', me, null, 'draft', null));
      case 'approve':
        if (!exec) return forbid('เฉพาะผู้บริหารเท่านั้นที่อนุมัติโครงการได้');
        if (p.status !== 'pending_review') return conflict('โครงการนี้ไม่ได้อยู่ระหว่างรออนุมัติ');
        return res.json(await step(p, 'approved', me, note, 'in_progress', { targets: responsibleIds(p), title: 'โครงการได้รับอนุมัติแล้ว', message: `${t} ได้รับอนุมัติ เริ่มดำเนินงานได้`, type: 'success' }));
      case 'reject':
        if (!exec) return forbid('เฉพาะผู้บริหารเท่านั้นที่ตีกลับโครงการได้');
        if (p.status !== 'pending_review') return conflict('โครงการนี้ไม่ได้อยู่ระหว่างรออนุมัติ');
        return res.json(await step(p, 'rejected', me, note, 'draft', { targets: responsibleIds(p), title: 'โครงการถูกตีกลับ', message: `${t} ถูกตีกลับให้แก้ไข: ${note}`, type: 'warning' }));

      case 'close_request': {
        if (!ACTIVE.includes(p.status)) return conflict('ส่งปิดได้เฉพาะโครงการที่กำลังดำเนินการ');
        const [[open]] = await pool.query<RowDataPacket[]>(`SELECT COUNT(*) n FROM project_task WHERE project_id = ? AND status <> 'done'`, [p.id]);
        if (Number(open.n) > 0) return conflict(`ยังมีงานที่ไม่เสร็จ ${open.n} งาน — ปิดโครงการได้เมื่องานเสร็จครบ`);
        if (exec) return res.json(await step(p, 'closed', me, note, 'completed', { targets: responsibleIds(p), title: 'ปิดโครงการแล้ว', message: `${t} ถูกปิดโดยผู้บริหาร`, type: 'success' }));
        if (!mine) return forbid('เฉพาะผู้รับผิดชอบหลักหรือผู้สร้างโครงการเท่านั้นที่ส่งปิดโครงการได้');
        if (await pendingRequest(p.id) === 'close') return conflict('ส่งปิดโครงการไปแล้ว รอผู้บริหารอนุมัติ');
        return res.json(await step(p, 'close_requested', me, note, null, { targets: await closeApproverIds(p.id), title: 'มีคำขอปิดโครงการ', message: `${t} งานเสร็จครบแล้ว ขอปิดโครงการ`, type: 'info' }));
      }
      case 'close_withdraw':
        if (!mine) return forbid('เฉพาะผู้รับผิดชอบหลักหรือผู้สร้างโครงการเท่านั้นที่ดึงคำขอคืนได้');
        if (await pendingRequest(p.id) !== 'close') return conflict('ไม่มีคำขอปิดโครงการที่รออยู่');
        return res.json(await step(p, 'close_withdrawn', me, null, null, null));
      case 'close_approve':
        if (!closer) return forbid('เฉพาะผู้บริหารหรือผู้แทนที่ได้รับสิทธิ์เท่านั้นที่อนุมัติปิดโครงการได้');
        if (await pendingRequest(p.id) !== 'close') return conflict('ไม่มีคำขอปิดโครงการที่รออยู่');
        return res.json(await step(p, 'closed', me, note, 'completed', { targets: responsibleIds(p), title: 'อนุมัติปิดโครงการแล้ว', message: `${t} ปิดเรียบร้อย`, type: 'success' }));
      case 'close_reject':
        if (!closer) return forbid('เฉพาะผู้บริหารหรือผู้แทนที่ได้รับสิทธิ์เท่านั้นที่ตีกลับคำขอปิดได้');
        if (await pendingRequest(p.id) !== 'close') return conflict('ไม่มีคำขอปิดโครงการที่รออยู่');
        return res.json(await step(p, 'close_rejected', me, note, null, { targets: responsibleIds(p), title: 'ยังไม่อนุมัติปิดโครงการ', message: `${t}: ${note}`, type: 'warning' }));

      case 'reopen':
        if (!CLOSED.includes(p.status)) return conflict('เปิดอีกครั้งได้เฉพาะโครงการที่ปิดหรือยกเลิกแล้ว');
        if (exec) return res.json(await step(p, 'reopened', me, note, 'in_progress', { targets: responsibleIds(p), title: 'เปิดโครงการอีกครั้ง', message: `${t} ถูกเปิดอีกครั้งโดยผู้บริหาร`, type: 'info' }));
        if (!mine) return forbid('เฉพาะผู้รับผิดชอบหลักหรือผู้สร้างโครงการเท่านั้นที่ขอเปิดอีกครั้งได้');
        if (await pendingRequest(p.id) === 'reopen') return conflict('ส่งคำขอเปิดอีกครั้งไปแล้ว รอผู้บริหารอนุมัติ');
        return res.json(await step(p, 'reopen_requested', me, note, null, { targets: await closeApproverIds(p.id), title: 'มีคำขอเปิดโครงการอีกครั้ง', message: `${t}${note ? `: ${note}` : ''}`, type: 'info' }));
      case 'reopen_approve':
        if (!closer) return forbid('เฉพาะผู้บริหารเท่านั้นที่อนุมัติได้');
        if (await pendingRequest(p.id) !== 'reopen') return conflict('ไม่มีคำขอเปิดอีกครั้งที่รออยู่');
        return res.json(await step(p, 'reopened', me, note, 'in_progress', { targets: responsibleIds(p), title: 'อนุมัติเปิดโครงการอีกครั้ง', message: `${t} เปิดอีกครั้งแล้ว`, type: 'success' }));
      case 'reopen_reject':
        if (!closer) return forbid('เฉพาะผู้บริหารเท่านั้นที่ตีกลับได้');
        if (await pendingRequest(p.id) !== 'reopen') return conflict('ไม่มีคำขอเปิดอีกครั้งที่รออยู่');
        return res.json(await step(p, 'reopen_rejected', me, note, null, { targets: responsibleIds(p), title: 'ไม่อนุมัติเปิดโครงการอีกครั้ง', message: `${t}: ${note}`, type: 'warning' }));
    }
  } catch (err) { fail(res, err, `POST /api/project-approvals/:projectId/${s}`); }
});
