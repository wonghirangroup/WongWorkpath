import { useSyncExternalStore } from 'react';
import { AlertTriangle, CalendarClock, CalendarDays, CheckCircle2, ClipboardList, RotateCcw, Search, UserPlus, type LucideIcon } from 'lucide-react';
import { Employee, LinkedDoc, Meeting, Notification } from '../types';
import { ProjectRow, ProjectTaskItem } from '../components/projectBoard/types';

// What the notification UI (bell panel · inbox page · reading page) knows about one notification.
// The server only stores title / message / time / project link, so the rest is worked out here from
// data already loaded: the task named in "…" inside the project, its people and submitted files.

export type NotifKind = 'review' | 'revise' | 'due' | 'assign' | 'approved' | 'meeting' | 'holiday' | 'info';

export const KIND_VISUAL: Record<NotifKind, { Icon: LucideIcon; bg: string; fg: string; channel: string }> = {
  review: { Icon: Search, bg: '#F1F5F9', fg: '#475569', channel: 'ส่งงานในระบบ' },
  revise: { Icon: RotateCcw, bg: '#FEF6EC', fg: '#0041B8', channel: 'ผลการตรวจงาน' },
  due: { Icon: AlertTriangle, bg: '#FEF2F2', fg: '#DC2626', channel: 'แจ้งเตือนอัตโนมัติ' },
  assign: { Icon: UserPlus, bg: '#EFF6FF', fg: '#2563EB', channel: 'มอบหมายงาน' },
  approved: { Icon: CheckCircle2, bg: '#ECFDF3', fg: '#15803D', channel: 'ผลการตรวจงาน' },
  meeting: { Icon: CalendarClock, bg: '#EFF6FF', fg: '#2563EB', channel: 'นัดประชุม' },
  holiday: { Icon: CalendarDays, bg: '#FEF2F2', fg: '#DC2626', channel: 'วันหยุด' },
  info: { Icon: ClipboardList, bg: '#F1F5F9', fg: '#475569', channel: 'แจ้งเตือนอัตโนมัติ' },
};

export function kindOf(n: Notification): NotifKind {
  const t = `${n.title} ${n.message}`;
  if (n.title.includes('วันหยุด')) return 'holiday';
  if (n.title === 'มีอัปเดตงานใหม่') return 'info'; // the update text could contain any word below
  if (t.includes('ประชุม')) return 'meeting';
  // Project approval requests to executives are not a review result.
  if (/มีโครงการรออนุมัติ|มีคำขอ(ปิด|เปิด)โครงการ/.test(n.title)) return 'info';
  if (t.includes('ตีกลับ') || t.includes('ส่งกลับ') || t.includes('แก้ไข')) return 'revise';
  if (t.includes('ตรวจ') && (t.includes('รอ') || t.includes('ส่งงาน'))) return 'review';
  if (t.includes('ผ่าน') || t.includes('อนุมัติ') || n.type === 'success') return 'approved';
  if (t.includes('กำหนด') || t.includes('สิ้นสุด') || t.includes('เลย')) return 'due';
  if (t.includes('มอบหมาย') || t.includes('ผู้รับผิดชอบ') || t.includes('เพิ่ม')) return 'assign';
  return 'info';
}

export interface NotifDetail {
  n: Notification;
  kind: NotifKind;
  project?: ProjectRow;
  task?: ProjectTaskItem;
  sender?: Employee; // a person when one clearly sent it; otherwise the system
  senderName: string;
  files: LinkedDoc[];
  quote?: string; // e.g. the reviewer's reason for sending work back
  dueLabel?: string;
}

const quoted = (s: string) => Array.from(s.matchAll(/"([^"]+)"/g)).map((m) => m[1]);

export function buildDetail(
  n: Notification,
  ctx: { projects: ProjectRow[]; projectTasks: ProjectTaskItem[]; employees: Employee[]; documents: LinkedDoc[] },
): NotifDetail {
  const kind = kindOf(n);
  const project = n.linkId ? ctx.projects.find((p) => p.id === n.linkId) : undefined;
  const names = quoted(`${n.title} ${n.message}`);
  // notification.task_id (server links it, 22 ธ.ค.) first — also finds งานเดี่ยว · otherwise the quoted name in the project.
  const task = (n.taskId ? ctx.projectTasks.find((t) => t.id === n.taskId) : undefined)
    ?? (project ? ctx.projectTasks.find((t) => t.projectId === project.id && names.includes(t.title)) : undefined);
  const byId = (id?: string) => (id ? ctx.employees.find((e) => e.id === id) : undefined);
  let sender: Employee | undefined;
  if (task && kind === 'review') sender = byId(task.assigneeEmployeeIds[0]);
  else if (task && (kind === 'revise' || kind === 'approved')) sender = byId(task.reviewerEmployeeIds?.[0]);
  else if (task && kind === 'assign') sender = byId(task.creatorEmployeeId);
  else if (task && n.title === 'มีอัปเดตงานใหม่') {
    // "<ชื่อเล่น> อัปเดตงาน …" — the writer is one of the task's people
    sender = task.assigneeEmployeeIds.map(byId).find((e) => !!e && n.message.startsWith(`${e.nickname || e.name} `));
  }
  const files = task && (kind === 'review' || kind === 'approved')
    ? (task.submissionFileIds ?? []).map((id) => ctx.documents.find((d) => d.id === id)).filter((d): d is LinkedDoc => !!d)
    : [];
  const quote = kind === 'revise' ? task?.reviewNote || undefined : undefined;
  const dueLabel = task?.dueDate ? `กำหนดส่ง ${task.dueDate}` : project?.endDate && kind === 'due' ? `สิ้นสุด ${project.endDate}` : undefined;
  return { n, kind, project, task, sender, senderName: sender ? `คุณ${sender.nickname || sender.name}` : 'SYNCZAG', files, quote, dueLabel };
}

