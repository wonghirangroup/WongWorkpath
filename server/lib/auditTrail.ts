import type { NextFunction, Request, Response } from 'express';
import type { RowDataPacket } from 'mysql2';
import { pool } from '../db.ts';
import { nowBangkokDateTime } from './datetime.ts';

// บันทึกกิจกรรมทุกหน้า (req 2569-12-03 ข้อ 4, migration 064). Every successful add / edit / delete under /api is
// written here by the server — what changed, field by field (before → after) — so nothing depends on the page
// remembering to log. Never logged: งาน/นัดส่วนตัว (nobody else may know they exist), password-vault contents,
// passwords, files' bytes, avatars. A logging failure never breaks the request.

type Kind = 'CREATE' | 'UPDATE' | 'DELETE';
interface Target { area: string; table?: string; id?: string; nameCol?: string; by?: 'id' | 'name'; label?: string; kind?: Kind; noDiff?: boolean; name?: string }

// (Change requests are logged by the page — its text names the task/project; see AppDataContext.handleLogAudit.)
// Columns never copied into the log (noise, secrets or big blobs).
const SKIP = new Set(['created_at', 'updated_at', 'last_updated', 'history', 'file_data_url', 'avatar', 'images', 'password', 'password_hash', 'key_value',
  'line_user_id', 'line_linked_at', 'line_muted_topics', 'muted_notification_categories', 'last_viewed_at', 'notes_updated_at', 'notes_updated_by']);
const MAX = 300;

const TASK_ACTIONS: Record<string, string> = {
  start: 'เริ่มทำ', submit: 'ส่งงาน', withdraw: 'ดึงงานคืน', exec_ok: 'อนุมัติให้เริ่มงาน', exec_reject: 'ไม่อนุมัติให้เริ่มงาน', exec_rerequest: 'ขออนุมัติเริ่มงานใหม่', pass: 'ตรวจผ่าน', approve: 'อนุมัติงาน', send_back: 'ส่งกลับแก้ไข', reopen: 'เปิดงานใหม่',
  flag: 'ตั้งเป็นงานสำคัญ', unflag: 'เอาออกจากงานสำคัญ', close_self: 'ปิดงาน', cancel: 'ลบงาน (เก็บประวัติ)', reassign: 'เปลี่ยนคนทำ',
  request_extension: 'ขอเลื่อนกำหนดส่ง', decide_extension: 'ตอบคำขอเลื่อนกำหนดส่ง', request_give_back: 'ขอคืนงาน', decide_give_back: 'ตอบคำขอคืนงาน',
  make_public: 'เปลี่ยนเป็นสาธารณะ', move_to_project: 'ย้ายเข้าโครงการ', add_relay: 'เพิ่มแผนกถัดไป', relay_back: 'ส่งกลับแผนกก่อนหน้า',
  accept: 'รับงาน', split: 'แตกงาน', ack: 'รับทราบงาน', ack_reject: 'ไม่อนุมัติงาน', ack_rerequest: 'ขอให้หัวหน้ารับทราบใหม่',
};
const APPROVAL_STEPS: Record<string, string> = { submit: 'ส่งขออนุมัติโครงการ', withdraw: 'ถอนคำขออนุมัติโครงการ', approve: 'อนุมัติโครงการ', reject: 'ตีกลับโครงการ',
  'submit-close': 'ส่งปิดโครงการ', 'approve-close': 'อนุมัติปิดโครงการ', 'reject-close': 'ตีกลับการปิดโครงการ', reopen: 'เปิดโครงการอีกครั้ง', 'request-reopen': 'ขอเปิดโครงการอีกครั้ง' };

const dec = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

