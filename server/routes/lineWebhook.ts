import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import type { RowDataPacket, ResultSetHeader } from 'mysql2';
import { pool } from '../db.ts';
import { replyLineMessages, sendLineForNotification, webLink } from '../lib/line.ts';
import { newId } from '../lib/ids.ts';
import { nowBangkokDateTime } from '../lib/datetime.ts';
import { recomputeAncestorStatuses, taskActionHandler } from './project-tasks.ts';
import { diffRows, writeAudit } from '../lib/auditTrail.ts';

const AUDIT_LABEL: Record<string, string> = { ack: 'รับทราบงาน', pass: 'ตรวจผ่าน', approve: 'อนุมัติงาน', accept: 'รับงาน', start: 'เริ่มทำ' };

// ปุ่มในการ์ด LINE (req 2569-12-03 ข้อ 6) — LINE posts each tap here (Messaging API webhook, signed with the
// channel secret). The tapper = the employee linked to that LINE user id; the step runs through the same
// taskActionHandler as the site, so the same rights apply. After it: a small card with เลิกทำ (15 minutes,
// only while nobody has touched the task since).
// Needs LINE_MESSAGING_CHANNEL_SECRET + webhook URL https://<api>/api/line/webhook (Use webhook = on).

const DONE: Record<string, string> = { ack: 'รับทราบแล้ว', pass: 'ตรวจผ่านแล้ว', approve: 'อนุมัติแล้ว', accept: 'รับงานแล้ว', start: 'เริ่มทำแล้ว' };
const UNDO_MS = 15 * 60 * 1000;

interface Undo { employeeId: string; taskId: string; title: string; done: string; before: RowDataPacket; afterUpdatedAt: string; eventIds: string[]; notifIds: string[]; expires: number }
// In memory on purpose: เลิกทำ is a short "oops" window — after a restart the site is the place to fix things.
const undos = new Map<string, Undo>();

export function verifyLineSignature(raw: Buffer, signature: string | undefined): boolean {
  const secret = process.env.LINE_MESSAGING_CHANNEL_SECRET;
  if (!secret || !signature) return false;
  const mac = crypto.createHmac('sha256', secret).update(raw).digest();
  const given = Buffer.from(signature, 'base64');
  return given.length === mac.length && crypto.timingSafeEqual(given, mac);
}

export async function lineWebhook(req: Request, res: Response) {
  const raw = req.body;
  if (!Buffer.isBuffer(raw) || !verifyLineSignature(raw, req.get('x-line-signature'))) return res.status(401).json({ message: 'invalid signature' });
  res.status(200).json({});
  let payload: { events?: { type?: string; replyToken?: string; source?: { userId?: string }; postback?: { data?: string } }[] };
  try { payload = JSON.parse(raw.toString('utf8')); } catch { return; }
  for (const ev of payload.events ?? []) {
    if (ev.type !== 'postback' || !ev.source?.userId || !ev.replyToken) continue;
    const replyToken = ev.replyToken;
    handlePostback(ev.source.userId, String(ev.postback?.data ?? ''), replyToken)
      .catch((err) => {
        console.error('LINE postback failed:', (err as Error).message);
        // Never leave the person with a silent button.
        void replyLineMessages(replyToken, [text('ทำรายการไม่สำเร็จ กรุณาลองใหม่ หรือเปิดงานในเว็บ')]).catch(() => {});
      });
  }
}

const text = (t: string) => ({ type: 'text', text: t.slice(0, 4900) });
const taskLink = (id: string) => webLink(`/tasks?task=${encodeURIComponent(id)}`);

async function handlePostback(lineUserId: string, data: string, replyToken: string) {
  const [[emp]] = await pool.query<RowDataPacket[]>(
    'SELECT e.id FROM employee e JOIN login l ON l.employee_id = e.id WHERE e.line_user_id = ? AND l.is_active = 1', [lineUserId]);
  if (!emp) {
    await replyLineMessages(replyToken, [text('บัญชี LINE นี้ยังไม่ได้เชื่อมกับ Workpath · เชื่อมได้ที่ ตั้งค่า → แจ้งเตือนทาง LINE')]);
    return;
  }
  const q = new URLSearchParams(data);
  const undo = q.get('u');
  if (undo) return undoAction(emp.id, undo, replyToken);
  const action = q.get('a') ?? '';
  const taskId = q.get('t') ?? '';
  if (!DONE[action] || !taskId) return;
  await doAction(emp.id, action, taskId, replyToken);
}

