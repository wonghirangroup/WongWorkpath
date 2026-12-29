import type { RowDataPacket } from 'mysql2';
import { pool, notifyAllowed } from '../db.ts';
import { cardFactsFor, meetingIdFor, type CardFacts } from './lineCard.ts';

// แจ้งเตือนผ่าน LINE (3 ธ.ค. 2569) — the same notifications the site shows, pushed to the person's LINE when they
// linked it (Settings → การแจ้งเตือน) and haven't switched that topic off. Messaging API + LINE Login sit under the
// same provider, so the user id LINE Login gives us is the one the bot pushes to.
// Never blocks or breaks the request that created the notification: every failure is logged and swallowed.

// Topics the user picked (ผู้ใช้เลือก 3 ธ.ค.). "มีคนส่งงาน" = to_review seen from the reviewer's side.
export const LINE_TOPICS = ['new_task', 'sent_back', 'to_review', 'approved', 'meeting', 'deadline', 'comment', 'project_added', 'project_approval', 'announcement', 'support', 'task_update'] as const;
export type LineTopic = (typeof LINE_TOPICS)[number];
export const isLineTopic = (v: unknown): v is LineTopic => typeof v === 'string' && (LINE_TOPICS as readonly string[]).includes(v);

// 15 ธ.ค.: titles added to LINE after the check — [topic, card header (the title itself unless given)].
const EXTRA: Record<string, [LineTopic, string?]> = {
  // ผลที่ไม่ผ่าน → ส่งกลับ (ส้ม)
  'โครงการถูกตีกลับ': ['sent_back'], 'ไม่อนุมัติเลื่อนกำหนดส่ง': ['sent_back'], 'ไม่อนุมัติคืนงาน': ['sent_back'],
  'คำขอของคุณไม่ได้รับการอนุมัติ': ['sent_back'], 'ยังไม่อนุมัติปิดโครงการ': ['sent_back'], 'ไม่อนุมัติเปิดโครงการอีกครั้ง': ['sent_back'],
  // ผ่าน / เรียบร้อย (เขียว)
  'อนุมัติปิดโครงการแล้ว': ['approved'], 'อนุมัติเปิดโครงการอีกครั้ง': ['approved'], 'ปิดโครงการแล้ว': ['approved'],
  'เปิดโครงการอีกครั้ง': ['approved'], 'โครงการเริ่มแล้ว': ['approved'], 'หัวหน้ารับทราบงานแล้ว': ['approved'],
  'ผู้บริหารรับทราบงานแล้ว': ['approved'], 'หัวหน้ารับงานแล้ว': ['approved'], 'งานถูกกู้คืน': ['approved'],
  // รอคุณตัดสินใจ (น้ำเงิน)
  'มีคำขอเลื่อนกำหนดส่ง': ['to_review', 'มีคำขอเลื่อนกำหนดส่ง'], 'มีคำขอคืนงาน': ['to_review'], 'มีคำขอแก้ไขรออนุมัติ': ['to_review'],
  'มีคำขอลบรออนุมัติ': ['to_review'], 'มีคำขอเปลี่ยนชื่อรออนุมัติ': ['to_review'],
  // งาน/โครงการของคุณมีการเปลี่ยนแปลง (หัวข้อใหม่)
  'งานถูกลบ': ['task_update'], 'โครงการถูกลบ': ['task_update'], 'งานถูกโอนให้คนอื่น': ['task_update'], 'มีการแก้ไข': ['task_update'], 'มีการลบ': ['task_update'],
  'งานของคุณเป็นงานสำคัญ': ['task_update'], 'งานติดปัญหา': ['task_update'], 'กำหนดส่งงานเปลี่ยน': ['task_update'], 'มีงานใหม่ในโครงการ': ['task_update', 'มีงานใหม่ในโครงการของคุณ'], 'มีงานใหม่ที่คุณเป็นผู้ตรวจ': ['to_review', 'มีงานใหม่ที่คุณต้องตรวจ'], 'มีหัวข้อโฟลเดอร์ใหม่ในโครงการ': ['task_update', 'มีหัวข้อโฟลเดอร์ใหม่ในโครงการ'],
  // นัดประชุม (ตามหมวด meeting อยู่แล้ว · ใส่ไว้ให้หัวการ์ดตรงเรื่อง)
  'นัดประชุมมีการเปลี่ยนแปลง': ['meeting'], 'คุณถูกเอาออกจากนัดประชุม': ['meeting'],
  'คุณเป็นผู้นัดประชุม': ['meeting'], 'นัดประชุมเปลี่ยนผู้นัด': ['meeting'],
};

