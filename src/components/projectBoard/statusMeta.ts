import { AlertTriangle, Ban, CheckCircle2, CircleDashed, Clock, ClipboardCheck, FileText, Lightbulb, PauseCircle, RefreshCw, Search, Tag, type LucideIcon } from 'lucide-react';
import { CustomProjectStatus, CustomProjectType, ProjectPriority, ProjectStatus, ProjectTaskStatus, ProjectType } from './types';

export const PROJECT_STATUS_OPTIONS: ProjectStatus[] = ['draft', 'pending_review', 'in_progress', 'on_hold', 'completed', 'cancelled', 'idea'];

// Reworked after /impeccable critique: the original Figma-exported hex values put
// in_progress and cancelled a few RGB steps apart — nearly indistinguishable in a quick scan —
// and on_hold's pill text (#B6AD10 on #FFF9BC) failed WCAG AA contrast. These values push the
// hues clearly apart (blue/green/amber/red/slate/violet/teal) and keep every pill's text/bg pair
// at 4.5:1+ contrast, while still reading as "in motion, success green, caution amber, danger
// red, neutral slate" at a glance.
const BASE_STATUS_LABEL: Record<ProjectStatus, string> = {
  draft: 'ร่าง',
  pending_review: 'รออนุมัติ',
  in_progress: 'กำลังดำเนินการ',
  on_hold: 'พัก',
  completed: 'เสร็จสิ้น',
  cancelled: 'ยกเลิก',
  idea: 'ไอเดีย',
};

// Shown as a hover tooltip on each status summary card (see ProjectOverview.tsx) — a plain
// label alone ("พัก", "ร่าง") doesn't say what actually qualifies a project for it.
const BASE_STATUS_DESCRIPTION: Record<ProjectStatus, string> = {
  draft: 'ร่างแผนอยู่ ยังไม่ได้ส่งให้ผู้บริหารอนุมัติ',
  pending_review: 'ส่งให้ผู้บริหารแล้ว รออนุมัติก่อนเริ่มงาน',
  in_progress: 'กำลังดำเนินงานอยู่ในขณะนี้',
  on_hold: 'หยุดพักไว้ชั่วคราว ยังไม่ได้ยกเลิก',
  completed: 'ดำเนินการเสร็จสมบูรณ์แล้ว',
  cancelled: 'ถูกยกเลิก ไม่ดำเนินการต่อ',
  idea: 'เป็นแนวคิดเบื้องต้น ยังไม่ได้เริ่มวางแผนจริง',
};

// User-specified brand colors — used identically everywhere a status shows color: the small
// dot, the summary-card watermark icon, and (per explicit request) the pill/tag text too. Kept
// as one lookup so all three can never drift apart. Note this trades away some WCAG AA contrast
// on the pill text (e.g. the light cyan on in_progress) in favor of exact brand-color match —
// a deliberate call for small badge text, not body copy.
const BASE_STATUS_DOT: Record<ProjectStatus, string> = {
  // SYNCZAG soft set (2569-11-26): the dot carries the colour, pills stay pale (mockup).
  draft: '#A3B0C4',
  pending_review: '#7C8BA5',
  in_progress: '#3D74E0',
  on_hold: '#E59A1A',
  completed: '#00A99D',
  cancelled: '#E0566F',
  idea: '#00B3B3',
};

// No separate `label` here on purpose — the table pill always shows STATUS_LABEL verbatim so
// it can never drift from the wording shown on the summary cards. `text` intentionally reuses
// STATUS_DOT verbatim (see note above).
const BASE_STATUS_PILL: Record<ProjectStatus, { bg: string; text: string }> = {
  draft: { bg: '#F1F4F8', text: '#5B6B86' },
  pending_review: { bg: '#EFF2F7', text: '#4A5A75' },
  in_progress: { bg: '#EDF2FC', text: '#2B4E8F' },
  on_hold: { bg: '#FFF6E8', text: '#86561A' },
  completed: { bg: '#E8F5F3', text: '#1F6F66' },
  cancelled: { bg: '#FBEFF1', text: '#9E3A4B' },
  idea: { bg: '#E6F7F7', text: '#0E6F6F' },
};