/** Runs the site's own action route for this person and captures its answer. */
function runAction(actorId: string, taskId: string, action: string): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const fake = {
      statusCode: 200,
      status(code: number) { this.statusCode = code; return this; },
      json(body: unknown) { resolve({ status: this.statusCode, body }); return this; },
    };
    taskActionHandler({ params: { id: taskId }, body: { action }, actorId } as unknown as Request, fake as unknown as Response).catch(reject);
  });
}

async function newIds(sql: string, args: unknown[]): Promise<string[]> {
  const [rows] = await pool.query<RowDataPacket[]>(sql, args);
  return rows.map((r) => String(r.id));
}

async function doAction(me: string, action: string, taskId: string, replyToken: string) {
  const [[before]] = await pool.query<RowDataPacket[]>('SELECT * FROM project_task WHERE id = ?', [taskId]);
  if (!before) { await replyLineMessages(replyToken, [text('ไม่พบงานนี้')]); return; }
  const quoted = `%"${String(before.title).replace(/[\\%_]/g, (c) => `\\${c}`)}"%`;
  const since = nowBangkokDateTime();
  const evSql = 'SELECT id FROM task_event WHERE task_id = ?';
  const nfSql = 'SELECT id FROM notification WHERE created_at >= ? AND message LIKE ?';
  const evBefore = new Set(await newIds(evSql, [taskId]));
  const nfBefore = new Set(await newIds(nfSql, [since, quoted]));

  const out = await runAction(me, taskId, action);
  if (out.status >= 400) {
    await replyLineMessages(replyToken, [{
      type: 'flex', altText: `ทำไม่ได้: ${out.body?.message ?? ''}`.slice(0, 390),
      contents: { type: 'bubble', size: 'kilo', body: { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: '16px', contents: [
        { type: 'text', text: 'ทำไม่ได้', weight: 'bold', color: '#9E3A4B', size: 'md' },
        { type: 'text', text: String(out.body?.message ?? 'เกิดข้อผิดพลาด'), size: 'sm', color: '#5B6B86', wrap: true },
      ] }, footer: { type: 'box', layout: 'vertical', paddingAll: '12px', paddingTop: '0px', contents: [
        { type: 'button', style: 'link', height: 'sm', action: { type: 'uri', label: 'เปิดงานในเว็บ', uri: taskLink(taskId) } },
      ] } },
    }]);
    return;
  }
  const t = out.body;
  await followUpNotifications(me, action, t);
  const [[afterRow]] = await pool.query<RowDataPacket[]>('SELECT * FROM project_task WHERE id = ?', [taskId]);
  if (before.visibility !== 'private') {
    await writeAudit({ actorId: me, area: 'task', kind: 'UPDATE', label: `${AUDIT_LABEL[action]} (ผ่าน LINE)`, entityId: taskId, entityName: String(before.title), changes: diffRows(before, afterRow) });
  }

  const token = crypto.randomBytes(12).toString('hex');
  const [[after]] = await pool.query<RowDataPacket[]>('SELECT updated_at FROM project_task WHERE id = ?', [taskId]);
  undos.set(token, {
    employeeId: me, taskId, title: String(before.title), done: DONE[action], before,
    afterUpdatedAt: String(after?.updated_at ?? ''),
    eventIds: (await newIds(evSql, [taskId])).filter((x) => !evBefore.has(x)),
    notifIds: (await newIds(nfSql, [since, quoted])).filter((x) => !nfBefore.has(x)),
    expires: Date.now() + UNDO_MS,
  });
  for (const [k, u] of undos) if (u.expires < Date.now()) undos.delete(k);

  const done = action === 'pass' && t.status === 'review' ? 'ตรวจผ่านแล้ว · ส่งต่อผู้บริหาร' : action === 'pass' && t.status === 'todo' ? 'ตรวจผ่านแล้ว · ส่งต่อแผนกถัดไป' : DONE[action];
  await replyLineMessages(replyToken, [{
    type: 'flex', altText: `${done}: "${before.title}"`.slice(0, 390),
    contents: { type: 'bubble', size: 'kilo',
      body: { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: '16px', backgroundColor: '#E9F7F1', contents: [
        { type: 'text', text: `✓ ${done}`, weight: 'bold', color: '#0B5E45', size: 'md' },
        { type: 'text', text: String(before.title), size: 'sm', color: '#0B1B36', wrap: true, maxLines: 3 },
        { type: 'text', text: 'กดพลาด? เลิกทำได้ภายใน 15 นาที', size: 'xxs', color: '#5B6B86', margin: 'md' },
      ] },
      footer: { type: 'box', layout: 'horizontal', spacing: 'sm', paddingAll: '12px', contents: [
        { type: 'button', style: 'secondary', color: '#EEF1F5', height: 'sm', action: { type: 'postback', label: 'เลิกทำ', data: `u=${token}` } },
        { type: 'button', style: 'link', height: 'sm', action: { type: 'uri', label: 'เปิดดูงาน', uri: taskLink(taskId) } },
      ] } },
  }]);
}

