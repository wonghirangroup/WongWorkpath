import type { RowDataPacket } from 'mysql2';
import { pool } from '../db.ts';
import { nowBangkokDateTime } from './datetime.ts';
import type { LineTopic } from './line.ts';

// การ์ด LINE แบบตาราง (ผู้ใช้ 2569-12-08, ตามตัวอย่างการ์ด "หัวข้อ : ค่า"): 1 เรื่อง = 1 การ์ด (ไม่ปัด).
// The rows depend on the topic (the 7 in ตั้งค่า → แจ้งเตือนทาง LINE), and a head/ผู้บริหาร — anyone who isn't doing the
// task themselves — also sees คนทำ + ฝ่าย. Found by the "quoted" name in the message, like the card buttons.
// Nothing found = null → the card falls back to the plain message.

export interface CardRow { label: string; value: string; tone?: 'late' | 'strong' }
export interface CardFacts { headline: string; rows: CardRow[]; note?: { label: string; text: string } }

const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const thaiDate = (iso: unknown): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ''));
  return m ? `${Number(m[3])} ${TH_MONTHS[Number(m[2]) - 1]} ${Number(m[1]) + 543}` : '';
};
const dayDiff = (fromIso: string, toIso: string) => Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000);
const ids = (raw: unknown): string[] => { try { const v = typeof raw === 'string' ? JSON.parse(raw) : raw; return Array.isArray(v) ? v.map(String) : []; } catch { return []; } };

async function people(list: string[]): Promise<RowDataPacket[]> {
  if (!list.length) return [];
  const [rows] = await pool.query<RowDataPacket[]>('SELECT id, name, nickname, division FROM employee WHERE id IN (?)', [list]);
  return rows;
}
const short = (e: RowDataPacket) => String(e.nickname || e.name || '').trim();
export const personLabel = (e: RowDataPacket | undefined) => {
  if (!e) return '';
  const name = String(e.name ?? '').trim(); const nick = String(e.nickname ?? '').trim();
  return nick && nick !== name ? `${name} (${nick})` : name;
};

function statusOf(t: RowDataPacket, today: string): CardRow {
  const due = /^\d{4}-\d{2}-\d{2}/.exec(String(t.due_date ?? ''))?.[0];
  if (t.status === 'done') return { label: 'สถานะ', value: 'เสร็จแล้ว' };
  if (t.status === 'review') return { label: 'สถานะ', value: Number(t.review_stage) >= 2 ? 'รอผู้บริหารอนุมัติ' : 'รอตรวจ' };
  if (due && due < today) return { label: 'สถานะ', value: `ล่าช้า ${dayDiff(due, today)} วัน`, tone: 'late' };
  if (t.ack_status === 'no') return { label: 'สถานะ', value: 'หัวหน้าไม่อนุมัติ', tone: 'late' };
  return { label: 'สถานะ', value: t.status === 'todo' ? 'ยังไม่เริ่ม' : t.review_note ? 'ต้องแก้ไข' : 'กำลังทำ' };
}

async function taskFacts(name: string, topic: LineTopic, targetId: string, sender: string | null, actorId: string | null | undefined): Promise<CardFacts | null> {
  const [[t]] = await pool.query<RowDataPacket[]>(
    `SELECT t.id, t.title, t.status, t.review_stage, t.review_note, t.due_date, t.ack_status, t.assignee_employee_ids, p.code AS p_code, p.title AS p_title
     FROM project_task t LEFT JOIN project p ON p.id = t.project_id
     WHERE t.title = ? AND t.status <> 'cancelled' ORDER BY t.updated_at DESC LIMIT 1`, [name]);
  if (!t) return null;
  const today = nowBangkokDateTime().slice(0, 10);
  const rows: CardRow[] = [];
  if (sender) rows.push({ label: 'จาก', value: sender, tone: 'strong' });
  rows.push({ label: 'โครงการ', value: t.p_code ? `${t.p_code} · ${t.p_title}` : 'งานเดี่ยว' });
  const doers = ids(t.assignee_employee_ids);
  if (!doers.includes(targetId)) {
    const who = await people(doers);
    if (who.length) {
      rows.push({ label: 'คนทำ', value: who.map(short).join(', ') });
      const divs = [...new Set(who.map((e) => String(e.division ?? '').trim()).filter(Boolean))];
      if (divs.length) rows.push({ label: 'ฝ่าย', value: divs.join(', ') });
    }
  }
  const due = thaiDate(t.due_date);
  if (due) rows.push({ label: 'กำหนดส่ง', value: due });
  rows.push(statusOf(t, today));

  let note: CardFacts['note'];
  if (topic === 'sent_back') {
    const [[ev]] = await pool.query<RowDataPacket[]>(
      `SELECT note FROM task_event WHERE task_id = ? AND kind IN ('send_back','reopen','relayed_back','ack_rejected') AND note IS NOT NULL AND note <> '' ORDER BY created_at DESC LIMIT 1`, [t.id]);
    if (ev?.note) note = { label: 'เหตุผล', text: String(ev.note) };
  } else if (topic === 'comment') {
    const [[c]] = await pool.query<RowDataPacket[]>(
      `SELECT content FROM task_comment WHERE task_id = ? ${actorId ? 'AND author_employee_id = ?' : ''} ORDER BY created_at DESC LIMIT 1`, actorId ? [t.id, actorId] : [t.id]);
    if (c?.content) note = { label: 'ข้อความ', text: String(c.content) };
  }
  return { headline: String(t.title), rows, note };
}

