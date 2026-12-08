import { fetchTaskComments, fetchTaskEvents, TaskEvent } from './api';
import { TaskComment } from '../types';

// เปิดงาน = ทุกอย่างขึ้นพร้อมกัน (ผู้ใช้ 2569-12-08): the task popup loads the comments + history first, then
// slides in already filled — no "กำลังโหลด…" / "ยังไม่มีประวัติ" that jumps a moment later. The loaded data is
// handed to TaskComments / TaskHistory as their starting state. Kept for a few seconds rather than used-up on read,
// because React (dev StrictMode) runs a component's setup twice and the second run must still find it.

const FRESH_MS = 10_000;
const events = new Map<string, { at: number; v: TaskEvent[] }>();
const comments = new Map<string, { at: number; v: TaskComment[] }>();
function fresh<T>(m: Map<string, { at: number; v: T }>, id: string): T | undefined {
  const hit = m.get(id);
  return hit && Date.now() - hit.at < FRESH_MS ? hit.v : undefined;
}

export async function preloadTaskDetail(taskId: string): Promise<void> {
  const [e, c] = await Promise.allSettled([fetchTaskEvents(taskId), fetchTaskComments(taskId)]);
  if (e.status === 'fulfilled') events.set(taskId, { at: Date.now(), v: e.value });
  if (c.status === 'fulfilled') comments.set(taskId, { at: Date.now(), v: c.value });
}

export const takeTaskEvents = (taskId: string) => fresh(events, taskId);
export const takeTaskComments = (taskId: string) => fresh(comments, taskId);
