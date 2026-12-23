import type { TaskNews } from '../types';

// จุดแดงของงาน (ผู้ใช้ 22 ธ.ค. 2569): a short red word under the task name says WHY it lit up.
// Notification titles are long ("งานของคุณถูกตีกลับ") — these turn them into a few words. Unknown ones show as-is.
const RULES: [RegExp, string][] = [
  [/ตีกลับ|ส่งกลับ|ไม่อนุมัติ/, 'ถูกส่งกลับ'],
  [/รอตรวจ/, 'รอคุณตรวจ'],
  [/รออนุมัติ/, 'รอคุณอนุมัติ'],
  [/รับทราบ/, 'รอรับทราบ'],
  [/เลยกำหนด/, 'เลยกำหนด'],
  [/ใกล้|ครบกำหนด/, 'ใกล้ครบกำหนด'],
  [/กล่าวถึง/, 'แท็กชื่อคุณ'],
  [/ความคิดเห็น/, 'คอมเมนต์ใหม่'],
  [/ผ่าน|อนุมัติ/, 'ได้รับอนุมัติ'],
  [/ได้รับมอบหมาย|ได้รับงาน|งานประจำรอบใหม่|ส่งต่อมา/, 'งานใหม่'],
  [/ดึงงานคืน/, 'ผู้ส่งดึงงานคืน'],
  [/กำหนดส่ง/, 'กำหนดส่งเปลี่ยน'],
];
function shortWord(title: string): string {
  if (title === 'มีอัปเดตงานใหม่') return ''; // already counted as อัปเดตใหม่ n
  for (const [re, word] of RULES) if (re.test(title)) return word;
  return title.length > 24 ? `${title.slice(0, 23)}…` : title;
}

/** Why this task has a red dot, newest first — e.g. ["ถูกส่งกลับ", "อัปเดตใหม่ 2"]. Empty = no dot. */
export function newsReasons(n: TaskNews | undefined): string[] {
  if (!n) return [];
  const out: string[] = [];
  for (const t of n.notes) { const w = shortWord(t); if (w && !out.includes(w)) out.push(w); }
  if (n.updates > 0) out.push(n.updates > 1 ? `อัปเดตใหม่ ${n.updates}` : 'อัปเดตใหม่');
  return out;
}

export const hasNews = (n: TaskNews | undefined) => !!n && (n.updates > 0 || n.notes.some((t) => t !== 'มีอัปเดตงานใหม่'));