// One shared icon per status — used both as the summary card's oversized watermark and as the
// small leading icon inside every status pill/tag, so the two always agree.
const BASE_STATUS_ICON: Record<ProjectStatus, typeof Clock> = {
  draft: FileText,
  pending_review: ClipboardCheck,
  in_progress: Clock,
  on_hold: PauseCircle,
  completed: CheckCircle2,
  cancelled: Ban,
  idea: Lightbulb,
};

// A project's `status` field is a plain string (see types.ts) since it can hold either one of
// the 7 built-ins above or a user-created CustomProjectStatus.id (server/routes/
// project-custom-statuses.ts) — there's no compile-time-closed set of every possible value. The
// Proxies below let every existing STATUS_LABEL[row.status]/STATUS_DOT[row.status]/etc. call site
// across the app keep working completely unchanged for both cases: a known built-in resolves
// from the base maps as before, anything else (a real custom status, or even an orphaned id whose
// definition was later deleted) gets a deterministic hash-derived color/icon so it never renders
// as blank or crashes, plus its registered label when one is known.
const hashPalette = ['#7C3AED', '#0D9488', '#DB2777', '#CA8A04', '#0891B2', '#65A30D', '#DC2626', '#4F46E5'];
function hashStatusId(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = id.charCodeAt(i) + ((hash << 5) - hash);
  return Math.abs(hash);
}
function fallbackColorFor(id: string): string {
  return hashPalette[hashStatusId(id) % hashPalette.length];
}

// Populated once from AppDataContext's customProjectStatuses (fetched alongside projects/
// employees on load, and re-synced immediately whenever a new one is created) — a plain mutable
// map rather than React state here since it's read from inside plain lookup objects that many
// components already index directly (STATUS_LABEL[row.status]), not through a hook.
const customStatusLabels = new Map<string, string>();
export function registerCustomStatusLabels(list: CustomProjectStatus[]): void {
  customStatusLabels.clear();
  list.forEach((s) => customStatusLabels.set(s.id, s.label));
}

function isBuiltIn(status: string): status is ProjectStatus {
  return status in BASE_STATUS_LABEL;
}

export const STATUS_LABEL: Record<string, string> = new Proxy(BASE_STATUS_LABEL, {
  get: (target, prop: string) => (isBuiltIn(prop) ? target[prop] : customStatusLabels.get(prop) ?? prop),
});

// A user-created custom status has no fixed meaning to describe — undefined here just means no
// tooltip shows for it (Tooltip already renders the children alone when content is undefined),
// not a broken lookup.
export const STATUS_DESCRIPTION: Record<string, string | undefined> = new Proxy(BASE_STATUS_DESCRIPTION, {
  get: (target, prop: string) => (isBuiltIn(prop) ? target[prop] : undefined),
});

export const STATUS_DOT: Record<string, string> = new Proxy(BASE_STATUS_DOT, {
  get: (target, prop: string) => (isBuiltIn(prop) ? target[prop] : fallbackColorFor(prop)),
});

export const STATUS_PILL: Record<string, { bg: string; text: string }> = new Proxy(BASE_STATUS_PILL, {
  get: (target, prop: string) => {
    if (isBuiltIn(prop)) return target[prop];
    const color = fallbackColorFor(prop);
    return { bg: `${color}1A`, text: color };
  },
});

export const STATUS_ICON: Record<string, typeof Clock> = new Proxy(BASE_STATUS_ICON, {
  get: (target, prop: string) => (isBuiltIn(prop) ? target[prop] : Tag),
});

// Task-level status (project detail page's "งาน"/"ภาพรวม" tabs) — a separate 5-way scale from
// ProjectStatus above, matching the legend row on the progress overview card (ทั้งหมด/เสร็จแล้ว/
// กำลังทำ/รอตรวจ/ติดปัญหา).

export const TASK_STATUS_LABEL: Record<ProjectTaskStatus, string> = {
  todo: 'ยังไม่เริ่ม',
  in_progress: 'กำลังทำ',
  review: 'รอตรวจ',
  blocked: 'ติดปัญหา',
  done: 'เสร็จแล้ว',
};

export const TASK_STATUS_COLOR: Record<ProjectTaskStatus, string> = {
  todo: '#5B6B82',
  in_progress: '#0066FF',
  review: '#0EA5E9',
  blocked: '#F50C0C',
  done: '#197A4B',
};

