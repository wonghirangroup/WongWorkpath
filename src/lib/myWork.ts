import type { ProjectTaskItem } from '../components/projectBoard/types';

// One set of rules for "my work" buckets, shared by หน้าของฉัน (the dashboard cards and lists) and
// the "งานของฉัน" tab's filters — so a card's number always equals the rows its click opens.

export type MyWorkFilter = 'due_soon' | 'revise' | 'review' | 'approved';
export const MY_WORK_FILTER_LABEL: Record<MyWorkFilter, string> = {
  due_soon: 'ใกล้กำหนด',
  revise: 'ต้องแก้ไข',
  review: 'รอตรวจ',
  approved: 'อนุมัติแล้ว',
};
export const DUE_SOON_DAYS = 3;

export function todayISO(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function daysUntil(iso: string, from = todayISO()): number {
  return Math.round((new Date(`${iso}T00:00:00`).getTime() - new Date(`${from}T00:00:00`).getTime()) / 86400000);
}

export const isOpen = (t: ProjectTaskItem) => t.status !== 'done';
export const isOverdue = (t: ProjectTaskItem) => isOpen(t) && !!t.dueDateISO && daysUntil(t.dueDateISO) < 0;
// Due within the next 3 days (today included) — or already late, which is just as urgent.
export const isDueSoon = (t: ProjectTaskItem) => isOpen(t) && t.status !== 'review' && !!t.dueDateISO && daysUntil(t.dueDateISO) <= DUE_SOON_DAYS;
// Sent back by a reviewer / executive: back in progress with their reason in reviewNote.
export const needsRevision = (t: ProjectTaskItem) => t.status === 'in_progress' && !!t.reviewNote;
export const inReview = (t: ProjectTaskItem) => t.status === 'review';
export const isApproved = (t: ProjectTaskItem) => t.status === 'done';

export function matchesMyWorkFilter(t: ProjectTaskItem, f: MyWorkFilter | null | undefined): boolean {
  if (!f) return true;
  if (f === 'due_soon') return isDueSoon(t);
  if (f === 'revise') return needsRevision(t);
  if (f === 'review') return inReview(t);
  return isApproved(t);
}

// "สิ่งที่ต้องทำต่อ" order: แก้ไข+เลยกำหนด → แก้ไข → เลยกำหนด → ใกล้กำหนด → กำลังทำ/ยังไม่เริ่ม.
// Work already sent for review (waiting on someone else) and finished work are left out.
export function nextActionRank(t: ProjectTaskItem): number {
  const revise = needsRevision(t);
  const late = isOverdue(t);
  if (revise && late) return 0;
  if (revise) return 1;
  if (late) return 2;
  if (isDueSoon(t)) return 3;
  return 4;
}
// ความสำคัญ on the 1–5 scale: สูง (1–2) → กลาง (3) → ต่ำ (4–5) → not set.
export function priorityRank(t: ProjectTaskItem): number {
  const p = t.priority;
  if (!p) return 3;
  return p <= 2 ? 0 : p === 3 ? 1 : 2;
}
// How soon it's due, in coarse steps: late → within 3 days → within a week → later → no date.
export function dueBucket(t: ProjectTaskItem): number {
  if (!t.dueDateISO) return 4;
  const d = daysUntil(t.dueDateISO);
  return d < 0 ? 0 : d <= DUE_SOON_DAYS ? 1 : d <= 7 ? 2 : 3;
}
// "Most urgent and important first" — ONE order used by สิ่งที่ต้องทำต่อ, the board and the drawer:
// state (sent back / late / due soon) → how soon (bucket) → importance within the same bucket →
// nearest date. So a low-priority task due today still beats a high-priority one due next week,
// and with no dates set, important work comes up first.
export function compareUrgency(a: ProjectTaskItem, b: ProjectTaskItem): number {
  return nextActionRank(a) - nextActionRank(b)
    || dueBucket(a) - dueBucket(b)
    || priorityRank(a) - priorityRank(b)
    || (a.dueDateISO ?? '9999').localeCompare(b.dueDateISO ?? '9999');
}
export function nextActions(tasks: ProjectTaskItem[]): ProjectTaskItem[] {
  return tasks.filter((t) => isOpen(t) && !inReview(t)).sort(compareUrgency);
}