/** Which page and which row a request touches — undefined = not logged (sign-in, notifications, LINE settings…). */
function targetOf(method: string, path: string, body: any): Target | undefined {
  const p = path.replace(/\/+$/, '').split('/').filter(Boolean); // ['project-tasks', ':id', 'actions']
  const [root, id, sub, subId] = p;
  const kind: Kind = method === 'DELETE' ? 'DELETE' : method === 'POST' && !id ? 'CREATE' : 'UPDATE';
  switch (root) {
    case 'project-tasks':
      if (sub === 'actions') return { area: 'task', table: 'project_task', id, nameCol: 'title', label: TASK_ACTIONS[body?.action] ?? 'เปลี่ยนสถานะงาน', kind: body?.action === 'cancel' ? 'DELETE' : 'UPDATE' };
      if (sub === 'comments') return { area: 'task', table: 'project_task', id, nameCol: 'title', label: subId ? 'ลบความคิดเห็น' : 'แสดงความคิดเห็น', kind: subId ? 'DELETE' : 'CREATE', noDiff: true };
      if (sub === 'problem-solved') return { area: 'task', table: 'project_task', id, nameCol: 'title', label: 'แก้ปัญหาได้แล้ว', kind: 'UPDATE', noDiff: true };
      if (sub === 'updates') return { area: 'task', table: 'project_task', id, nameCol: 'title', label: method === 'DELETE' ? 'ลบอัปเดตงาน' : subId ? 'แก้อัปเดตงาน' : 'เขียนอัปเดตงาน', kind: method === 'DELETE' ? 'DELETE' : subId ? 'UPDATE' : 'CREATE', noDiff: true };
      if (sub) return undefined;
      return { area: 'task', table: 'project_task', id, nameCol: 'title', kind };
    case 'projects':
      if (sub === 'phases') return { area: 'project', table: 'project', id, nameCol: 'title', label: subId === 'close' ? 'ปิด Phase' : 'เริ่ม Phase ถัดไป', noDiff: true };
      if (sub === 'requirements') return { area: 'project', table: 'project', id, nameCol: 'title', label: subId ? 'ลบ requirement' : 'จด requirement', kind: subId ? 'DELETE' : 'CREATE', noDiff: true };
      if (sub === 'settings') return { area: 'project', table: 'project', id, nameCol: 'title', label: 'ตั้งค่าโครงการ' };
      if (sub) return undefined;
      return { area: 'project', table: 'project', id, nameCol: 'title', kind };
    case 'project-approvals':
      return id && sub ? { area: 'project', table: 'project', id, nameCol: 'title', label: APPROVAL_STEPS[sub] ?? 'ขั้นตอนอนุมัติโครงการ' } : undefined;
    case 'meetings':
      if (sub === 'notes') return { area: 'meeting', table: 'meeting', id, nameCol: 'title', label: subId === 'send' ? 'ส่งบันทึกการประชุม' : 'บันทึกการประชุม', noDiff: subId === 'send' };
      if (sub) return undefined;
      return { area: 'meeting', table: 'meeting', id, nameCol: 'title', kind };
    case 'documents':
      return sub ? undefined : { area: 'document', table: 'document', id, nameCol: 'name', kind };
    case 'credentials':
      return sub ? undefined : { area: 'vault', table: 'credential', id, nameCol: 'label', kind, noDiff: true };
    case 'employees': {
      if (sub === 'password') return { area: 'employee', table: 'employee', id, nameCol: 'name', label: 'เปลี่ยนรหัสผ่าน', noDiff: true };
      if (sub === 'active') return { area: 'employee', table: 'employee', id, nameCol: 'name', label: body?.active === false ? 'ปิดใช้งานบัญชี' : 'เปิดใช้งานบัญชีอีกครั้ง', noDiff: true };
      if (sub === 'handover') return { area: 'employee', table: 'employee', id, nameCol: 'name', label: 'โอนงานให้คนอื่น', noDiff: true };
      return sub ? undefined : { area: 'employee', table: 'employee', id, nameCol: 'name', kind };
    }
    case 'org-structure': {
      if (id !== 'divisions') return undefined;
      const div = sub ? dec(sub) : undefined;
      if (subId === 'heads') return { area: 'org', table: 'org_division', id: div, by: 'name', nameCol: 'name', label: 'ตั้งหัวหน้า/ผู้แทนฝ่าย' };
      if (subId === 'sections') {
        const sec = p[4] ? dec(p[4]) : undefined;
        return { area: 'org', label: method === 'POST' ? 'เพิ่มแผนก' : method === 'DELETE' ? 'ลบแผนก' : 'เปลี่ยนชื่อแผนก', kind: method === 'POST' ? 'CREATE' : method === 'DELETE' ? 'DELETE' : 'UPDATE',
          noDiff: true, name: [div, sec ?? (typeof body?.name === 'string' ? body.name : '')].filter(Boolean).join(' › ') };
      }
      return { area: 'org', table: 'org_division', id: div, by: 'name', nameCol: 'name', kind: method === 'POST' ? 'CREATE' : kind, label: method === 'POST' ? 'เพิ่มฝ่าย' : method === 'DELETE' ? 'ลบฝ่าย' : 'เปลี่ยนชื่อฝ่าย' };
    }
    case 'routines': // งานประจำ (sql/075)
      if (sub === 'active') return { area: 'task', table: 'routine', id, nameCol: 'title', label: body?.active === true ? 'ทำงานประจำต่อ' : 'หยุดงานประจำชั่วคราว', noDiff: true };
      return sub ? undefined : { area: 'task', table: 'routine', id, nameCol: 'title', kind, label: kind === 'CREATE' ? 'ตั้งงานประจำ' : kind === 'DELETE' ? 'ลบงานประจำ' : 'แก้งานประจำ' };
    case 'holidays': // วันหยุดบริษัท/ฝ่าย (sql/074)
      if (id === 'bulk') return { area: 'org', label: 'นำเข้าวันหยุดจาก Excel', kind: 'CREATE', noDiff: true };
      return sub ? undefined : { area: 'org', table: 'company_holiday', id, nameCol: 'name', kind, label: kind === 'CREATE' ? 'เพิ่มวันหยุด' : kind === 'DELETE' ? 'ลบวันหยุด' : 'แก้วันหยุด' };
    case 'review-templates':
      return sub ? undefined : { area: 'template', table: 'review_template', id, nameCol: 'name', kind };
    case 'project-custom-statuses':
    case 'project-custom-types':
      return { area: 'project', label: `${method === 'DELETE' ? 'ลบ' : 'เพิ่ม'}${root === 'project-custom-types' ? 'ประเภท' : 'สถานะ'}โครงการ`, kind: method === 'DELETE' ? 'DELETE' : 'CREATE', noDiff: true };
    // ประกาศ (แอดมิน) · ข้อความถึงแอดมิน (065) — logged without the message text itself.
    case 'announcements':
      return { area: 'announcement', table: 'announcement', id, nameCol: 'title', label: method === 'DELETE' ? 'เอาประกาศลง' : 'ประกาศถึงทุกคน', kind: method === 'DELETE' ? 'DELETE' : 'CREATE', noDiff: true };
    case 'reviewer-settings':
      return { area: 'project', table: 'project', id: sub, nameCol: 'title', label: 'ตั้งผู้ตรวจงานของโครงการ', kind: 'UPDATE', noDiff: true };
    case 'companies':
      return { area: 'org', table: 'company', id, nameCol: 'name', kind, label: method === 'POST' ? 'เพิ่มบริษัท' : method === 'DELETE' ? 'ลบบริษัท' : 'แก้บริษัท' };
    case 'support':
      return { area: 'support', table: 'support_ticket', id, nameCol: 'subject', label: sub === 'reply' ? 'ตอบข้อความถึงแอดมิน' : sub === 'close' ? 'ปิดเรื่องที่แจ้งแอดมิน' : 'ส่งข้อความถึงแอดมิน', kind: sub ? 'UPDATE' : 'CREATE', noDiff: true };
    default:
      return undefined;
  }
}