// Which notification is which topic — by its title (all titles are written by this codebase), then by category.
// Anything not listed stays web-only.
const BY_TITLE: Record<string, LineTopic> = {
  'ได้รับมอบหมายงานใหม่': 'new_task', 'งานประจำรอบใหม่': 'new_task', 'คุณได้รับงาน': 'new_task', 'คุณได้รับงานย่อย': 'new_task', 'มีงานส่งต่อมาที่ฝ่ายของคุณ': 'new_task',
  'งานของคุณถูกตีกลับ': 'sent_back', 'งานถูกส่งกลับจากฝ่ายถัดไป': 'sent_back',
  'มีงานรอตรวจ': 'to_review', 'มีงานรออนุมัติก่อนเริ่ม': 'to_review', 'งานได้รับอนุมัติให้เริ่มแล้ว': 'approved', 'ผู้บริหารไม่อนุมัติงาน': 'sent_back', 'ผู้ส่งดึงงานคืน': 'to_review', 'มีคำขอย้ายงานเข้าโครงการ': 'to_review', 'ย้ายงานเข้าโครงการแล้ว': 'approved', 'ไม่อนุมัติย้ายงานเข้าโครงการ': 'sent_back', 'มีงานรออนุมัติ': 'to_review', 'มีงานใหม่รอคุณรับทราบ': 'to_review', 'มีงานขอรับทราบอีกครั้ง': 'to_review',
  'หัวหน้าไม่อนุมัติงาน': 'sent_back', 'หัวหน้าเปลี่ยนเป็นอนุมัติแล้ว': 'approved', 'ผู้บริหารเปลี่ยนเป็นอนุมัติแล้ว': 'approved',
  'งานของคุณผ่านการตรวจแล้ว': 'approved', 'งานของคุณผ่านแล้ว': 'approved', 'โครงการได้รับอนุมัติแล้ว': 'approved',
  'อนุมัติเลื่อนกำหนดส่งแล้ว': 'approved', 'คำขอของคุณได้รับการอนุมัติแล้ว': 'approved',
  'มีความคิดเห็นใหม่': 'comment',
  'คุณถูกกล่าวถึงในความคิดเห็น': 'comment',
  // โครงการ (ผู้ใช้ขอ 8 ธ.ค.): ถูกเพิ่มเข้าทีม/เป็นผู้รับผิดชอบหลัก · ผู้บริหาร: โครงการรออนุมัติ / ขอปิด / ขอเปิดอีกครั้ง
  'คุณถูกเพิ่มเข้าโครงการ': 'project_added', 'คุณถูกตั้งเป็นผู้รับผิดชอบหลัก': 'project_added',
  'คุณถูกตั้งเป็นผู้ตรวจงานของโครงการ': 'project_added', 'คุณถูกตั้งเป็นผู้แทนผู้บริหาร': 'project_added',
  // ประกาศ / ข้อความถึงแอดมิน (065)
  'ประกาศจากแอดมิน': 'announcement', 'ประกาศวันหยุด': 'announcement', 'ใกล้ถึงวันหยุด': 'announcement', 'มีข้อความถึงแอดมิน': 'support', 'แอดมินตอบข้อความของคุณแล้ว': 'support',
  'มีโครงการรออนุมัติ': 'project_approval', 'มีคำขอปิดโครงการ': 'project_approval', 'มีคำขอเปิดโครงการอีกครั้ง': 'project_approval',
  // ตรวจแจ้งเตือนครบทุกเรื่อง (ผู้ใช้ 15 ธ.ค.): titles that used to stay web-only now reach LINE too.
  ...Object.fromEntries(Object.entries(EXTRA).map(([t, [topic]]) => [t, topic])),
};
export function lineTopicOf(title: string, category: string | null | undefined): LineTopic | null {
  const t = title.trim();
  if (/^(ปิด|เริ่ม) Phase \d+ แล้ว$/.test(t)) return 'task_update';
  return BY_TITLE[t] ?? (category === 'meeting' ? 'meeting' : category === 'deadline' ? 'deadline' : null);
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
  deadline: { color: '#D9480F', header: 'ใกล้ครบกำหนดส่ง', button: 'ดูรายละเอียด' },
  sent_back: { color: '#C2410C', header: 'งานถูกส่งกลับให้แก้ไข', button: 'ดูรายละเอียด' },
  to_review: { color: '#0066FF', header: 'มีงานรอคุณตรวจ', button: 'ดูรายละเอียด' },
  new_task: { color: '#0041B8', header: 'ได้รับงานใหม่', button: 'ดูรายละเอียด' },
  meeting: { color: '#0E7490', header: 'นัดประชุม', button: 'ดูรายละเอียด' },
  approved: { color: '#00796B', header: 'ได้รับอนุมัติแล้ว', button: 'ดูรายละเอียด' },
  comment: { color: '#475569', header: 'ความคิดเห็นใหม่', button: 'ดูรายละเอียด' },
  project_added: { color: '#0041B8', header: 'คุณถูกเพิ่มเข้าโครงการ', button: 'ดูรายละเอียด' },
  project_approval: { color: '#0066FF', header: 'มีโครงการรอคุณอนุมัติ', button: 'ดูรายละเอียด' },
  announcement: { color: '#0E7490', header: 'ประกาศจากแอดมิน', button: 'ดูรายละเอียด' },
  support: { color: '#475569', header: 'ข้อความถึงแอดมิน', button: 'ดูรายละเอียด' },
  task_update: { color: '#334155', header: 'งานของคุณมีการเปลี่ยนแปลง', button: 'ดูรายละเอียด' },
};
// A few titles say something more precise than their topic's default header.
const HEADER_BY_TITLE: Record<string, [string, string?]> = {
  'งานเลยกำหนดส่งแล้ว': ['เลยกำหนดส่งแล้ว', '#C92A2A'],
  'มีงานรออนุมัติ': ['มีงานรอคุณอนุมัติ'],
  'มีงานใหม่รอคุณรับทราบ': ['มีงานรอคุณรับทราบ'], 'มีงานขอรับทราบอีกครั้ง': ['มีงานขอรับทราบอีกครั้ง'], 'มีงานรออนุมัติก่อนเริ่ม': ['มีงานรอคุณอนุมัติก่อนเริ่ม'],
  'ผู้ส่งดึงงานคืน': ['ผู้ส่งดึงงานคืนไปแก้ไข'],
  'ย้ายงานเข้าโครงการแล้ว': ['ย้ายงานเข้าโครงการแล้ว'], 'ไม่อนุมัติย้ายงานเข้าโครงการ': ['ไม่อนุมัติย้ายงานเข้าโครงการ'], 'งานของคุณผ่านแล้ว': ['งานผ่านแล้ว · ส่งต่อฝ่ายถัดไป'], 'คำขอของคุณได้รับการอนุมัติแล้ว': ['คำขอของคุณได้รับการอนุมัติแล้ว'], 'อนุมัติเลื่อนกำหนดส่งแล้ว': ['อนุมัติเลื่อนกำหนดส่งแล้ว'], 'มีคำขอย้ายงานเข้าโครงการ': ['มีคำขอย้ายงานเข้าโครงการ'], 'โครงการใกล้สิ้นสุด': ['โครงการใกล้สิ้นสุด'],
  'บันทึกการประชุม': ['บันทึกการประชุม'],
  'คุณถูกกล่าวถึงในความคิดเห็น': ['คุณถูกกล่าวถึงในความคิดเห็น'],
  'การประชุมถูกยกเลิก': ['การประชุมถูกยกเลิก'],
  'โครงการได้รับอนุมัติแล้ว': ['โครงการได้รับอนุมัติแล้ว'],
  'งานของคุณผ่านการตรวจแล้ว': ['งานผ่านการตรวจแล้ว'],
  'มีงานส่งต่อมาที่ฝ่ายของคุณ': ['มีงานส่งต่อมาที่ฝ่ายคุณ'],
  'คุณถูกตั้งเป็นผู้รับผิดชอบหลัก': ['คุณเป็นผู้รับผิดชอบหลักโครงการ'],
  'คุณถูกตั้งเป็นผู้ตรวจงานของโครงการ': ['คุณเป็นผู้ตรวจงานของโครงการ'],
  'คุณถูกตั้งเป็นผู้แทนผู้บริหาร': ['คุณเป็นผู้แทนผู้บริหารในโครงการ'],
  'มีคำขอปิดโครงการ': ['มีคำขอปิดโครงการ'],
  'แอดมินตอบข้อความของคุณแล้ว': ['แอดมินตอบกลับแล้ว'],
  'มีคำขอเปิดโครงการอีกครั้ง': ['มีคำขอเปิดโครงการอีกครั้ง'],
  // วันหยุด = แดงแบบวันหยุดในปฏิทิน (ผู้ใช้ 14 ธ.ค. 2569)
  'ประกาศวันหยุด': ['ประกาศวันหยุด', '#DC2626'],
  'ใกล้ถึงวันหยุด': ['ใกล้ถึงวันหยุด', '#DC2626'],
};

