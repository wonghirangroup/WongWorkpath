import { fetchTaskComments, fetchTaskEvents, fetchTaskRequests, fetchTaskUpdates, TaskEvent, TaskRequest } from './api';
import { TaskComment, TaskUpdate } from '../types';

// เปิดงาน = ทุกอย่างขึ้นพร้อมกัน (ผู้ใช้ 2569-12-08) และเร็ว (ผู้ใช้ 23 ธ.ค.): the task popup loads the history,
// comments, updates and requests first, then slides in already filled. To make that near-instant the loading
// starts BEFORE the click — pointing at (or touching) anything tagged data-task-id starts it — and what was loaded
// stays for a minute, so reopening a task shows at once. The parts still refresh in the background once open.

const FRESH_MS = 60_000;
type Hit<T> = { at: number; v: T };
const events = new Map<string, Hit<TaskEvent[]>>();
const comments = new Map<string, Hit<TaskComment[]>>();
const updates = new Map<string, Hit<TaskUpdate[]>>();
const requests = new Map<string, Hit<TaskRequest[]>>();
const inflight = new Map<string, Promise<void>>();
function fresh<T>(m: Map<string, Hit<T>>, id: string, ms = FRESH_MS): T | undefined {
  const hit = m.get(id);
  return hit && Date.now() - hit.at < ms ? hit.v : undefined;
}
const put = <T,>(m: Map<string, Hit<T>>, id: string, r: PromiseSettledResult<T>) => { if (r.status === 'fulfilled') m.set(id, { at: Date.now(), v: r.value }); };

/** Load everything the popup shows. Already loaded in the last minute → resolves at once. */
export function preloadTaskDetail(taskId: string): Promise<void> {
  if (fresh(events, taskId) && fresh(comments, taskId) && fresh(updates, taskId) && fresh(requests, taskId)) return Promise.resolve();
  const running = inflight.get(taskId);
  if (running) return running;
  const p = Promise.allSettled([fetchTaskEvents(taskId), fetchTaskComments(taskId, true), fetchTaskUpdates(taskId), fetchTaskRequests(taskId)])
    .then(([e, c, u, r]) => { put(events, taskId, e); put(comments, taskId, c); put(updates, taskId, u); put(requests, taskId, r); })
    .finally(() => { inflight.delete(taskId); });
  inflight.set(taskId, p);
  return p;
}

export const takeTaskEvents = (taskId: string) => fresh(events, taskId);
export const takeTaskComments = (taskId: string) => fresh(comments, taskId);
export const takeTaskUpdates = (taskId: string) => fresh(updates, taskId);
export const takeTaskRequests = (taskId: string) => fresh(requests, taskId);
/** Loaded only a moment ago → the part can skip its own refresh right after opening. */
export const justLoaded = (taskId: string) => Boolean(fresh(events, taskId, 4000));
/** Keep the cache in step after the popup refreshes a part itself. */
export function rememberTaskEvents(taskId: string, v: TaskEvent[]) { events.set(taskId, { at: Date.now(), v }); }
export function rememberTaskUpdates(taskId: string, v: TaskUpdate[]) { updates.set(taskId, { at: Date.now(), v }); }
export function rememberTaskRequests(taskId: string, v: TaskRequest[]) { requests.set(taskId, { at: Date.now(), v }); }
export function rememberTaskComments(taskId: string, v: TaskComment[]) { comments.set(taskId, { at: Date.now(), v }); }

// Point at a task row for a moment (or touch it) → start loading it. Rows opt in with data-task-id.
let hoverTimer: ReturnType<typeof setTimeout> | undefined;
let installed = false;
export function installTaskPrefetch() {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  const idAt = (e: Event) => (e.target instanceof Element ? e.target.closest<HTMLElement>('[data-task-id]')?.dataset.taskId : undefined);
  document.addEventListener('pointerover', (e) => {
    const id = idAt(e);
    clearTimeout(hoverTimer);
    if (id) hoverTimer = setTimeout(() => { void preloadTaskDetail(id); }, 90);
  }, { passive: true });
  document.addEventListener('pointerdown', (e) => { const id = idAt(e); if (id) void preloadTaskDetail(id); }, { passive: true });
}