async function rowOf(t: Target, key: string | undefined): Promise<RowDataPacket | undefined> {
  if (!t.table || !key) return undefined;
  const [[r]] = await pool.query<RowDataPacket[]>(`SELECT * FROM ${t.table} WHERE ${t.by === 'name' ? 'name' : 'id'} = ?`, [key]);
  return r;
}

const show = (v: unknown): string | null => {
  if (v === null || v === undefined || v === '') return null;
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > MAX ? `${s.slice(0, MAX)}…` : s;
};
export function diffRows(before?: RowDataPacket, after?: RowDataPacket): { f: string; b: string | null; a: string | null }[] {
  const cols = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  const out: { f: string; b: string | null; a: string | null }[] = [];
  for (const c of cols) {
    if (SKIP.has(c) || c === 'id') continue;
    const b = show(before?.[c]);
    const a = show(after?.[c]);
    if (b !== a) out.push({ f: c, b, a });
  }
  return out;
}

const isPrivate = (r?: RowDataPacket) => r?.visibility === 'private';

export interface AuditEntry { actorId: string; area: string; kind: Kind; label: string; entityId?: string | null; entityName?: string | null; changes?: unknown[]; note?: string | null }

/** Writes one log row — the actor's name/position come from their account, never from the request. */
export async function writeAudit(e: AuditEntry): Promise<void> {
  try {
    const [[actor]] = await pool.query<RowDataPacket[]>('SELECT name, nickname, role, department FROM employee WHERE id = ?', [e.actorId]);
    const now = nowBangkokDateTime();
    const details = `${e.label}${e.entityName ? `: "${e.entityName}"` : ''}${e.note ? ` — ${e.note}` : ''}`.slice(0, 2000);
    await pool.query(
      `INSERT INTO audit_log (id, timestamp, user_name, role, department, action, details, created_at, actor_id, area, entity_id, entity_name, changes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [`log_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, now, actor?.nickname || actor?.name || e.actorId, actor?.role || '-',
        actor?.department || '', e.kind, details, now, e.actorId, e.area, e.entityId ?? null, e.entityName ? String(e.entityName).slice(0, 255) : null,
        e.changes?.length ? JSON.stringify(e.changes) : null]);
  } catch (err) {
    console.error('audit log write failed:', (err as Error).message);
  }
}

