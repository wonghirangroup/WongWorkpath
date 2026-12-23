import type { Meeting } from '../types';
import type { ProjectTaskItem } from '../components/projectBoard/types';
import { isDueSoon, isOverdue, needsRevision, todayISO } from './myWork';
import { workflowStep } from './taskWorkflow';

// "งานค้าง" behind the red counts (ผู้ใช้ 2569-12-15) — one rule for the sidebar badge and the red numbers on the
// tabs/rows inside each page, so the numbers inside always add up to the one on the menu.

/** จัดการงานและโครงการ: my urgent work (near/past due, sent back to fix) + work waiting for me to review.
 *  Executives' reviews are counted under รออนุมัติ instead, so not here. */
/** A งานเดี่ยว someone made for somebody else (งานมอบหมาย) — it lives on งานมอบหมาย, not in งานทั้งหมด (ผู้ใช้ 23 ธ.ค. 2569). */
export function isHandedOverStandalone(t: ProjectTaskItem): boolean {
  return !t.projectId && !!t.creatorEmployeeId && t.assigneeEmployeeIds.length > 0 && !t.assigneeEmployeeIds.includes(t.creatorEmployeeId);
}

export function isPendingTask(t: ProjectTaskItem, me: string, isExec: boolean): boolean {
  if (t.assigneeEmployeeIds.includes(me) && (isOverdue(t) || isDueSoon(t) || needsRevision(t))) return true;
  return !isExec && t.status === 'review' && (t.reviewerEmployeeIds ?? []).includes(me) && workflowStep(t).step !== 3;
}

/** งานมอบหมาย: someone else handed it to me and I haven't started/accepted it (same "received" rule as DelegatedView). */
export function isPendingReceived(t: ProjectTaskItem, me: string): boolean {
  return t.status === 'todo' && !t.acceptedAt && t.assigneeEmployeeIds.includes(me)
    && (!!(t.creatorEmployeeId && t.creatorEmployeeId !== me) || !!(t.fromExecutiveId && t.fromExecutiveId !== me));
}

/** ปฏิทิน: my meetings today that haven't started yet. */
export function isPendingMeeting(m: Meeting, me: string, now = new Date()): boolean {
  const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  return m.status !== 'cancelled' && m.date === todayISO() && m.startTime > hhmm && (m.attendeeIds.includes(me) || m.createdBy === me);
}
