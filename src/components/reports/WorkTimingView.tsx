import { useEffect, useMemo, useState } from 'react';
import { ChevronRight, X } from 'lucide-react';
import { useAppData } from '../../context/AppDataContext';
import { fetchTimingEvents, TimingEvent } from '../../lib/api';
import { useOffDaysFor } from '../../lib/holidays';
import { buildStints, clockStart, formatSpan, nowClock, Stint, WORK_DAY_MS } from '../../lib/workDuration';
import { isApprovalGated } from '../../lib/projectApproval';
import { daysUntil, isOverdue, needsRevision } from '../../lib/myWork';
import { openTaskPopup } from '../../lib/taskPopup';
import { displayName } from '../../lib/people';
import type { ProjectTaskItem } from '../projectBoard/types';
import type { Employee } from '../../types';
import EmployeeAvatar from '../EmployeeAvatar';
import SidePanel from '../ui/SidePanel';
import { CARD, CARD_H, CARD_TITLE, LINK, TONE } from '../ui/wp';
import GlassSegment from '../ui/GlassSegment';

// รายงาน → ระยะเวลาการทำงาน (mockup v101, ผู้ใช้โอเค 2569-12-03). Every number says what it is ("ดองมาแล้ว 5 วัน").
// พนักงาน: own work in 3 groups (ดองงาน / กำลังทำ / รอคนอื่น) + คุณ vs ฝ่ายเฉลี่ย ·
// หัวหน้า/ผู้แทน: who in the ฝ่าย is stalling (click a name → their tasks) · ผู้บริหาร: by ฝ่าย → คน → งาน.
// Office hours only (Mon–Fri 09:00–18:00) · whole days · red = over 5 working days (no amber — it reads as ต้องแก้ไข).

const STUCK = 5 * WORK_DAY_MS;
const LIMIT = 5;
const RECENT = 30 * 86_400_000; // "30 วันล่าสุด" for the averages
const MONTH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const day = (clock: number) => { const d = new Date(clock); return `${d.getUTCDate()} ${MONTH[d.getUTCMonth()]}`; };

type Kind = 'stale' | 'doing' | 'waiting';
interface Item { t: ProjectTaskItem; s: Stint; kind: Kind; holders: string[] }
interface Done { t: ProjectTaskItem; s: Stint }
interface Avg { done: number; wait: number; work: number; review: number; total: number; sentBack: number }

function Avatar({ e, size = 26 }: { e?: Employee; size?: number }) {
  if (!e) return <span className="rounded-full bg-soft-2 shrink-0" style={{ width: size, height: size }} />;
  return e.avatar ? <img src={e.avatar} alt="" className="rounded-full object-cover shrink-0" style={{ width: size, height: size }} /> : <EmployeeAvatar name={e.name} sizePx={size} />;
}
// "5 วัน" → big number + small unit.
function Big({ ms }: { ms: number }) {
  const text = formatSpan(ms);
  if (!/^\d/.test(text)) return <b className="text-[14px] font-semibold">{text}</b>; // safety net — every span starts with a number now
  const [n, ...u] = text.split(' ');
  return <><b className="text-[19px] font-semibold tabular-nums">{n}</b><span className="text-[12.5px] font-medium"> {u.join(' ')}</span></>;
}

function average(list: Done[]): Avg | null {
  if (!list.length) return null;
  const sum = (f: (s: Stint) => number) => list.reduce((n, x) => n + f(x.s), 0);
  return { done: list.length, wait: sum((s) => s.waitMs) / list.length, work: sum((s) => s.workMs) / list.length, review: sum((s) => s.reviewMs) / list.length, total: sum((s) => s.totalMs) / list.length, sentBack: sum((s) => s.revisions) };
}

