import type { RowDataPacket } from 'mysql2';
import { pool } from '../db.ts';

// แจ้งเตือนผ่าน LINE (3 ธ.ค. 2569) — the same notifications the site shows, pushed to the person's LINE when they
// linked it (Settings → การแจ้งเตือน) and haven't switched that topic off. Messaging API + LINE Login sit under the
// same provider, so the user id LINE Login gives us is the one the bot pushes to.
// Never blocks or breaks the request that created the notification: every failure is logged and swallowed.

// Topics the user picked (ผู้ใช้เลือก 3 ธ.ค.). "มีคนส่งงาน" = to_review seen from the reviewer's side.
export const LINE_TOPICS = ['new_task', 'sent_back', 'to_review', 'approved', 'meeting', 'deadline', 'comment'] as const;
export type LineTopic = (typeof LINE_TOPICS)[number];
export const isLineTopic = (v: unknown): v is LineTopic => typeof v === 'string' && (LINE_TOPICS as readonly string[]).includes(v);

// Which notification is which topic — by its title (all titles are written by this codebase), then by category.
// Anything not listed stays web-only.
const BY_TITLE: Record<string, LineTopic> = {
  'ได้รับมอบหมายงานใหม่': 'new_task', 'คุณได้รับงาน': 'new_task', 'คุณได้รับงานย่อย': 'new_task', 'มีงานส่งต่อมาที่ฝ่ายของคุณ': 'new_task',
  'งานของคุณถูกตีกลับ': 'sent_back', 'งานถูกส่งกลับจากฝ่ายถัดไป': 'sent_back',
  'มีงานรอตรวจ': 'to_review', 'มีงานรออนุมัติ': 'to_review',
  'งานของคุณผ่านการตรวจแล้ว': 'approved', 'งานของคุณผ่านแล้ว': 'approved', 'โครงการได้รับอนุมัติแล้ว': 'approved',
  'อนุมัติเลื่อนกำหนดส่งแล้ว': 'approved', 'คำขอของคุณได้รับการอนุมัติแล้ว': 'approved',
  'มีความคิดเห็นใหม่': 'comment',
};
export function lineTopicOf(title: string, category: string | null | undefined): LineTopic | null {
  return BY_TITLE[title.trim()] ?? (category === 'meeting' ? 'meeting' : category === 'deadline' ? 'deadline' : null);
}

export const lineConfigured = () => !!process.env.LINE_MESSAGING_ACCESS_TOKEN;

/**
 * Checks a LINE ID token (from LINE Login or the LIFF app — both live in the LINE Login channel) with LINE itself:
 * signature, audience (our channel) and expiry. Returns the LINE user id, or null for anything not genuine.
 */
export async function verifyLineIdToken(idToken: string): Promise<string | null> {
  const clientId = process.env.LINE_LOGIN_CHANNEL_ID;
  if (!clientId || !idToken) return null;
  try {
    const res = await fetch('https://api.line.me/oauth2/v2.1/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ id_token: idToken, client_id: clientId }),
    });
    const j = await res.json().catch(() => ({}));
    return res.ok && typeof j.sub === 'string' && j.sub ? j.sub : null;
  } catch {
    return null;
  }
}
export const webBase = () => (process.env.WEB_BASE_URL ?? 'http://localhost:3000').replace(/\/+$/, '');

export function parseMutedTopics(raw: string | null | undefined): LineTopic[] {
  if (!raw) return [];
  try { const v = JSON.parse(raw); return Array.isArray(v) ? v.filter(isLineTopic) : []; } catch { return []; }
}

// ── Flex card (ผู้ใช้ขอ 3 ธ.ค.: แบบการ์ดหัวสี + ปุ่มเปิดดู, สีตามโลโก้ SYNCZAG, ต่างกันตามความสำคัญ) ──
// Red/orange = act now · logo blue = waiting on you / new work · logo teal = good news · slate = FYI.
// All header colours keep white text readable (contrast ≥ 4.5:1 at this size and weight).
const STYLE: Record<LineTopic, { color: string; header: string; button: string }> = {
  deadline: { color: '#D9480F', header: 'ใกล้ครบกำหนดส่ง', button: 'เปิดดูงาน' },
  sent_back: { color: '#C2410C', header: 'งานถูกส่งกลับให้แก้ไข', button: 'เปิดดู / แก้ไข' },
  to_review: { color: '#0066FF', header: 'มีงานรอคุณตรวจ', button: 'เปิดดู / ตรวจงาน' },
  new_task: { color: '#0041B8', header: 'ได้รับงานใหม่', button: 'เปิดดูงาน' },
  meeting: { color: '#0E7490', header: 'นัดประชุม', button: 'ดูนัดประชุม' },
  approved: { color: '#00796B', header: 'ได้รับอนุมัติแล้ว', button: 'เปิดดู' },
  comment: { color: '#475569', header: 'ความคิดเห็นใหม่', button: 'อ่านความคิดเห็น' },
};
// A few titles say something more precise than their topic's default header.
const HEADER_BY_TITLE: Record<string, [string, string?]> = {
  'งานเลยกำหนดส่งแล้ว': ['เลยกำหนดส่งแล้ว', '#C92A2A'],
  'มีงานรออนุมัติ': ['มีงานรอคุณอนุมัติ'],
  'บันทึกการประชุม': ['บันทึกการประชุม'],
  'การประชุมถูกยกเลิก': ['การประชุมถูกยกเลิก'],
  'โครงการได้รับอนุมัติแล้ว': ['โครงการได้รับอนุมัติแล้ว'],
  'งานของคุณผ่านการตรวจแล้ว': ['งานผ่านการตรวจแล้ว'],
  'มีงานส่งต่อมาที่ฝ่ายของคุณ': ['มีงานส่งต่อมาที่ฝ่ายคุณ'],
};