/**
 * The card: coloured header with the topic · who sent it in bold (ผู้ใช้ขอ 3 ธ.ค. เหมือนตัวอย่าง "ศิริพร (เหมียว)")
 * — or, for system reminders with no sender, the task/meeting name · the detail · one button.
 */
export function buildNotificationFlex(topic: LineTopic, title: string, message: string, url: string, sender?: string | null, buttons?: CardButton[], facts?: CardFacts | null) {
  const t = title.trim();
  const [header, override] = HEADER_BY_TITLE[t] ?? (EXTRA[t] ? [EXTRA[t][1] ?? t] : /^(ปิด|เริ่ม) Phase/.test(t) ? [t] : [STYLE[topic].header]);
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
      body: facts ? factsBody(facts) : { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: '18px', contents: [
        { type: 'text', text: headline, weight: 'bold', size: 'lg', color: '#0B1B36', wrap: true, maxLines: 3 },
        { type: 'text', text: detail, size: 'sm', color: '#5B6B86', wrap: true, maxLines: 6 },
        { type: 'text', text: 'SYNCZAG · Wong Workpath', size: 'xxs', color: '#8A97AD', margin: 'lg' },
      ] },
      footer: { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: '14px', paddingTop: '0px', contents: buttons?.length
        ? buttons.map((b) => ({
          type: 'button', height: b.kind === 'link' ? 'sm' : 'md',
          ...(b.kind === 'act' ? { style: 'primary', color } : b.kind === 'web' ? { style: 'secondary', color: '#EEF1F5' } : { style: 'link', color }),
          action: b.data ? { type: 'postback', label: b.label, data: b.data } : { type: 'uri', label: b.label, uri: b.uri ?? url },
        }))
        : [{ type: 'button', style: 'primary', color, height: 'md', action: { type: 'uri', label: STYLE[topic].button, uri: url } }] },
    },
  };
}