// On the site these come from the browser after the step (AppDataContext.handleTaskAction) — a tap in LINE has no
// browser, so the server sends the same ones here.
async function followUpNotifications(me: string, action: string, t: any) {
  const [[p]] = t.projectId ? await pool.query<RowDataPacket[]>('SELECT title FROM project WHERE id = ?', [t.projectId]) : [[undefined]];
  const inProject = p?.title ? ` ในโครงการ ${p.title}` : '';
  const send = async (targets: string[], title: string, message: string, type: string) => {
    const now = nowBangkokDateTime();
    for (const target of new Set(targets.filter((x) => x && x !== me))) {
      const id = newId('notif');
      await pool.query(
        `INSERT INTO notification (id, target_employee_id, title, message, type, category, link_type, link_id, is_read, created_at)
         VALUES (?, ?, ?, ?, ?, 'review', ?, ?, FALSE, ?)`,
        [id, target, title, message, type, t.projectId ? 'project' : null, t.projectId ?? null, now]);
      void sendLineForNotification({ id, targetEmployeeId: target, title, message, category: 'review', actorId: me });
    }
  };
  if (action === 'pass' && t.status === 'review' && t.reviewStage === 2) {
    let approvers: string[] = t.fromExecutiveId ? [t.fromExecutiveId] : [];
    if (!approvers.length) {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT e.id FROM employee e JOIN login l ON l.employee_id = e.id WHERE e.account_type = 'executive' AND l.is_active = 1`);
      approvers = rows.map((r) => String(r.id));
    }
    await send(approvers, 'มีงานรออนุมัติ', `งานสำคัญ "${t.title}"${inProject} รอคุณอนุมัติ`, 'warning');
  }
  if (t.status === 'done' && (action === 'pass' || action === 'approve')) {
    await send(t.assigneeEmployeeIds ?? [], 'งานของคุณผ่านการตรวจแล้ว', `งาน "${t.title}"${inProject} ผ่านการตรวจเรียบร้อย`, 'success');
  }
}

async function undoAction(me: string, token: string, replyToken: string) {
  const u = undos.get(token);
  const refuse = (why: string) => replyLineMessages(replyToken, [text(`เลิกทำไม่ได้ · ${why} · แก้ไขในเว็บได้`)]);
  if (!u || u.employeeId !== me) { await refuse('เกิน 15 นาทีแล้ว'); return; }
  if (u.expires < Date.now()) { undos.delete(token); await refuse('เกิน 15 นาทีแล้ว'); return; }
  const cols = Object.keys(u.before).filter((c) => c !== 'id');
  const [r] = await pool.query<ResultSetHeader>(
    `UPDATE project_task SET ${cols.map((c) => `\`${c}\` = ?`).join(', ')} WHERE id = ? AND updated_at = ?`,
    [...cols.map((c) => u.before[c]), u.taskId, u.afterUpdatedAt]);
  undos.delete(token);
  if (!r.affectedRows) { await refuse('มีคนทำขั้นต่อไปกับงานนี้แล้ว'); return; }
  if (u.eventIds.length) await pool.query('DELETE FROM task_event WHERE id IN (?)', [u.eventIds]);
  if (u.notifIds.length) await pool.query('DELETE FROM notification WHERE id IN (?)', [u.notifIds]);
  if (u.before.parent_task_id) await recomputeAncestorStatuses(String(u.before.parent_task_id));
  if (u.before.visibility !== 'private') {
    await writeAudit({ actorId: me, area: 'task', kind: 'UPDATE', label: `เลิกทำ ${u.done} (ผ่าน LINE)`, entityId: u.taskId, entityName: u.title });
  }
  await replyLineMessages(replyToken, [text(`เลิกทำแล้ว · "${u.title}" กลับไปเหมือนก่อนกด`)]);
}