/**
 * The card: coloured header with the topic · who sent it in bold (ผู้ใช้ขอ 3 ธ.ค. เหมือนตัวอย่าง "ศิริพร (เหมียว)")
 * — or, for system reminders with no sender, the task/meeting name · the detail · one button.
 */
export function buildNotificationFlex(topic: LineTopic, title: string, message: string, url: string, sender?: string | null) {
  const [header, override] = HEADER_BY_TITLE[title.trim()] ?? [STYLE[topic].header];
  const color = override ?? STYLE[topic].color;
  // The thing it's about — the first "quoted" name in the message (งาน "…", การประชุม "…"), else the title.
  const quoted = /"([^"]{1,120})"/.exec(message)?.[1];
  const headline = sender || quoted || title;
  const detail = message;
  return {
    type: 'flex',
    altText: `${header}: ${quoted ? `"${quoted}"` : message}`.slice(0, 390),
    contents: {
      type: 'bubble',
      size: 'kilo',
      header: { type: 'box', layout: 'vertical', backgroundColor: color, paddingAll: '14px', paddingStart: '18px',
        contents: [{ type: 'text', text: header, color: '#FFFFFF', weight: 'bold', size: 'md', wrap: true }] },
      body: { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: '18px', contents: [
        { type: 'text', text: headline, weight: 'bold', size: 'lg', color: '#0B1B36', wrap: true, maxLines: 3 },
        { type: 'text', text: detail, size: 'sm', color: '#5B6B86', wrap: true, maxLines: 6 },
        { type: 'text', text: 'SYNCZAG · Wong Workpath', size: 'xxs', color: '#8A97AD', margin: 'lg' },
      ] },
      footer: { type: 'box', layout: 'vertical', paddingAll: '14px', paddingTop: '0px', contents: [
        { type: 'button', style: 'primary', color, height: 'md', action: { type: 'uri', label: STYLE[topic].button, uri: url } },
      ] },
    },
  };
}

/** Push messages (text or flex) to a LINE user id. Returns whether LINE accepted them. */
export async function pushLineMessages(lineUserId: string, messages: unknown[]): Promise<boolean> {
  const token = process.env.LINE_MESSAGING_ACCESS_TOKEN;
  if (!token) return false;
  try {
    const res = await fetch('https://api.line.me/v2/bot/message/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ to: lineUserId, messages: messages.slice(0, 5) }),
    });
    if (!res.ok) console.error('LINE push failed:', res.status, (await res.text().catch(() => '')).slice(0, 300));
    return res.ok;
  } catch (err) {
    console.error('LINE push error:', (err as Error).message);
    return false;
  }
}

/** Push one plain-text message to a LINE user id. Returns whether LINE accepted it. */
export async function pushLineText(lineUserId: string, text: string): Promise<boolean> {
  const token = process.env.LINE_MESSAGING_ACCESS_TOKEN;
  if (!token) return false;
  try {
    const res = await fetch('https://api.line.me/v2/bot/message/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ to: lineUserId, messages: [{ type: 'text', text: text.slice(0, 4900) }] }),
    });
    if (!res.ok) console.error('LINE push failed:', res.status, (await res.text().catch(() => '')).slice(0, 200));
    return res.ok;
  } catch (err) {
    console.error('LINE push error:', (err as Error).message);
    return false;
  }
}

// The card's button: through the LIFF app (signs in automatically inside LINE — same app as the rich menu), then
// /notifications/<id>?go=1, which marks it read and jumps straight to that task / project / meeting
// (ผู้ใช้ขอ 3 ธ.ค.). The LIFF id isn't a secret — it's in every rich-menu link. LINE_LIFF_ID=off → plain web link.
const LIFF_ID = process.env.LINE_LIFF_ID ?? '2012959175-JJGhiVzA';
export function notificationLink(id: string): string {
  const path = `/notifications/${encodeURIComponent(id)}?go=1`;
  return LIFF_ID && LIFF_ID !== 'off'
    ? `https://liff.line.me/${LIFF_ID}?to=${encodeURIComponent(path)}`
    : `${webBase()}${path}`;
}

/** "ชื่อ (ชื่อเล่น)" of whoever caused the notification — none when it's the system or the person themself. */
async function senderName(actorId: string | null | undefined, targetId: string): Promise<string | null> {
  if (!actorId || actorId === targetId) return null;
  const [[a]] = await pool.query<RowDataPacket[]>('SELECT name, nickname FROM employee WHERE id = ?', [actorId]);
  const name = String(a?.name ?? '').trim();
  const nick = String(a?.nickname ?? '').trim();
  if (!name) return null;
  return nick && nick !== name ? `${name} (${nick})` : name;
}

/**
 * Called right after a notification row is written. Fire-and-forget: `void sendLineForNotification(...)`.
 * The link opens that notification on the site, which knows where it points (task / project / meeting).
 */
export async function sendLineForNotification(n: { id: string; targetEmployeeId: string; title: string; message: string; category?: string | null; actorId?: string | null }): Promise<void> {
  try {
    if (!lineConfigured()) return;
    const topic = lineTopicOf(n.title, n.category);
    if (!topic) return;
    const [[emp]] = await pool.query<RowDataPacket[]>('SELECT line_user_id, line_muted_topics FROM employee WHERE id = ?', [n.targetEmployeeId]);
    if (!emp?.line_user_id || parseMutedTopics(emp.line_muted_topics).includes(topic)) return;
    const url = notificationLink(n.id);
    await pushLineMessages(emp.line_user_id, [buildNotificationFlex(topic, n.title, n.message, url, await senderName(n.actorId, n.targetEmployeeId))]);
  } catch (err) {
    console.error('sendLineForNotification failed:', (err as Error).message);
  }
}
