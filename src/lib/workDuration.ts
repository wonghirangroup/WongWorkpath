// ระยะเวลาการทำงาน (ขอจากอาจารย์นิเทศก์ 2569-12-03) — how long a task sat with each doer, read from task_event.
// Rules agreed with the user:
// - Every step is split out: รอเริ่ม (มอบ → เริ่ม = "ดองงาน") · ทำงาน (เริ่ม/ถูกส่งกลับ → ส่ง) · รอตรวจ (ส่ง → ผล)
//   · แก้กี่รอบ · รวม (มอบ → เสร็จ).
// - Office hours only, Mon–Fri 09:00–18:00, minus days off (วันหยุด, sql/074): the company's + the doer's ฝ่าย (14 ธ.ค.).
// - A new doer (เปลี่ยนคนทำ / ส่งต่อแผนก / ส่งกลับแผนกก่อนหน้า / แก้คนทำในฟอร์ม) starts a clock of their own — they never
//   carry the days the person before them left it sitting.
// Times from the API are Bangkok wall-clock strings ("YYYY-MM-DD HH:MM:SS"), so everything here works on that
// naive clock: parse the parts as if UTC, and "now" = UTC now + 7 h.

export interface ClockEvent { kind: string; at: string; data?: { ids?: string[]; prevIds?: string[] } }

export interface Stint {
  /** Who held the task during this stretch (empty = nobody yet). */
  doers: string[];
  assignedAt: number;
  startedAt?: number;
  /** When it was finished (done) or handed to someone else. */
  endedAt?: number;
  done: boolean;
  handedOver: boolean;
  waitMs: number;
  workMs: number;
  reviewMs: number;
  revisions: number;
  totalMs: number;
  /** Time in the step it is on now (this round only — e.g. since it was last sent back) · 0 once closed. */
  phaseMs: number;
  /** Where the clock is now (open stints) or stopped (closed ones). */
  phase: 'wait' | 'work' | 'review' | 'done' | 'handed';
}

const DAY = 86_400_000;
const BANGKOK = 7 * 3_600_000;

export function clockMs(s: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(s);
  if (m && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0));
  const t = Date.parse(s);
  return isNaN(t) ? NaN : t + BANGKOK;
}
export const nowClock = () => Date.now() + BANGKOK;

// Office hours (ผู้ใช้เลือก 2569-12-03): only Mon–Fri 09:00–18:00 counts, so "1 วัน" = 9 working hours.
// Evenings and weekends add nothing — work done then still shows up, because the start / submit
// steps keep their real time; it just never counts as time the task sat waiting.
const HOUR = 3_600_000;
export const WORK_START_HOUR = 9;
export const WORK_END_HOUR = 18;
export const WORK_DAY_MS = (WORK_END_HOUR - WORK_START_HOUR) * HOUR;

/** Days off as 'YYYY-MM-DD' (Bangkok) — company holidays + the doer's ฝ่าย. */
export type OffDays = ReadonlySet<string>;
/** Who holds a stint → their days off. Several doers in different ฝ่าย: only days all of them are off. */
export type OffDaysFor = (doers: string[]) => OffDays | undefined;

/** Time between two clock instants, counting office hours (Mon–Fri 09:00–18:00) only, skipping `off` days. */
export function workingMs(from: number, to: number, off?: OffDays): number {
  if (!(to > from)) return 0;
  let total = 0;
  for (let day = Math.floor(from / DAY) * DAY; day < to; day += DAY) {
    const wd = new Date(day).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    if (off && off.size && off.has(new Date(day).toISOString().slice(0, 10))) continue;
    const open = Math.max(from, day + WORK_START_HOUR * HOUR);
    const close = Math.min(to, day + WORK_END_HOUR * HOUR);
    if (close > open) total += close - open;
  }
  return total;
}

/**
 * Earliest moment a task's ดอง clock may run (ผู้ใช้ตกลง 2569-12-03) — it shouldn't count days nobody could start:
 * - its project still waits for executive approval → tasks can't be started, so nothing counts yet (Infinity)
 * - the project was approved later than the task was handed out → count from the approval
 * - the task has a planned start date in the future → count from 09:00 that day
 */