export default function WorkTimingView() {
  const { currentUser, projectTasks, projects, employees, orgDivisions } = useAppData();
  const offFor = useOffDaysFor(employees);
  const me = currentUser?.id ?? '';
  const role = currentUser?.accountType === 'executive' ? 'exec' : orgDivisions.some((d) => d.headEmployeeId === me || d.deputyEmployeeId === me) ? 'lead' : 'emp';
  const myDivisions = orgDivisions.filter((d) => d.headEmployeeId === me || d.deputyEmployeeId === me);
  const [scope, setScope] = useState<string>(''); // lead: a ฝ่าย name or 'me' · exec: a ฝ่าย name or '' (all)
  const [pick, setPick] = useState<string | null>(null);
  const [all, setAll] = useState<Kind | null>(null);
  const [avgOpen, setAvgOpen] = useState(false);
  const [timing, setTiming] = useState<TimingEvent[] | null>(null);
  const [failed, setFailed] = useState(false);
  const byId = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const nm = (id: string) => (id === me ? 'คุณ' : byId.get(id) ? displayName(byId.get(id)!) : 'ไม่ทราบ');

  const stepKey = projectTasks.map((t) => `${t.id}:${t.status}:${t.reviewStage ?? ''}`).join();
  useEffect(() => {
    let live = true;
    fetchTimingEvents().then((e) => { if (live) setTiming(e); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [stepKey]);

  // Each task's current doer stretch (open work) and every finished stretch of the last 30 days.
  const { items, finished } = useMemo(() => {
    const items: Item[] = []; const finished: Done[] = [];
    if (!timing) return { items, finished };
    const grouped = new Map<string, TimingEvent[]>();
    for (const ev of timing) { const g = grouped.get(ev.taskId); if (g) g.push(ev); else grouped.set(ev.taskId, [ev]); }
    const now = nowClock();
    for (const t of projectTasks) {
      const evs = grouped.get(t.id); if (!evs) continue; // deleted tasks never reach projectTasks
      const p = projects.find((x) => x.id === t.projectId);
      const stints = buildStints(evs, t.assigneeEmployeeIds, t.status === 'done', now, clockStart(t, p, isApprovalGated(p?.status)), offFor, t.status);
      for (const s of stints) if (s.done && s.doers.length && s.endedAt !== undefined && now - s.endedAt <= RECENT) finished.push({ t, s });
      const s = stints[stints.length - 1];
      if (!s || !s.doers.length || s.done || s.handedOver || t.status === 'done') continue;
      if (s.phase === 'wait' && t.status === 'todo') items.push({ t, s, kind: 'stale', holders: s.doers });
      else if (s.phase === 'work') items.push({ t, s, kind: 'doing', holders: s.doers });
      else if (s.phase === 'review') {
        const holders = (t.reviewStage ?? 1) >= 2 ? (t.fromExecutiveId ? [t.fromExecutiveId] : []) : t.reviewerEmployeeIds ?? [];
        items.push({ t, s, kind: 'waiting', holders });
      }
    }
    return { items, finished };
  }, [timing, projectTasks, projects, offFor]);

  // Who this view is about.
  const active = (e: Employee) => e.isActive !== false && e.accountType !== 'executive';
  const leadScope = scope || myDivisions[0]?.name || '';
  const team = role === 'lead' ? (leadScope === 'me' ? [me] : employees.filter((e) => e.division === leadScope && e.isActive !== false).map((e) => e.id))
    : role === 'exec' && scope ? employees.filter((e) => e.division === scope && active(e)).map((e) => e.id) : [];
  const inScope = (it: Item) => role === 'emp' ? it.s.doers.includes(me)
    : role === 'lead' ? it.s.doers.some((d) => team.includes(d)) || it.holders.includes(me)
    : !scope || it.s.doers.some((d) => team.includes(d));
  const scoped = items.filter(inScope);
  const shown = pick ? scoped.filter((it) => it.s.doers.includes(pick) || it.holders.includes(pick)) : scoped;
  const of = (k: Kind, list = shown) => list.filter((it) => it.kind === k).sort((a, b) => b.s.phaseMs - a.s.phaseMs);
  const doneOf = (ids: string[]) => finished.filter((f) => f.s.doers.some((d) => ids.includes(d)));

  if (failed) return <p className="text-sm text-ink-3">โหลดข้อมูลระยะเวลาไม่สำเร็จ</p>;
  if (!timing) return <p className="text-sm text-ink-3">กำลังโหลด…</p>;

  // ── pieces ──
  const waitingLabel = (it: Item) => it.holders.length ? `รอ${nm(it.holders[0])}${(it.t.reviewStage ?? 1) >= 2 ? 'อนุมัติ' : 'ตรวจ'}มาแล้ว` : 'รอผู้บริหารอนุมัติมาแล้ว';
  const Row = ({ it }: { it: Item }) => {
    const doer = it.s.doers[0];
    const stuck = it.kind === 'stale' && it.s.phaseMs > STUCK;
    const label = it.kind === 'stale' ? 'ยังไม่เริ่มมา' : it.kind === 'doing' ? (needsRevision(it.t) ? 'แก้มาแล้ว' : 'ทำงานมา') : waitingLabel(it);
    const started = it.s.startedAt !== undefined ? ` → เริ่ม ${day(it.s.startedAt)}` : '';
    const sub = it.kind === 'stale' ? `ได้รับ ${day(it.s.assignedAt)} · ยังไม่กดเริ่ม`
      : `${it.kind === 'waiting' ? `ของ${nm(doer)} · ` : ''}ได้รับ ${day(it.s.assignedAt)}${started}${it.kind === 'doing' && needsRevision(it.t) ? ' · ถูกส่งกลับให้แก้' : ''}`;
    return (
      <button type="button" onClick={() => openTaskPopup(it.t.id)} data-task-id={it.t.id}
        className="w-full grid grid-cols-[28px_minmax(0,1fr)_auto] gap-2.5 items-center px-4 py-2.5 border-b border-line last:border-b-0 text-left hover:bg-soft cursor-pointer"
        style={stuck ? { backgroundColor: TONE.late.bg } : undefined}>
        <Avatar e={byId.get(doer)} size={28} />
        <span className="min-w-0">
          <span className="block text-[13px] font-medium text-ink truncate">{role !== 'emp' && `${nm(doer)} · `}{it.t.title}</span>
          <span className="block text-[12px] text-ink-3 truncate">{sub}</span>
          {it.kind !== 'stale' && <span className="block text-[12px] truncate" style={it.s.waitMs > STUCK ? { color: TONE.late.fg } : { color: 'var(--color-ink-3)' }}>ใช้เวลากว่าจะเริ่ม {formatSpan(it.s.waitMs)}</span>}
          {it.kind === 'doing' && isOverdue(it.t) && <span className="block text-[12px] font-medium truncate" style={{ color: TONE.late.fg }}>ล่าช้า {-daysUntil(it.t.dueDateISO!)} วัน · เลยกำหนดส่งแล้ว</span>}
        </span>
        <span className="text-right leading-tight whitespace-nowrap" style={stuck ? { color: TONE.late.fg } : undefined}>
          <small className="block text-[11.5px] text-ink-3" style={stuck ? { color: TONE.late.fg } : undefined}>{label}</small>
          <Big ms={it.s.phaseMs} />
        </span>
      </button>
    );
  };
  const GROUPS: [Kind, string, string, string][] = [
    ['stale', 'ยังไม่เริ่มงาน', 'ได้รับงานแล้ว แต่ยังไม่กดเริ่ม', TONE.late.dot],
    ['doing', 'กำลังทำ', 'นับจากวันที่กดเริ่ม (หรือวันที่ถูกส่งกลับให้แก้)', TONE.work.dot],
    ['waiting', 'รอคนอื่น', 'ส่งงานแล้ว รอผู้ตรวจ / ผู้บริหาร', TONE.review.dot],
  ];
  const groups = (
    <div className="grid grid-cols-1 xl:grid-cols-3 gap-3.5">
      {GROUPS.map(([k, title, desc, dot]) => {
        const xs = of(k);
        return (
          <section key={k} className={`${CARD} flex flex-col overflow-hidden`}>
            <div className="px-4 pt-3.5 pb-2.5 border-b border-line">
              <h3 className="flex items-center gap-2 text-[15px] font-bold text-ink"><i className="w-2.5 h-2.5 rounded-[3px]" style={{ backgroundColor: dot }} />{title}
                <span className="ml-auto flex items-center gap-1 text-[12.5px] font-medium text-ink-3">{xs.length} งาน
                  {xs.length > LIMIT && <>· <button type="button" onClick={() => setAll(k)} className={LINK}>ดูทั้งหมด <ChevronRight size={14} /></button></>}</span>
              </h3>
              <p className="text-[12.5px] text-ink-3 mt-0.5">{desc}</p>
            </div>
            {xs.length ? xs.slice(0, LIMIT).map((it) => <Row key={it.t.id} it={it} />) : <p className="px-4 py-5 text-[13px] text-ink-3">{k === 'stale' ? 'ทุกงานเริ่มแล้ว' : 'ไม่มีงาน'}</p>}
          </section>
        );
      })}
    </div>
  );

  // People (or ฝ่าย) rows: how much sits where right now · worst ดอง first. Cards on phones.
  const Cell = ({ xs, warn, label }: { xs: Item[]; warn?: boolean; label: string }) => {
    if (!xs.length) return <div className="min-w-0 md:text-center px-1.5"><span className="md:hidden block text-[11px] text-ink-3">{label}</span><span className="text-ink-3">—</span></div>;
    const mx = Math.max(...xs.map((x) => x.s.phaseMs)); const bad = warn && mx > STUCK;
    return (
      <div className="min-w-0 rounded-lg md:text-center px-1.5 py-1" style={bad ? { backgroundColor: TONE.late.bg, color: TONE.late.fg } : undefined}>
        <span className="md:hidden block text-[11px] text-ink-3">{label}</span>
        <b className="block font-semibold tabular-nums">{xs.length} งาน</b>
        <small className="block text-[11.5px] truncate" style={bad ? undefined : { color: 'var(--color-ink-3)' }}>นานสุด {formatSpan(mx)}</small>
      </div>
    );
  };
  const COLS = 'grid grid-cols-2 md:grid-cols-[minmax(0,1.5fr)_repeat(5,minmax(0,1fr))] gap-x-3 gap-y-2 items-center';
  const matrix = (title: string, sub: string, rows: { key: string; head: React.ReactNode; ids: string[]; avg: number | null }[], onPick: (k: string) => void, on: string | null) => (
    <section className={`${CARD} overflow-hidden`}>
      <div className={CARD_H}><div><h2 className={CARD_TITLE}>{title}</h2><p className="text-[12.5px] text-ink-3 mt-0.5">{sub}</p></div></div>
      <div className={`${COLS} hidden md:grid px-4 py-2 bg-soft border-y border-line text-[12px] text-ink-3`}>
        <span /><span className="text-center leading-tight">ยังไม่เริ่มงาน<br />ได้รับแล้ว ยังไม่กดเริ่ม</span><span className="text-center">กำลังทำ</span><span className="text-center">ส่งแล้ว รอคนอื่น</span><span className="text-center">งานรอเขาตรวจ/อนุมัติ</span><span className="text-center leading-tight">กว่าจะเริ่มเฉลี่ย<br />30 วันล่าสุด</span>
      </div>
      {rows.map((r) => {
        const mine = items.filter((it) => it.s.doers.some((d) => r.ids.includes(d)));
        const check = items.filter((it) => it.kind === 'waiting' && it.holders.some((h) => r.ids.includes(h)));
        return (
          <button key={r.key} type="button" onClick={() => onPick(r.key)}
            className={`${COLS} w-full px-4 py-2.5 border-b border-line last:border-b-0 text-left text-[13px] cursor-pointer ${on === r.key ? 'bg-brand-soft' : 'hover:bg-soft'}`}>
            <span className="col-span-2 md:col-span-1 min-w-0">{r.head}</span>
            <Cell xs={mine.filter((x) => x.kind === 'stale')} warn label="ยังไม่เริ่มงาน" />
            <Cell xs={mine.filter((x) => x.kind === 'doing')} label="กำลังทำ" />
            <Cell xs={mine.filter((x) => x.kind === 'waiting')} label="ส่งแล้ว รอคนอื่น" />
            <Cell xs={check} warn label="รอเขาตรวจ/อนุมัติ" />
            <span className="min-w-0 md:text-center tabular-nums"><span className="md:hidden block text-[11px] text-ink-3">กว่าจะเริ่มเฉลี่ย 30 วัน</span>{r.avg === null ? <span className="text-ink-3">—</span> : formatSpan(r.avg)}</span>
          </button>
        );
      })}
    </section>
  );
  const worstStale = (ids: string[]) => Math.max(0, ...items.filter((it) => it.kind === 'stale' && it.s.doers.some((d) => ids.includes(d))).map((it) => it.s.phaseMs));
  const personRows = (ids: string[]) => ids.map((id) => ({ key: id, ids: [id], avg: average(doneOf([id]))?.wait ?? null,
    head: <span className="flex items-center gap-2 min-w-0"><Avatar e={byId.get(id)} /><span className="truncate font-medium">{nm(id)}</span></span> }))
    .sort((a, b) => worstStale(b.ids) - worstStale(a.ids));

  // Averages of finished work (30 days) — per person, or คุณ vs ฝ่ายเฉลี่ย for an employee.
  const avgTable = (rows: { key: string; label: string; strong?: boolean; avg: Avg | null; reviewing?: number | null }[], withReview: boolean) => {
    const mx = Math.max(1, ...rows.map((r) => r.avg?.wait ?? 0));
    return (
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] table-fixed text-[13px] border-collapse">
          <colgroup><col className="w-[18%]" /><col className="w-[22%]" /><col /><col /><col /><col />{withReview && <col />}</colgroup>
          <thead><tr className="text-[12px] text-ink-3 bg-soft border-y border-line">
            <th className="pl-4 pr-2 py-2 text-left font-medium" /><th className="px-2 py-2 text-left font-medium leading-tight">กว่าจะเริ่มเฉลี่ย<br /><span className="font-normal">ได้รับ → กดเริ่ม</span></th>
            <th className="px-2 py-2 font-medium leading-tight">ทำงานเฉลี่ย<br /><span className="font-normal">เริ่ม → ส่ง</span></th><th className="px-2 py-2 font-medium">รอตรวจเฉลี่ย</th><th className="px-2 py-2 font-medium">รวมต่องาน</th><th className="px-2 py-2 font-medium">ถูกส่งกลับแก้</th>
            {withReview && <th className="px-2 py-2 font-medium">ตรวจงานคนอื่น</th>}
          </tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-b border-line last:border-b-0">
                <td className={`pl-4 pr-2 py-2.5 truncate ${r.strong ? 'font-semibold text-ink' : 'text-ink-2'}`}>{r.label}</td>
                <td className="px-2 py-2.5">{r.avg ? <span className="flex items-center gap-2"><span className="h-2 rounded-full shrink-0" style={{ width: Math.max(4, (r.avg.wait / mx) * 90), backgroundColor: TONE.draft.dot, opacity: r.strong === false ? 0.5 : 1 }} /><span className="tabular-nums">{formatSpan(r.avg.wait)}</span></span> : <span className="text-ink-3">—</span>}</td>
                <td className="px-2 py-2.5 text-center tabular-nums">{r.avg ? formatSpan(r.avg.work) : '—'}</td>
                <td className="px-2 py-2.5 text-center tabular-nums">{r.avg ? formatSpan(r.avg.review) : '—'}</td>
                <td className="px-2 py-2.5 text-center tabular-nums">{r.avg ? formatSpan(r.avg.total) : '—'}</td>
                <td className="px-2 py-2.5 text-center tabular-nums">{r.avg ? `${r.avg.sentBack} ครั้ง` : '—'}</td>
                {withReview && <td className="px-2 py-2.5 text-center tabular-nums">{r.reviewing ? formatSpan(r.reviewing) : '—'}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };
  const reviewingAvg = (id: string) => { const xs = finished.filter((f) => (f.t.reviewerEmployeeIds ?? []).includes(id) && !f.s.doers.includes(id) && f.s.reviewMs > 0); return xs.length ? xs.reduce((n, f) => n + f.s.reviewMs, 0) / xs.length : null; };

  // ── KPIs (display only) ──
  const stale = of('stale', scoped), doing = of('doing', scoped), waiting = of('waiting', scoped);
  const scopeIds = role === 'emp' ? [me] : team.length ? team : employees.filter(active).map((e) => e.id);
  const avgAll = average(doneOf(scopeIds));
  const kpi: [string, string, string, boolean?][] = [
    ['งานที่ยังไม่เริ่มตอนนี้', `${stale.length}`, stale[0] ? `นานสุด ${formatSpan(stale[0].s.phaseMs)}${role !== 'emp' ? ` · ${nm(stale[0].s.doers[0])}` : ''}` : 'ทุกงานเริ่มแล้ว', !!stale[0] && stale[0].s.phaseMs > STUCK],
    ['กำลังทำอยู่', `${doing.length}`, doing.length ? `ใช้เวลากว่าจะเริ่มเฉลี่ย ${formatSpan(doing.reduce((n, x) => n + x.s.waitMs, 0) / doing.length)}` : 'ไม่มี'],
    ['ส่งแล้ว รอคนอื่น', `${waiting.length}`, waiting[0] ? `นานสุด ${formatSpan(waiting[0].s.phaseMs)} · ${waitingLabel(waiting[0]).replace('มาแล้ว', '')}` : 'ไม่มี'],
    ['ทำเสร็จเฉลี่ย', avgAll ? formatSpan(avgAll.total) : '—', avgAll ? `ต่องาน · ในนั้นรอเริ่ม ${formatSpan(avgAll.wait)}` : 'ยังไม่มีงานเสร็จใน 30 วัน'],
  ];
  const myDiv = currentUser?.division;
  const divNames = orgDivisions.map((d) => d.name).filter((n) => employees.some((e) => e.division === n && active(e)));

  const avgTitle = role === 'emp' ? 'ค่าเฉลี่ยของคุณ เทียบกับฝ่าย' : 'ค่าเฉลี่ยรายคน';
  const avgBody = role === 'emp'
          ? avgTable([
            { key: 'me', label: 'คุณ', strong: true, avg: average(doneOf([me])) },
            { key: 'div', label: 'ฝ่ายเฉลี่ย', strong: false, avg: average(doneOf(employees.filter((e) => myDiv && e.division === myDiv && active(e)).map((e) => e.id))) },
          ], false)
          : avgTable(scopeIds.map((id) => ({ key: id, label: nm(id), avg: average(doneOf([id])), reviewing: reviewingAvg(id) })).sort((a, b) => (b.avg?.wait ?? -1) - (a.avg?.wait ?? -1)), true);

  return (
    <div className="space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[12.5px] text-ink-3">{role === 'emp' ? 'เห็นเฉพาะงานของคุณ' : role === 'lead' ? (leadScope === 'me' ? 'งานของคุณ และงานที่รอคุณตรวจ' : `ทั้ง${leadScope}`) : scope || 'ทั้งบริษัท'} · นับเฉพาะเวลางาน จ.–ศ. 9:00–18:00 · กดที่งานเพื่อดูไทม์ไลน์</p>
        {role === 'lead' && (
          <GlassSegment role="tablist" aria-label="ดูของ" className="inline-flex gap-1 p-1 rounded-[11px] bg-soft border border-line">
            {[...myDivisions.map((d) => ({ v: d.name, l: `ทั้ง${d.name}` })), { v: 'me', l: 'ของฉัน' }].map((o) => (
              <button key={o.v} type="button" role="tab" aria-selected={leadScope === o.v} onClick={() => { setScope(o.v); setPick(null); }}
                className={`h-7 px-3 rounded-lg text-[12.5px] font-semibold transition-colors ${leadScope === o.v ? 'text-brand-ink' : 'text-ink-2 hover:text-ink cursor-pointer'}`}>{o.l}</button>
            ))}
          </GlassSegment>
        )}
        {role === 'exec' && (
          <select aria-label="ฝ่าย" value={scope} onChange={(e) => { setScope(e.target.value); setPick(null); }} className="h-8 px-2.5 rounded-[9px] border border-line-2 bg-white text-[13px] text-ink">
            <option value="">ทุกฝ่าย</option>{divNames.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        )}
      </div>

      <section className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        {kpi.map(([l, v, note, bad]) => (
          <div key={l} className={`${CARD} px-4 py-3.5`} style={bad ? { borderColor: TONE.late.dot } : undefined}>
            <span className="block text-[13px] text-ink-2">{l}</span>
            <b className="block text-[24px] leading-tight font-semibold text-ink tabular-nums" style={bad ? { color: TONE.late.fg } : undefined}>{v}<small className="text-[12.5px] font-normal text-ink-3"> {l === 'ทำเสร็จเฉลี่ย' ? '' : 'งาน'}</small></b>
            <span className="block mt-1.5 pt-1.5 border-t border-dashed border-line text-[12px] text-ink-3 truncate" style={bad ? { color: TONE.late.fg } : undefined}>{note}</span>
          </div>
        ))}
      </section>

      {role === 'exec' && (
        <>
          {matrix('รายฝ่าย · ฝ่ายไหนมีงานยังไม่เริ่ม', 'กดฝ่ายเพื่อดูรายคน', divNames.map((n) => {
            const ids = employees.filter((e) => e.division === n && active(e)).map((e) => e.id);
            const head = orgDivisions.find((d) => d.name === n)?.headEmployeeId;
            return { key: n, ids, avg: average(doneOf(ids))?.wait ?? null,
              head: <span className="flex items-center gap-2 min-w-0">{head && <Avatar e={byId.get(head)} />}<span className="min-w-0"><b className="block font-semibold truncate">{n}</b><span className="block text-[12px] text-ink-3 truncate">{ids.length} คน{head ? ` · หัวหน้า ${nm(head)}` : ''}</span></span></span> };
          }), (k) => { setScope(scope === k ? '' : k); setPick(null); }, scope || null)}
          <section className={`${CARD} overflow-hidden`}>
            <div className="px-4 pt-3.5 pb-2.5 border-b border-line">
              <h3 className="flex items-center gap-2 text-[15px] font-bold text-ink"><i className="w-2.5 h-2.5 rounded-[3px]" style={{ backgroundColor: TONE.late.dot }} />ยังไม่เริ่มนานสุดในบริษัท<span className="ml-auto text-[12.5px] font-medium text-ink-3">5 อันดับ</span></h3>
              <p className="text-[12.5px] text-ink-3 mt-0.5">ได้รับงานแล้ว แต่ยังไม่กดเริ่ม</p>
            </div>
            {of('stale', items).slice(0, LIMIT).map((it) => <Row key={it.t.id} it={it} />)}
            {!of('stale', items).length && <p className="px-4 py-5 text-[13px] text-ink-3">ทุกงานเริ่มแล้ว</p>}
          </section>
        </>
      )}
      {team.length > 0 && matrix(role === 'lead' ? 'คนในทีม · ตอนนี้ใครยังไม่เริ่มงาน' : `คนใน${scope}`, 'เรียงจากงานที่ยังไม่เริ่มนานสุด · กดชื่อเพื่อดูงานของคนนั้น', personRows(team), (k) => setPick(pick === k ? null : k), pick)}

      {role !== 'emp' && (
        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <h3 className="text-[16px] font-bold text-ink">{pick ? `งานของ${nm(pick)}` : role === 'lead' ? 'งานทั้งหมดของทีม' : scope ? `งานทั้งหมดของ${scope}` : 'งานทั้งหมดในบริษัท'}</h3>
          {pick ? <button type="button" onClick={() => setPick(null)} className="inline-flex items-center gap-1 h-6 px-2.5 rounded-full bg-soft-2 text-[12px] text-ink-2 hover:text-ink cursor-pointer">ดูทุกคน <X size={12} /></button>
            : <span className="text-[12.5px] text-ink-3">{team.length ? 'กดชื่อคนในตารางด้านบนเพื่อดูเฉพาะงานของคนนั้น' : 'กดฝ่ายในตารางด้านบนเพื่อดูรายคน'}</span>}
        </div>
      )}
      {groups}

      {/* Phones: the averages table was cramped — the card is a one-line "ดูรายละเอียด" that opens it in a panel (ผู้ใช้ 2569-12-09). */}
      <section className={`${CARD} overflow-hidden`}>
        <div className={CARD_H}><h2 className={CARD_TITLE}>{avgTitle}</h2><span className="text-[12px] text-ink-3 max-sm:hidden">งานที่เสร็จ 30 วันล่าสุด</span>
          <button type="button" onClick={() => setAvgOpen(true)} className="sm:hidden shrink-0 inline-flex items-center gap-0.5 h-8 pl-2.5 pr-1.5 rounded-lg border border-line-2 bg-white text-[12px] font-semibold text-ink-2 hover:text-ink cursor-pointer">ดูรายละเอียด <ChevronRight size={14} /></button></div>
        <div className="max-sm:hidden">{avgBody}</div>
      </section>
      <SidePanel open={avgOpen} onClose={() => setAvgOpen(false)} labelledBy="timing-avg-title" z="z-40"
        className="relative h-full w-full sm:w-[480px] bg-white shadow-2xl flex flex-col sm:rounded-l-3xl overflow-hidden">
        <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3.5 border-b border-line">
          <div><h2 id="timing-avg-title" className="text-[18px] font-bold text-ink">{avgTitle}</h2><p className="text-[12.5px] text-ink-3 mt-0.5">งานที่เสร็จ 30 วันล่าสุด</p></div>
          <button type="button" onClick={() => setAvgOpen(false)} aria-label="ปิด" className="w-8 h-8 grid place-items-center rounded-lg text-ink-3 hover:text-ink hover:bg-soft cursor-pointer"><X size={18} /></button>
        </div>
        <div className="flex-1 overflow-y-auto">{avgBody}</div>
      </SidePanel>

      <SidePanel open={all !== null} onClose={() => setAll(null)} labelledBy="timing-all-title" z="z-40"
        className="relative h-full w-full sm:w-[480px] bg-white shadow-2xl flex flex-col sm:rounded-l-3xl overflow-hidden">
        {all && (() => { const g = GROUPS.find(([k]) => k === all)!; const xs = of(all); return (
          <>
            <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3.5 border-b border-line">
              <div><h2 id="timing-all-title" className="flex items-center gap-2 text-[18px] font-bold text-ink"><i className="w-2.5 h-2.5 rounded-[3px]" style={{ backgroundColor: g[3] }} />{g[1]} · {xs.length} งาน</h2>
                <p className="text-[12.5px] text-ink-3 mt-0.5">{g[2]} · เรียงจากนานสุด</p></div>
              <button type="button" onClick={() => setAll(null)} aria-label="ปิด" className="w-8 h-8 grid place-items-center rounded-lg text-ink-3 hover:text-ink hover:bg-soft cursor-pointer"><X size={18} /></button>
            </div>
            <div className="flex-1 overflow-y-auto">{xs.map((it) => <Row key={it.t.id} it={it} />)}</div>
          </>
        ); })()}
      </SidePanel>
    </div>
  );
}