// Body as a "หัวข้อ : ค่า" table (ผู้ใช้ 2569-12-08): the thing's name, then one row per fact with a hairline between,
// late = red, then an optional note box (เหตุผล / ข้อความ).
function factsBody(f: CardFacts) {
  const rows = f.rows.flatMap((r, i) => [
    ...(i > 0 ? [{ type: 'separator', color: '#EEF1F5' }] : []),
    { type: 'box', layout: 'horizontal', paddingTop: '8px', paddingBottom: '8px', contents: [
      { type: 'text', text: r.label, size: 'sm', color: '#6F7C93', flex: 3 },
      { type: 'text', text: r.value || '-', size: 'sm', wrap: true, flex: 7,
        color: r.tone === 'late' ? '#C92A2A' : '#0B1B36', weight: r.tone ? 'bold' : 'regular' },
    ] },
  ]);
  return { type: 'box', layout: 'vertical', paddingAll: '18px', paddingTop: '16px', contents: [
    { type: 'text', text: f.headline, weight: 'bold', size: 'lg', color: '#0B1B36', wrap: true, maxLines: 3 },
    { type: 'box', layout: 'vertical', margin: 'md', contents: rows },
    ...(f.note ? [{ type: 'box', layout: 'vertical', margin: 'md', paddingAll: '10px', cornerRadius: '8px', backgroundColor: '#F4F6FA', contents: [
      { type: 'text', text: f.note.label, size: 'xs', color: '#6F7C93' },
      { type: 'text', text: f.note.text, size: 'sm', color: '#0B1B36', wrap: true, maxLines: 5 },
    ] }] : []),
  ] };
}

