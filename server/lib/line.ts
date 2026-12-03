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
export const webBase = () => (process.env.WEB_BASE_URL ?? 'http://localhost:3000').replace(/\/+$/, '');

export function parseMutedTopics(raw: string | null | undefined): LineTopic[] {
  if (!raw) return [];
  try { const v = JSON.parse(raw); return Array.isArray(v) ? v.filter(isLineTopic) : []; } catch { return []; }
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

/**
 * Called right after a notification row is written. Fire-and-forget: `void sendLineForNotification(...)`.
 * The link opens that notification on the site, which knows where it points (task / project / meeting).
 */
export async function sendLineForNotification(n: { id: string; targetEmployeeId: string; title: string; message: string; category?: string | null }): Promise<void> {
  try {
    if (!lineConfigured()) return;
    const topic = lineTopicOf(n.title, n.category);
    if (!topic) return;
    const [[emp]] = await pool.query<RowDataPacket[]>('SELECT line_user_id, line_muted_topics FROM employee WHERE id = ?', [n.targetEmployeeId]);
    if (!emp?.line_user_id || parseMutedTopics(emp.line_muted_topics).includes(topic)) return;
    const text = `${n.title}\n${n.message}\n\nเปิดดู: ${webBase()}/notifications/${encodeURIComponent(n.id)}`;
    await pushLineText(emp.line_user_id, text);
  } catch (err) {
    console.error('sendLineForNotification failed:', (err as Error).message);
  }
}