export function clockStart(task: { startDateISO?: string | null }, project?: { status?: string; approvedAt?: string } | null, gated = false): number {
  if (gated) return Infinity;
  let from = -Infinity;
  if (project?.approvedAt) { const t = clockMs(project.approvedAt); if (!isNaN(t)) from = Math.max(from, t); }
  if (task.startDateISO) { const t = clockMs(`${task.startDateISO} ${String(WORK_START_HOUR).padStart(2, '0')}:00:00`); if (!isNaN(t)) from = Math.max(from, t); }
  return from;
}

const BOUNDARY = new Set(['created', 'assigned', 'reassigned', 'relayed', 'relayed_back']);
const FINISH = new Set(['passed', 'approve', 'closed_self']);

/**
 * Splits a task's history into one stint per doer. `events` oldest first · `currentDoers` = who holds it now
 * (fills in the last stint when old events didn't record people) · `taskDone` = the task is done now ·
 * `notBefore` = the waiting (ดอง) clock can't run before this — see `clockStart`.
 */
export function buildStints(events: ClockEvent[], currentDoers: string[], taskDone = false, now = nowClock(), notBefore = -Infinity, offFor?: OffDaysFor, taskStatus?: string): Stint[] {
  type Draft = Stint & { known: boolean; mark: number; phaseStart: number };
  const out: Draft[] = [];
  let cur: Draft | null = null;
  const advance = (s: Draft, at: number) => {
    const d = workingMs(s.phase === 'wait' ? Math.max(s.mark, notBefore) : s.mark, at, offFor?.(s.doers));
    if (s.phase === 'wait') s.waitMs += d;
    else if (s.phase === 'work') s.workMs += d;
    else if (s.phase === 'review') s.reviewMs += d;
    s.mark = at;
  };
  const open = (at: number, ids: string[] | undefined): Draft => ({
    doers: ids ?? [], known: ids !== undefined, assignedAt: at, mark: at, done: false, handedOver: false,
    waitMs: 0, workMs: 0, reviewMs: 0, revisions: 0, totalMs: 0, phaseMs: 0, phase: 'wait', phaseStart: at,
  });

  for (const ev of events) {
    const at = clockMs(ev.at);
    if (isNaN(at)) continue;
    if (BOUNDARY.has(ev.kind)) {
      if (cur) {
        advance(cur, at);
        // ส่งต่อแผนก = this ฝ่าย's part passed: counts as finished for them.
        if (ev.kind === 'relayed' && cur.phase === 'review') { cur.done = true; cur.phase = 'done'; }
        else if (cur.phase !== 'done') { cur.handedOver = true; cur.phase = 'handed'; }
        cur.endedAt = cur.endedAt ?? at;
        // Old events kept no names: the next change says who had it before.
        if (!cur.known && ev.data?.prevIds) { cur.doers = ev.data.prevIds; cur.known = true; }
      }
      cur = open(at, ev.data?.ids);
      out.push(cur);
      continue;
    }
    if (!cur) { cur = open(at, undefined); out.push(cur); }
    const s = cur;
    const before = s.phase;
    switch (ev.kind) {
      case 'start':
      case 'split':
        if (s.phase === 'wait') { advance(s, at); s.phase = 'work'; s.startedAt = at; }
        break;
      case 'submit':
        advance(s, at);
        if (s.startedAt === undefined) s.startedAt = at;
        s.phase = 'review';
        break;
      case 'send_back':
        advance(s, at); s.phase = 'work'; s.revisions += 1;
        break;
      case 'withdrawn':
        // ดึงงานคืน: back to working, not a revision round.
        if (s.phase === 'review') { advance(s, at); s.phase = 'work'; }
        break;
      case 'reopen':
        if (s.phase === 'done') { s.done = false; s.endedAt = undefined; s.mark = at; }
        else advance(s, at);
        s.phase = 'work'; s.revisions += 1;
        break;
      case 'passed_to_exec':
        // Still being checked — the executive step is part of รอตรวจ.
        if (s.phase !== 'review') { advance(s, at); if (s.startedAt === undefined) s.startedAt = at; s.phase = 'review'; }
        break;
      default:
        if (FINISH.has(ev.kind) && s.phase !== 'done') {
          advance(s, at);
          if (s.startedAt === undefined) s.startedAt = at;
          s.phase = 'done'; s.done = true; s.endedAt = at;
        }
    }
    if (s.phase !== before || ev.kind === 'send_back' || ev.kind === 'reopen') s.phaseStart = at;
  }
  if (cur && !cur.known) cur.doers = currentDoers;
  // Finished the old way (no closing step logged): stop its clock at the last step we know of.
  if (cur && taskDone && !cur.done && !cur.handedOver) { cur.phase = 'done'; cur.done = true; cur.endedAt = cur.mark; }
  // Started the old way (ก่อน 14 ธ.ค. งานจากฟอร์มขึ้น "กำลังทำ" ทันที ไม่มีขั้นเริ่มงาน): it is being worked on, not
  // still waiting — count it as working (or in review) since it was handed over.
  if (cur && cur.phase === 'wait' && cur.mark === cur.assignedAt && (taskStatus === 'in_progress' || taskStatus === 'blocked' || taskStatus === 'review')) {
    cur.phase = taskStatus === 'review' ? 'review' : 'work'; cur.startedAt = cur.assignedAt; cur.phaseStart = cur.assignedAt;
  }
  for (const s of out) {
    if (!s.done && !s.handedOver) {
      advance(s, Math.max(now, s.mark));
      s.phaseMs = workingMs(s.phase === 'wait' ? Math.max(s.phaseStart, notBefore) : s.phaseStart, Math.max(now, s.phaseStart), offFor?.(s.doers));
    }
    s.totalMs = workingMs(Math.max(s.assignedAt, notBefore), s.endedAt ?? Math.max(now, s.assignedAt), offFor?.(s.doers));
  }
  return out.map(({ known: _k, mark: _m, phaseStart: _p, ...s }) => s);
}