// ── ปุ่มในการ์ด (req 2569-12-03 ข้อ 6, ตามแบบใน mockup v104) ──
// act = done right inside LINE (postback → server/routes/lineWebhook.ts, which checks the person's rights again and
// offers เลิกทำ) · web = needs a reason, opens the task on the site · link = just open it.
// Only when the notification really is about a task waiting on THIS person — found by its quoted name + their role.
export interface CardButton { kind: 'act' | 'web' | 'link'; label: string; data?: string; uri?: string }

const ACK_TITLES = ['มีงานใหม่รอคุณรับทราบ', 'มีงานขอรับทราบอีกครั้ง'];
const NEW_TASK_TITLES = ['ได้รับมอบหมายงานใหม่', 'งานประจำรอบใหม่', 'คุณได้รับงาน', 'คุณได้รับงานย่อย', 'มีงานส่งต่อมาที่ฝ่ายของคุณ', 'มีงานถูกโอนมาให้คุณ'];
const has = (col: string) => `JSON_CONTAINS(COALESCE(${col}, '[]'), JSON_QUOTE(?))`;

// ผู้ใช้ 11 ธ.ค. 2569: no more doing it inside LINE (ตรวจผ่าน in one tap was too easy to hit by mistake) — the card's
// one button names what is waiting and opens that task on the site, where every step asks "ยืนยัน?" first.
// (lineWebhook.ts still answers postbacks / เลิกทำ from cards sent before this change.)
const OPEN_LABEL: [string[], string][] = [
  [ACK_TITLES, 'เปิดงานเพื่อรับทราบ'],
  [['มีงานรอตรวจ'], 'เปิดงานเพื่อตรวจ'],
  [['มีงานรออนุมัติ'], 'เปิดงานเพื่ออนุมัติ'],
  [NEW_TASK_TITLES, 'เปิดดูงาน'],
];
// ผู้ใช้ 14 ธ.ค. 2569 (รอบ 2): รับทราบ opens the task on the site (no more ✓/เลิกทำ messages piling up in LINE) —
// `ackUrl` lands on the task's รับทราบ box, which asks ยืนยัน and can be undone in the same spot.
// Only when this person really is the one asked: the head named on the task, or any executive when no head is (a head's own task).
export async function lineButtonsFor(title: string, message: string, targetId: string, url: string, ackUrl?: string): Promise<CardButton[] | undefined> {
  if (ACK_TITLES.includes(title.trim())) {
    const name = /"([^"]{1,200})"/.exec(message)?.[1];
    const [[k]] = name ? await pool.query<RowDataPacket[]>(
      `SELECT t.id FROM project_task t WHERE t.title = ? AND t.ack_status = 'wait' AND t.status NOT IN ('done', 'cancelled')
         AND (t.ack_head_id = ? OR (t.ack_head_id IS NULL AND EXISTS (SELECT 1 FROM employee e WHERE e.id = ? AND e.account_type = 'executive')))
       ORDER BY t.updated_at DESC LIMIT 1`, [name, targetId, targetId]).catch(() => [[undefined]] as never) : [[undefined]];
    if (k) return [{ kind: 'act', label: 'รับทราบ', uri: ackUrl ?? url }, { kind: 'link', label: 'ดูรายละเอียด', uri: url }];
  }
  const label = OPEN_LABEL.find(([titles]) => titles.includes(title.trim()))?.[1];
  return label ? [{ kind: 'act', label, uri: url }] : undefined;
}