/**
 * Where a notification is about, as a path in this site — the LINE card's button jumps straight there
 * (ผู้ใช้ขอ 3 ธ.ค.: กดจาก LINE แล้วเด้งเข้างาน/โครงการ/นัดประชุมนั้นเลย). null = not known yet (data still
 * loading) or nothing to point at → the caller stays on the reading page.
 */
export function notificationTarget(d: NotifDetail, ctx: { projectTasks: ProjectTaskItem[]; meetings: Meeting[] }): string | null {
  const names = quoted(`${d.n.title} ${d.n.message}`);
  if (d.n.title.includes('วันหยุด')) return '/calendar'; // ประกาศวันหยุด / ใกล้ถึงวันหยุด
  if (d.kind === 'meeting') {
    const byLink = d.n.linkType === 'meeting' && d.n.linkId ? ctx.meetings.find((x) => x.id === d.n.linkId) : undefined;
    const m = byLink ?? ctx.meetings.find((x) => names.includes(x.title) && (!d.n.linkId || d.n.linkType !== 'project' || x.projectId === d.n.linkId));
    if (m?.projectId) return `/tasks?meeting=${encodeURIComponent(m.id)}`;
    if (m) return `/calendar?meeting=${encodeURIComponent(m.id)}`;
    if (d.n.linkType === 'meeting' && d.n.linkId) return `/calendar?meeting=${encodeURIComponent(d.n.linkId)}`;
    return ctx.meetings.length ? '/calendar' : null;
  }
  // A task outside any project (งานเดี่ยว) has no project link — match its name.
  const loose = d.project ? [] : ctx.projectTasks.filter((t) => names.includes(t.title));
  // Same name more than once (งานประจำ: one task per round) → the newest one (ids start with their creation time).
  const newest = [...loose].sort((a, b) => b.id.localeCompare(a.id))[0];
  const task = d.task ?? newest;
  if (task) return `/tasks?task=${encodeURIComponent(task.id)}`;
  // A project with no tasks yet (e.g. waiting for approval) still gets its button.
  return d.project ? '/tasks' : null;
}

// Message with every "quoted" name in bold — for the one-line previews.
export function richParts(text: string): { text: string; bold: boolean }[] {
  return text.split(/("[^"]+")/g).filter(Boolean).map((p) => (p.startsWith('"') && p.endsWith('"') ? { text: p.slice(1, -1), bold: true } : { text: p, bold: false }));
}

// วันนี้ / เมื่อวาน / ก่อนหน้านี้
export function dayGroup(ts: string): 'วันนี้' | 'เมื่อวาน' | 'ก่อนหน้านี้' {
  const d = new Date(ts.replace(' ', 'T'));
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const that = new Date(d); that.setHours(0, 0, 0, 0);
  const diff = Math.round((today.getTime() - that.getTime()) / 86400000);
  return diff <= 0 ? 'วันนี้' : diff === 1 ? 'เมื่อวาน' : 'ก่อนหน้านี้';
}

export function fileTag(doc: LinkedDoc): { label: string; color: string } {
  const ext = (doc.name.split('.').pop() ?? '').toLowerCase();
  if (doc.kind === 'link') return { label: 'LINK', color: '#475569' };
  if (ext === 'pdf') return { label: 'PDF', color: '#DC2626' };
  if (['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext) || doc.fileMimeType?.startsWith('image/')) return { label: 'IMG', color: '#7C3AED' };
  if (['xls', 'xlsx', 'csv'].includes(ext)) return { label: 'XLS', color: '#15803D' };
  if (['doc', 'docx'].includes(ext)) return { label: 'DOC', color: '#2563EB' };
  return { label: ext.toUpperCase().slice(0, 4) || 'FILE', color: '#475569' };
}
export const fileSize = (b?: number) => (!b ? '' : b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);

// ── Stars (ติดดาว) — ⚠️ the server has no column for this yet, so it is kept in THIS browser only.
const STAR_KEY = 'wongworkpath_notification_stars';
const listeners = new Set<() => void>();
let starCache: string[] | null = null;
const readStars = () => {
  if (starCache) return starCache;
  try { starCache = JSON.parse(localStorage.getItem(STAR_KEY) || '[]') as string[]; } catch { starCache = []; }
  return starCache;
};
export function toggleStar(id: string) {
  const cur = readStars();
  starCache = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
  try { localStorage.setItem(STAR_KEY, JSON.stringify(starCache)); } catch { /* storage blocked */ }
  listeners.forEach((l) => l());
}
export function useStars(): string[] {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, readStars, readStars);
}