// A task whose stored status is 'in_progress' but whose start date hasn't arrived yet reads as
// ยังไม่เริ่ม everywhere its status is shown — computeTaskStatus (AddTaskModal.tsx) already sets
// new/edited tasks this way, but this also covers tasks saved before that rule existed, and
// self-corrects the day the start date arrives without a server scheduler (same "derive from a
// stored date at read time" approach isPastMeeting/deadline reminders already use). review/done/
// blocked are never touched — those only ever come from the real ส่งงาน/ตรวจงาน/ติดปัญหา flows,
// never from a date check.
export function resolveTaskDisplayStatus(status: ProjectTaskStatus, startDateISO?: string | null): ProjectTaskStatus {
  if (status !== 'in_progress' || !startDateISO) return status;
  const today = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const todayISO = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
  return startDateISO > todayISO ? 'todo' : status;
}

// ProjectRow.priority's own scale — the same numeric 1-5 scale as task priority
// (CreateProjectModal.tsx's PRIORITY_OPTIONS), shown wherever a project's own priority appears
// (detail meta grid, project table). Same color ramp, simplified to bg+text since this renders
// as a plain pill rather than a bordered button.
// Three levels on the 1–5 scale (see PriorityPicker.tsx): 1–2 สูง, 3 กลาง, 4–5 ต่ำ.
export const PROJECT_PRIORITY_META: Record<ProjectPriority, { label: string; className: string }> = {
  1: { label: 'สูง', className: 'bg-[#FFEDD5] text-[#0041B8]' },
  2: { label: 'สูง', className: 'bg-[#FFEDD5] text-[#0041B8]' },
  3: { label: 'กลาง', className: 'bg-[#E8F1FF] text-[#0041B8]' },
  4: { label: 'ต่ำ', className: 'bg-slate-100 text-slate-600' },
  5: { label: 'ต่ำ', className: 'bg-slate-100 text-slate-600' },
};

// "ประเภทโครงการ" — label shown wherever a project's type appears, and the abbreviation used to
// build the project code ({abbreviation}-{2-digit BE year}-{type}-{sequence}).
const BASE_PROJECT_TYPE_META: Record<ProjectType, { label: string }> = {
  P: { label: 'โครงการ' },
  SP: { label: 'โครงการย่อย' },
  I: { label: 'นวัตกรรม' },
  C: { label: 'ที่ปรึกษา' },
  B: { label: 'ออกบูธ' },
  FND: { label: 'ทุน' },
};

export const PROJECT_TYPE_OPTIONS: ProjectType[] = ['P', 'SP', 'I', 'C', 'B', 'FND'];

// Same pattern as customStatusLabels/registerCustomStatusLabels above — populated from
// AppDataContext's customProjectTypes, so PROJECT_TYPE_META[row.type] resolves a user-created
// custom type's own label everywhere a built-in one would already work, with no call-site changes.
const customTypeLabels = new Map<string, string>();
export function registerCustomTypeLabels(list: CustomProjectType[]): void {
  customTypeLabels.clear();
  list.forEach((t) => customTypeLabels.set(t.id, t.label));
}

function isBuiltInType(type: string): type is ProjectType {
  return type in BASE_PROJECT_TYPE_META;
}

export const PROJECT_TYPE_META: Record<string, { label: string }> = new Proxy(BASE_PROJECT_TYPE_META, {
  get: (target, prop: string) => (isBuiltInType(prop) ? target[prop] : { label: customTypeLabels.get(prop) ?? prop }),
});

// Task status order + icon used by the redesigned project pages (progress card chips, สรุปสถานะงาน,
// the งาน tab's stat tiles and status pills) — all five real statuses, so counts add up to the total.
export const TASK_SUMMARY_ORDER: ProjectTaskStatus[] = ['todo', 'in_progress', 'review', 'done', 'blocked'];
export const TASK_STATUS_ICON: Record<ProjectTaskStatus, LucideIcon> = {
  todo: CircleDashed,
  in_progress: RefreshCw,
  review: Search,
  done: CheckCircle2,
  blocked: AlertTriangle,
};