/** A meeting invite/reminder: join straight from LINE when the meeting has an online link. */
async function meetingButtons(title: string, message: string, targetId: string, url: string, notificationId: string): Promise<CardButton[] | undefined> {
  const name = /"([^"]{1,200})"/.exec(message)?.[1];
  if (!name || /ยกเลิก|บันทึก/.test(title)) return undefined;
  const meetingId = await meetingIdFor(notificationId, name).catch(() => null);
  if (!meetingId) return undefined;
  const [[m]] = await pool.query<RowDataPacket[]>(
    `SELECT meeting_link FROM meeting WHERE id = ? AND (status IS NULL OR status <> 'cancelled') AND (created_by = ? OR ${has('attendee_ids')})`,
    [meetingId, targetId, targetId]).catch(() => [[undefined]] as never);
  const link = typeof m?.meeting_link === 'string' ? m.meeting_link.trim() : '';
  return /^https?:\/\//i.test(link) ? [{ kind: 'act', label: 'เข้าร่วมประชุม', uri: link }, { kind: 'link', label: 'ดูรายละเอียด', uri: url }] : undefined;
}

/** Reply to a postback (within a minute of the tap). */
export async function replyLineMessages(replyToken: string, messages: unknown[]): Promise<boolean> {
  const token = process.env.LINE_MESSAGING_ACCESS_TOKEN;
  if (!token || !replyToken) return false;
  try {
    const res = await fetch('https://api.line.me/v2/bot/message/reply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ replyToken, messages: messages.slice(0, 5) }),
    });
    if (!res.ok) console.error('LINE reply failed:', res.status, (await res.text().catch(() => '')).slice(0, 300));
    return res.ok;
  } catch (err) {
    console.error('LINE reply error:', (err as Error).message);
    return false;
  }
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

// Default to direct web/PWA link (`https://workpath.wonghiran.com/...`) so desktop Chrome PWA Link Capturing opens
// straight into the installed SYNCZAG Workpath app window instead of `access.line.me` OAuth.
// Set `LINE_LIFF_ID=<liff-id>` to opt back into LIFF links (`off` or unset = direct web/PWA link).
const LIFF_ID = (process.env.LINE_LIFF_ID ?? '').trim();
export function notificationLink(id: string): string {
  // Straight to the task / meeting / project (ผู้ใช้ 11 ธ.ค. 2569 — was the reading page first since 8 ธ.ค.):
  // ?go=1 marks it read and jumps (NotificationsInbox) · nothing to jump to = stays on the reading page.
  return webLink(`/notifications/${encodeURIComponent(id)}?go=1`);
}
/** Any page of the site: direct web/PWA link by default, or LIFF link when LINE_LIFF_ID is explicitly set. */
export function webLink(path: string): string {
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
// `lineText` = send this plain LINE text instead of the card (ประกาศจากแอดมิน, ผู้ใช้ 14 ธ.ค. 2569: แบบข้อความประกาศธรรมดา).
export async function sendLineForNotification(n: { id: string; targetEmployeeId: string; title: string; message: string; category?: string | null; actorId?: string | null; lineText?: string }): Promise<void> {
  if (!notifyAllowed(n.targetEmployeeId)) return; // โหมดทดสอบแจ้งเตือน (db.ts)
  try {
    if (!lineConfigured()) return;
    const topic = lineTopicOf(n.title, n.category);
    if (!topic) return;
    const [[emp]] = await pool.query<RowDataPacket[]>('SELECT line_user_id, line_muted_topics FROM employee WHERE id = ?', [n.targetEmployeeId]);
    if (!emp?.line_user_id || parseMutedTopics(emp.line_muted_topics).includes(topic)) return;
    if (n.lineText) { await pushLineMessages(emp.line_user_id, [{ type: 'text', text: n.lineText.slice(0, 4900) }]); return; }
    const url = notificationLink(n.id);
    const buttons = topic === 'meeting'
      ? await meetingButtons(n.title, n.message, n.targetEmployeeId, url, n.id)
      : await lineButtonsFor(n.title, n.message, n.targetEmployeeId, url, webLink(`/notifications/${encodeURIComponent(n.id)}?go=1&focus=ack`)).catch(() => undefined);
    const sender = await senderName(n.actorId, n.targetEmployeeId);
    const facts = await cardFactsFor(topic, n.title, n.message, n.targetEmployeeId, sender, n.actorId, n.id);
    await pushLineMessages(emp.line_user_id, [buildNotificationFlex(topic, n.title, n.message, url, sender, buttons, facts)]);
  } catch (err) {
    console.error('sendLineForNotification failed:', (err as Error).message);
  }
}