/**
 * Which meeting a notification is about. Every round of a นัดประจำ shares one title, so the title
 * alone picked the wrong round (ผู้ใช้ 2569-12-22: เตือนนัดวันที่ 23 แต่การ์ดขึ้นวันที่ 16) — use the
 * notification's own link_id first, and only fall back to the title (next upcoming round first).
 */
export async function meetingIdFor(notificationId: string | null | undefined, name: string): Promise<string | null> {
  if (notificationId) {
    const [[n]] = await pool.query<RowDataPacket[]>("SELECT link_id FROM notification WHERE id = ? AND link_type = 'meeting'", [notificationId]);
    if (n?.link_id) return String(n.link_id);
  }
  const today = nowBangkokDateTime().slice(0, 10);
  const [[m]] = await pool.query<RowDataPacket[]>(
    `SELECT id FROM meeting WHERE title = ?
     ORDER BY (date >= ?) DESC, CASE WHEN date >= ? THEN date END ASC, date DESC, start_time ASC LIMIT 1`, [name, today, today]);
  return m?.id ? String(m.id) : null;
}

async function meetingFacts(name: string, sender: string | null, notificationId?: string | null): Promise<CardFacts | null> {
  const meetingId = await meetingIdFor(notificationId, name);
  if (!meetingId) return null;
  const [[m]] = await pool.query<RowDataPacket[]>(
    `SELECT m.title, m.date, m.start_time, m.end_time, m.location, m.meeting_link, m.attendee_ids, m.created_by, m.status, m.cancellation_reason, p.code AS p_code, p.title AS p_title
     FROM meeting m LEFT JOIN project p ON p.id = m.project_id WHERE m.id = ?`, [meetingId]);
  if (!m) return null;
  const rows: CardRow[] = [];
  const [host] = await people([String(m.created_by ?? '')].filter(Boolean));
  if (host) rows.push({ label: 'คนนัด', value: personLabel(host), tone: 'strong' });
  else if (sender) rows.push({ label: 'จาก', value: sender, tone: 'strong' });
  const time = [String(m.start_time ?? '').slice(0, 5), String(m.end_time ?? '').slice(0, 5)].filter(Boolean).join('–');
  rows.push({ label: 'วันเวลา', value: [thaiDate(m.date), time && `${time} น.`].filter(Boolean).join(' · ') || '-' });
  const place = String(m.location ?? '').trim();
  rows.push({ label: 'สถานที่', value: place || (m.meeting_link ? 'ออนไลน์' : '-') });
  if (m.p_code) rows.push({ label: 'โครงการ', value: `${m.p_code} · ${m.p_title}` });
  rows.push({ label: 'ผู้เข้าร่วม', value: `${ids(m.attendee_ids).length} คน` });
  const note = m.status === 'cancelled' && m.cancellation_reason ? { label: 'เหตุผลที่ยกเลิก', text: String(m.cancellation_reason) } : undefined;
  return { headline: String(m.title), rows, note };
}

async function projectFacts(name: string, sender: string | null): Promise<CardFacts | null> {
  const [[p]] = await pool.query<RowDataPacket[]>('SELECT code, title, owner_employee_ids, end_date FROM project WHERE title = ? ORDER BY updated_at DESC LIMIT 1', [name]);
  if (!p) return null;
  const rows: CardRow[] = [];
  if (sender) rows.push({ label: 'จาก', value: sender, tone: 'strong' });
  rows.push({ label: 'รหัส', value: String(p.code ?? '-') });
  const owners = await people(ids(p.owner_employee_ids));
  if (owners.length) rows.push({ label: 'ผู้รับผิดชอบ', value: owners.map(short).join(', ') });
  const end = thaiDate(p.end_date);
  if (end) rows.push({ label: 'สิ้นสุด', value: end });
  return { headline: String(p.title), rows };
}

export async function cardFactsFor(topic: LineTopic, title: string, message: string, targetId: string, sender: string | null, actorId?: string | null, notificationId?: string | null): Promise<CardFacts | null> {
  const name = /"([^"]{1,200})"/.exec(message)?.[1];
  if (!name || topic === 'announcement' || topic === 'support') return null;
  try {
    if (topic === 'meeting') return await meetingFacts(name, sender, notificationId);
    if (topic === 'project_added' || topic === 'project_approval' || (/โครงการ/.test(title) && !/งาน/.test(title)) || /Phase/.test(title)) return await projectFacts(name, sender);
    return await taskFacts(name, topic, targetId, sender, actorId);
  } catch (err) {
    console.error('cardFactsFor failed:', (err as Error).message);
    return null;
  }
}