/** "3 ชม." below one working day, then whole days "2 วัน" (no decimals — ผู้ใช้ขอ 2569-12-03) · 1 วัน = 9 ชม.ทำงาน. */
export function formatSpan(ms: number): string {
  // Under an hour = minutes (ผู้ใช้ 2569-12-08: no more "ไม่ถึง 1 ชม.").
  if (ms < HOUR) return `${Math.max(ms > 0 ? 1 : 0, Math.round(ms / 60_000))} นาที`;
  if (ms < WORK_DAY_MS) return `${Math.round(ms / HOUR)} ชม.`;
  return `${Math.round(ms / WORK_DAY_MS)} วัน`;
}

/** Inside one task (ผู้ใช้ 14 ธ.ค. 2569: rows must add up) — "1 วัน 2 ชม.", under a day the same as formatSpan. */
export function formatSpanDetailed(ms: number): string {
  if (ms < WORK_DAY_MS) return formatSpan(ms);
  const days = Math.floor(ms / WORK_DAY_MS);
  const hours = Math.round((ms - days * WORK_DAY_MS) / HOUR);
  if (hours >= 9) return `${days + 1} วัน`;
  return hours ? `${days} วัน ${hours} ชม.` : `${days} วัน`;
}

/** Per-person summary for หน้ารายงาน. */
export interface PersonDuration {
  finished: number;
  avgWaitMs: number | null;
  avgTotalMs: number | null;
  avgRevisions: number | null;
  /** The open task that has sat with them longest. */
  longest: { taskId: string; ms: number; phase: Stint['phase'] } | null;
  openCount: number;
}

export function summarizePeople(stintsByTask: Map<string, Stint[]>, people: Iterable<string>): Map<string, PersonDuration> {
  const out = new Map<string, PersonDuration>();
  for (const id of people) {
    const finished: Stint[] = [];
    let longest: PersonDuration['longest'] = null;
    let openCount = 0;
    for (const [taskId, stints] of stintsByTask) {
      for (const s of stints) {
        if (!s.doers.includes(id)) continue;
        if (s.done) finished.push(s);
        else if (!s.handedOver) {
          openCount += 1;
          if (!longest || s.totalMs > longest.ms) longest = { taskId, ms: s.totalMs, phase: s.phase };
        }
      }
    }
    const avg = (f: (s: Stint) => number) => (finished.length ? finished.reduce((n, s) => n + f(s), 0) / finished.length : null);
    out.set(id, { finished: finished.length, avgWaitMs: avg((s) => s.waitMs), avgTotalMs: avg((s) => s.totalMs), avgRevisions: avg((s) => s.revisions), longest, openCount });
  }
  return out;
}