const KIND_WORD: Record<Kind, string> = { CREATE: 'เพิ่ม', UPDATE: 'แก้ไข', DELETE: 'ลบ' };
const AREA_WORD: Record<string, string> = { task: 'งาน', project: 'โครงการ', meeting: 'นัดประชุม', document: 'เอกสาร', vault: 'รายการในคลังรหัสผ่าน', employee: 'พนักงาน', org: 'โครงสร้างองค์กร', template: 'แม่แบบการส่งงาน', request: 'คำขอ' };

/** Mounted on /api after requireAuth. */
export function auditMiddleware(req: Request, res: Response, next: NextFunction) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) || !req.actorId) return next();
  const t = targetOf(req.method, req.path, req.body);
  if (!t) return next();
  const actorId = req.actorId;
  const body = req.body;
  let sent: any;
  const json = res.json.bind(res);
  res.json = (b: any) => { sent = b; return json(b); };
  (async () => {
    const before = await rowOf(t, t.id).catch(() => undefined);
    res.on('finish', () => {
      if (res.statusCode >= 400) return;
      void (async () => {
        const key = t.by === 'name' ? (typeof body?.name === 'string' && t.kind !== 'DELETE' && !t.noDiff ? body.name.trim() : t.id) : (t.id ?? sent?.id);
        const after = await rowOf(t, key).catch(() => undefined);
        if (isPrivate(before) || isPrivate(after)) return;
        // Comments on a private task stay out too.
        if (t.table === 'project_task' && t.noDiff && isPrivate(after ?? before)) return;
        const row = after ?? before;
        const kind = t.kind ?? 'UPDATE';
        let name = t.name ? t.name : row && t.nameCol ? String(row[t.nameCol] ?? '') : (typeof body?.name === 'string' ? body.name : sent?.name ?? sent?.title ?? null);
        // Personal password-vault entries: not even their name.
        if (t.area === 'vault' && String(row?.scope ?? 'ส่วนตัว') === 'ส่วนตัว') name = 'รายการส่วนตัว';
        const note = typeof body?.reason === 'string' && body.reason.trim() ? `เหตุผล: ${body.reason.trim()}`
          : typeof body?.note === 'string' && body.note.trim() && t.table === 'project_task' ? body.note.trim().slice(0, 300) : null;
        await writeAudit({
          actorId, area: t.area, kind, label: t.label ?? `${KIND_WORD[kind]}${AREA_WORD[t.area] ?? ''}`,
          entityId: row?.id ?? (t.by === 'name' ? null : t.id) ?? null, entityName: name || null,
          changes: t.noDiff ? undefined : diffRows(kind === 'CREATE' ? undefined : before, after),
          note,
        });
      })();
    });
    next();
  })().catch(() => next());
}
