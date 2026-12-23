import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { CalendarOff, ChevronLeft, ChevronRight, Plus, X } from 'lucide-react';
import { useHolidays, useHolidaysState } from '../lib/holidays';
import HolidayPanel from './HolidayPanel';
import { Meeting } from '../types';
import { useAppData } from '../context/AppDataContext';
import { isResponsibleForProject } from '../lib/ownership';
import { needsRevision, todayISO } from '../lib/myWork';
import { openTaskPopup } from '../lib/taskPopup';
import { useEscapeToClose } from '../lib/useEscapeToClose';
import ScheduleMeetingModal from './projectBoard/ScheduleMeetingModal';
import CancelMeetingModal from './projectBoard/CancelMeetingModal';
import MeetingDetailModal from './projectBoard/MeetingDetailModal';
import { BTN, BTN_PRI, BTN_SM, CARD, CARD_H, CARD_SUB, CARD_TITLE, LINK } from './ui/wp';
import EmployeeAvatar from './EmployeeAvatar';
import RedCount from './ui/RedCount';
import { isPendingMeeting } from '../lib/pendingWork';
import YearView from './calendar/YearView';
import GlassSegment from './ui/GlassSegment';

// ปฏิทินและตารางเวลา — exactly the mockup (2569-11-24): a month grid (meetings / task due dates /
// project end dates) on the left; on the right the picked day's items and "งานใกล้ถึงกำหนด" (next 7
// days), which grows with its content but never past the calendar — what doesn't fit goes behind
// "ดูอีก N งาน" / "ดูทั้งหมด". Shows my own items (ผู้บริหาร: everyone's).

type Kind = 'm' | 't' | 'r' | 'p';
interface Item { key: string; kind: Kind; title: string; sub: string; color: string; who?: string; open: () => void }
// Calm pastel set (mockup 2569-11-26): ประชุม ฟ้า · ส่งงาน ชมพู · ต้องแก้ไข เหลือง · สิ้นสุดโครงการ เขียวอมฟ้า.
const KIND_STYLE: Record<Kind, { bg: string; fg: string; dot: string; label: string }> = {
  m: { bg: '#E9F0FD', fg: '#1E4FB8', dot: '#3D74E0', label: 'ประชุม' },
  t: { bg: '#FDEDF0', fg: '#B4364E', dot: '#E0566F', label: 'กำหนดส่งงาน' },
  r: { bg: '#FFF3DF', fg: '#94560A', dot: '#E59A1A', label: 'ต้องแก้ไข' },
  p: { bg: '#E2F5F2', fg: '#00796B', dot: '#00A99D', label: 'สิ้นสุดโครงการ' },
};
const WEEKDAYS = ['จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.', 'อา.'];
const MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const DAYS = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
const pad = (n: number) => String(n).padStart(2, '0');
const isoOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dateOf = (iso: string) => new Date(`${iso}T00:00:00`);
const fullDate = (iso: string) => { const d = dateOf(iso); return `วัน${DAYS[d.getDay()]}ที่ ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear() + 543}`; };
const dayDiff = (iso: string, from: string) => Math.round((dateOf(iso).getTime() - dateOf(from).getTime()) / 86400000);
const dueText = (iso: string, today: string) => { const n = dayDiff(iso, today); return n === 0 ? 'ครบกำหนดวันนี้' : n === 1 ? 'พรุ่งนี้' : n < 0 ? `เลย ${-n} วัน` : `อีก ${n} วัน`; };

const UPCOMING_STACKED_CAP = 5; // one column (narrow screens): the list isn't beside the calendar, so just cap it

export default function CalendarView() {
  const { orgSections, meetings, projects, projectTasks, employees, currentUser, handleAddMeeting, handleUpdateMeeting, handleRefreshMeeting, setTaskSelectedProjectId, setTaskSelectedTab } = useAppData();
  const navigate = useNavigate();
  const me = currentUser?.id ?? '';
  const isExec = currentUser?.accountType === 'executive';
  const today = todayISO();
  // red count on today's cell: my meetings today not started yet (same rule as the sidebar badge, ผู้ใช้ 2569-12-15)
  const meetingsLeft = me ? meetings.filter((m) => isPendingMeeting(m, me)).length : 0;
  const [month, setMonth] = useState(today.slice(0, 7));
  const [selDay, setSelDay] = useState(today);
  // เดือน | ปี (ผู้ใช้ 23 ธ.ค. 2569: ดูทั้งปีแบบ Google Calendar)
  const [view, setView] = useState<'month' | 'year'>('month');
  const [scheduling, setScheduling] = useState(false);
  const [editingMeeting, setEditingMeeting] = useState<Meeting | null>(null);
  const [viewingMeeting, setViewingMeeting] = useState<Meeting | null>(null);
  const [cancellingMeeting, setCancellingMeeting] = useState<Meeting | null>(null);
  // /calendar?meeting=<id> (from a LINE card / notification) → that day, with the meeting open.
  const [params, setParams] = useSearchParams();
  const meetingParam = params.get('meeting');
  // /calendar?new=meeting-repeat (สร้างใหม่ → งานประจำ → ประชุมประจำ) → the meeting form, set to repeat.
  const [startRepeating, setStartRepeating] = useState(false);
  useEffect(() => {
    if (params.get('new') !== 'meeting-repeat') return;
    setStartRepeating(true); setScheduling(true);
    setParams((p) => { p.delete('new'); return p; }, { replace: true });
  }, [params]); // eslint-disable-line react-hooks/exhaustive-deps
  const fetchedMeetingRef = useRef<string | null>(null);
  useEffect(() => {
    if (!meetingParam) return;
    const m = meetings.find((x) => x.id === meetingParam);
    if (!m) {
      if (fetchedMeetingRef.current !== meetingParam) {
        fetchedMeetingRef.current = meetingParam;
        void handleRefreshMeeting(meetingParam);
      }
      return;
    }
    setMonth(m.date.slice(0, 7)); setSelDay(m.date); setViewingMeeting(m);
    setParams((p) => { p.delete('meeting'); return p; }, { replace: true });
  }, [meetingParam, meetings]); // eslint-disable-line react-hooks/exhaustive-deps
  const [allOpen, setAllOpen] = useState(false);
  // วันหยุดบริษัท (sql/074): shown on the calendar only.
  const { holidays } = useHolidays();
  const { canEditCompany: canSetHolidays } = useHolidaysState();
  const holidayOn = useMemo(() => new Map(holidays.map((h) => [h.date, h.name])), [holidays]);
  const [holidayOpen, setHolidayOpen] = useState(false);
  useEscapeToClose(allOpen, () => setAllOpen(false));

  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const nameOf = (id?: string) => { const e = employees.find((x) => x.id === id); return e ? (e.nickname || e.name) : ''; };
  const openProject = (id: string, tab?: string) => { setTaskSelectedTab(tab ?? null); setTaskSelectedProjectId(id); navigate('/tasks', { state: { backTo: { path: '/calendar', label: 'ปฏิทิน' } } }); };

  // Mine (executive: everyone's) — same default as before.
  const myMeetings = useMemo(() => meetings.filter((m) => m.status !== 'cancelled' && (isExec || m.createdBy === me || m.attendeeIds.includes(me))), [meetings, isExec, me]);
  const myTasks = useMemo(() => projectTasks.filter((t) => t.status !== 'done' && t.dueDateISO && (isExec || t.assigneeEmployeeIds.includes(me))), [projectTasks, isExec, me]);
  const myProjects = useMemo(() => projects.filter((p) => p.endDateISO && p.status !== 'completed' && p.status !== 'cancelled' && (isExec || isResponsibleForProject(p, me))), [projects, isExec, me]);

  const itemsOn = (iso: string): Item[] => [
    ...myMeetings.filter((m) => m.date === iso).sort((a, b) => a.startTime.localeCompare(b.startTime)).map((m): Item => ({
      key: `m${m.id}`, kind: 'm', title: m.title, color: KIND_STYLE.m.dot, who: m.createdBy,
      sub: `${m.startTime}${m.endTime ? `–${m.endTime}` : ''} · ${m.projectId ? projectById.get(m.projectId)?.title ?? 'ประชุม' : m.location || 'หัวข้อใหม่'}`,
      open: () => setViewingMeeting(m),
    })),
    ...myTasks.filter((t) => t.dueDateISO === iso).map((t): Item => ({
      key: `t${t.id}`, kind: needsRevision(t) ? 'r' : 't', title: t.title, color: needsRevision(t) ? KIND_STYLE.r.dot : KIND_STYLE.t.dot, who: projectById.get(t.projectId)?.ownerEmployeeIds[0],
      sub: `งาน · ${projectById.get(t.projectId)?.title ?? ''}${t.assigneeEmployeeIds[0] ? ` · ${nameOf(t.assigneeEmployeeIds[0])}` : ''}`,
      open: () => openTaskPopup(t.id),
    })),
    ...myProjects.filter((p) => p.endDateISO === iso).map((p): Item => ({
      key: `p${p.id}`, kind: 'p', title: `สิ้นสุด: ${p.title}`, color: KIND_STYLE.p.dot, who: p.ownerEmployeeIds[0], sub: 'โครงการ · วันสิ้นสุด', open: () => openProject(p.id),
    })),
  ];

  const [y, mo] = month.split('-').map(Number);
  const first = new Date(y, mo - 1, 1);
  const start = new Date(y, mo - 1, 1 - ((first.getDay() + 6) % 7));
  const days = Array.from({ length: 42 }, (_, i) => isoOf(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)));
  const [dir, setDir] = useState(0);
  const shiftMonth = (d: number) => { setDir(d); const n = new Date(y, mo - 1 + d, 1); setMonth(`${n.getFullYear()}-${pad(n.getMonth() + 1)}`); };
  const monthItems = days.filter((d) => d.slice(0, 7) === month).flatMap((d) => itemsOn(d));
  const goToday = () => { setMonth(today.slice(0, 7)); setSelDay(today); };
  const shiftYear = (d: number) => setMonth(`${y + d}-${pad(mo)}`);
  // Year view: which colours each day gets (built once, not 365 × itemsOn).
  const yearDots = useMemo(() => {
    if (view !== 'year') return new Map<string, string[]>();
    const map = new Map<string, string[]>();
    const add = (iso: string | undefined, c: string) => { if (!iso || !iso.startsWith(String(y))) return; const a = map.get(iso) ?? []; if (!a.includes(c)) a.push(c); map.set(iso, a); };
    myMeetings.forEach((m) => add(m.date, KIND_STYLE.m.dot));
    myTasks.forEach((t) => add(t.dueDateISO, needsRevision(t) ? KIND_STYLE.r.dot : KIND_STYLE.t.dot));
    myProjects.forEach((p) => add(p.endDateISO, KIND_STYLE.p.dot));
    return map;
  }, [view, y, myMeetings, myTasks, myProjects]);

  const sel = itemsOn(selDay);
  const upcoming = useMemo(
    () => myTasks.filter((t) => { const n = dayDiff(t.dueDateISO!, today); return n >= 0 && n <= 7; }).sort((a, b) => a.dueDateISO!.localeCompare(b.dueDateISO!)),
    [myTasks, today]
  );

  // Fit "งานใกล้ถึงกำหนด" to the calendar's height: show as many rows as fit, the rest behind a button.
  const calRef = useRef<HTMLElement>(null);
  const colRef = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(upcoming.length);
  useLayoutEffect(() => {
    const fit = () => {
      const cal = calRef.current, col = colRef.current;
      if (!cal || !col) return;
      const stacked = col.getBoundingClientRect().top >= cal.getBoundingClientRect().bottom - 1;
      if (stacked) { setShown(Math.min(upcoming.length, UPCOMING_STACKED_CAP)); return; }
      const rows = [...col.querySelectorAll<HTMLElement>('[data-up]')];
      const limit = cal.getBoundingClientRect().bottom;
      // Measure with everything shown, then drop rows from the bottom until the column fits.
      let n = rows.length;
      const over = () => col.getBoundingClientRect().bottom > limit + 1;
      rows.forEach((r) => { r.hidden = false; });
      const more = col.querySelector<HTMLElement>('[data-more]');
      if (more) more.hidden = !over();
      while (n > 1 && over()) { n--; rows[n].hidden = true; if (more) more.hidden = false; }
      rows.forEach((r, idx) => { r.hidden = idx >= n; });
      if (more) more.hidden = n >= rows.length;
      setShown(n);
    };
    fit();
    const ro = new ResizeObserver(fit);
    if (calRef.current) ro.observe(calRef.current);
    window.addEventListener('resize', fit);
    return () => { ro.disconnect(); window.removeEventListener('resize', fit); };
  }, [upcoming.length, selDay, month, sel.length, view]);
  const hiddenCount = upcoming.length - shown;

  const upRow = (t: (typeof upcoming)[number], i: number, inList = false, hide = false) => (
    <div key={t.id} data-up={inList ? '' : undefined} hidden={hide} className="grid grid-cols-[4px_minmax(0,1fr)_auto] gap-3 items-center py-[11px] border-t border-line first:border-t-0" style={{ animationDelay: `${i * 50}ms` }}>
      <span className="self-stretch rounded-[3px]" style={{ backgroundColor: needsRevision(t) ? KIND_STYLE.r.dot : KIND_STYLE.t.dot }} />
      <span className="min-w-0">
        <b className="block text-[13.5px] font-semibold text-ink truncate">{t.title}</b>
        <small className="block text-[12px] text-ink-3 truncate">{dueText(t.dueDateISO!, today)} · {projectById.get(t.projectId)?.title ?? ''}</small>
      </span>
      <button type="button" className={BTN_SM} onClick={() => openTaskPopup(t.id)} data-task-id={t.id}>ดูงาน</button>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex justify-end gap-2 -mt-1">
        {/* เฉพาะหัวหน้าฝ่าย/ผู้แทน + ผู้บริหาร · คนอื่นดูวันหยุดทั้งปีได้จากการ์ด "วันหยุดเดือนนี้" → ทั้งปี */}
        {canSetHolidays && <button type="button" className={BTN} onClick={() => setHolidayOpen(true)}><CalendarOff size={15} /> สร้างวันหยุด</button>}
        <button type="button" className={BTN_PRI} onClick={() => setScheduling(true)}><Plus size={16} /> นัดประชุม</button>
      </div>

      <div className="grid grid-cols-1 min-[1181px]:grid-cols-[minmax(0,1fr)_320px] gap-3.5 items-start">
        <section ref={calRef} className={`${CARD} overflow-hidden flex flex-col`}>
          <div className="flex items-center gap-2 px-4 pt-3.5 pb-1.5">
            <button type="button" onClick={() => (view === 'year' ? shiftYear(-1) : shiftMonth(-1))} aria-label={view === 'year' ? 'ปีก่อน' : 'เดือนก่อน'} className="w-9 h-9 rounded-[10px] flex items-center justify-center text-ink-2 hover:bg-soft cursor-pointer"><ChevronLeft size={18} /></button>
            <h3 className="text-[17px] font-bold text-ink min-w-[110px] sm:min-w-[150px] text-center">{view === 'year' ? `ปี ${y + 543}` : `${MONTHS[mo - 1]} ${y + 543}`}</h3>
            <button type="button" onClick={() => (view === 'year' ? shiftYear(1) : shiftMonth(1))} aria-label={view === 'year' ? 'ปีถัดไป' : 'เดือนถัดไป'} className="w-9 h-9 rounded-[10px] flex items-center justify-center text-ink-2 hover:bg-soft cursor-pointer"><ChevronRight size={18} /></button>
            <button type="button" onClick={() => { setDir(0); goToday(); }} className={`${BTN_SM} ml-1 whitespace-nowrap max-sm:px-2.5`}>วันนี้</button>
            <GlassSegment pillClassName="rounded-[8px] bg-white shadow-[0_1px_2px_rgba(11,27,54,.12)]" role="tablist" aria-label="มุมมอง" className="ml-auto inline-flex p-0.5 rounded-[10px] bg-soft-2">
              {([['month', 'เดือน'], ['year', 'ปี']] as const).map(([k, l]) => (
                <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => { setDir(0); setView(k); }}
                  className={`h-7 px-3 rounded-[8px] text-[12.5px] font-semibold cursor-pointer transition-colors ${view === k ? 'text-brand-ink' : 'text-ink-3 hover:text-ink'}`}>{l}</button>
              ))}
            </GlassSegment>
          </div>
          {view === 'year' ? (
            <YearView year={y} months={MONTHS} today={today} selDay={selDay} dots={yearDots} holidayOn={holidayOn}
              onPickDay={(iso) => { setSelDay(iso); setMonth(iso.slice(0, 7)); }}
              onOpenMonth={(m) => { setDir(0); setMonth(m); setView('month'); }} />
          ) : (
          <div className="grid grid-cols-7 gap-1 sm:gap-1.5 px-2 sm:px-3.5 pb-3.5" role="grid" aria-label={`${MONTHS[mo - 1]} ${y + 543}`}>
            {WEEKDAYS.map((d) => <div key={d} className="py-1.5 text-center text-[12px] font-medium text-ink-3">{d}</div>)}
            <AnimatePresence mode="popLayout" initial={false}>
            {days.map((iso) => {
              const its = itemsOn(iso);
              const out = iso.slice(0, 7) !== month;
              const isToday = iso === today, isSel = iso === selDay;
              const hol = holidayOn.get(iso);
              return (
                <motion.button
                  key={`${month}-${iso}`}
                  initial={dir ? { opacity: 0, x: dir * 24 } : false}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: 0.32, ease: [0.22, 0.61, 0.36, 1] }}
                  type="button"
                  onClick={() => setSelDay(iso)}
                  aria-label={`${fullDate(iso)}${hol ? ` วันหยุด ${hol}` : ''} ${its.length} รายการ`}
                  aria-pressed={isSel}
                  className={`relative ${isToday ? 'z-[1]' : ''} min-h-[52px] sm:min-h-[96px] p-1 sm:p-[7px] flex flex-col items-center sm:items-stretch gap-1 text-left min-w-0 rounded-xl border cursor-pointer transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-px hover:shadow-[0_8px_18px_-12px_rgba(11,27,54,.3)] ${out ? 'border-dashed border-line bg-transparent' : 'border-line bg-white hover:border-line-2'}`}
                >
                  {isSel && <motion.span initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15 }} className="absolute -inset-px rounded-xl border border-[#A9C4F5] bg-white shadow-[0_0_0_3px_rgba(0,102,255,.10)]" />}
                  {hol && !isSel && <span aria-hidden className={`absolute -inset-px rounded-xl border border-[#FBD5D5] bg-[#FEF5F5] ${out ? 'opacity-50' : ''}`} />}
                  <span className={`relative tabular-nums text-[12px] font-semibold w-6 h-6 grid place-items-center rounded-full ${isToday ? 'bg-brand-ink text-white' : hol ? 'text-[#B42318]' : out ? 'text-ink-3 opacity-55' : 'text-ink-2'}`}>{dateOf(iso).getDate()}</span>
                  {isToday && <RedCount n={meetingsLeft} label={`ประชุมวันนี้ที่ยังไม่ถึงเวลา ${meetingsLeft} นัด`} className="absolute z-10 -top-1.5 -right-1.5 sm:top-[7px] sm:right-[7px] max-sm:min-w-4 max-sm:h-4 max-sm:text-[10px] max-sm:ring-2 max-sm:ring-white" />}
                  {hol && <span className={`relative hidden sm:block text-[10.5px] leading-[1.5] font-medium px-2 rounded-full truncate bg-[#FEE4E2] text-[#B42318] ${out ? 'opacity-50' : ''}`}>{hol}</span>}
                  {its.slice(0, hol ? 1 : 2).map((e) => (
                    <span key={e.key} className={`relative hidden sm:block text-[10.5px] leading-[1.5] font-medium px-2 rounded-full truncate ${out ? 'opacity-50' : ''}`} style={{ backgroundColor: KIND_STYLE[e.kind].bg, color: KIND_STYLE[e.kind].fg }}>{e.title}</span>
                  ))}
                  {its.length > (hol ? 1 : 2) && <span className="relative hidden sm:block text-[10.5px] text-ink-3 pl-1">+{its.length - (hol ? 1 : 2)} รายการ</span>}
                  <span className="relative flex sm:hidden gap-[3px] justify-center">{hol && <i className="w-[5px] h-[5px] rounded-full bg-[#E5484D]" />}{its.slice(0, hol ? 2 : 3).map((e) => <i key={e.key} className="w-[5px] h-[5px] rounded-full" style={{ backgroundColor: e.color }} />)}</span>
                </motion.button>
              );
            })}
            </AnimatePresence>
          </div>
          )}
        </section>

        <div ref={colRef} className="min-w-0 flex flex-col gap-3.5">
          <section className={CARD}>
            <div className={CARD_H}><div><h2 className={CARD_TITLE}>{fullDate(selDay)}</h2><p className={CARD_SUB}>{selDay === today ? 'วันนี้ · ' : ''}{sel.length} รายการ</p></div></div>
            <div className="px-[18px] pb-4 flex flex-col gap-2">
              {holidayOn.get(selDay) && (
                <div className="flex items-center gap-3 rounded-[14px] px-3 py-2.5 bg-[#FEF2F2]">
                  <span className="w-10 h-10 shrink-0 rounded-full bg-white text-[#B42318] grid place-items-center"><CalendarOff size={18} /></span>
                  <span className="min-w-0"><b className="block text-[13px] font-semibold text-[#B42318] truncate">{holidayOn.get(selDay)}</b><small className="block text-[11.5px] text-[#9E3A4B]">วันหยุด</small></span>
                </div>
              )}
              {sel.length === 0 ? holidayOn.get(selDay) ? null : <p className="py-5 text-center text-[13px] text-ink-3">ไม่มีรายการในวันนี้</p> : (
                <AnimatePresence initial={false} mode="popLayout">
                  {sel.map((e, i) => {
                    const who = e.who ? employees.find((x) => x.id === e.who) : undefined;
                    return (
                      <motion.button key={`${selDay}-${e.key}`} type="button" onClick={e.open} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25, delay: i * 0.04 }}
                        className="w-full grid grid-cols-[40px_minmax(0,1fr)_auto] gap-3 items-center rounded-[14px] px-3 py-2.5 text-left cursor-pointer hover:-translate-y-px hover:shadow-[0_10px_20px_-14px_rgba(11,27,54,.45)] transition"
                        style={{ backgroundColor: KIND_STYLE[e.kind].bg }}>
                        <span className="w-10 h-10 grid place-items-center" title={who ? `สร้างโดย ${who.nickname || who.name}` : undefined}>
                          {who ? (who.avatar ? <img src={who.avatar} alt="" className="w-10 h-10 rounded-full object-cover" /> : <EmployeeAvatar name={who.name} sizePx={40} />) : <span className="w-10 h-10 rounded-full" style={{ backgroundColor: KIND_STYLE[e.kind].dot }} />}
                        </span>
                        <span className="min-w-0">
                          <b className="block text-[13px] font-semibold text-ink truncate">{e.title}</b>
                          <small className="block text-[11.5px] text-ink-3 truncate">{e.sub}</small>
                        </span>
                        <ChevronRight size={16} className="text-ink-3" />
                      </motion.button>
                    );
                  })}
                </AnimatePresence>
              )}
            </div>
          </section>

          <section className={CARD}>
            <div className={CARD_H}><h2 className={CARD_TITLE}>ประเภทรายการ</h2><span className="text-[12px] text-ink-3">เดือนนี้</span></div>
            <div className="px-[18px] pb-4 flex flex-col gap-2.5">
              <div className="flex items-center gap-2.5 text-[13px] text-ink-2">
                <i className="w-[9px] h-[9px] rounded-full bg-[#E5484D]" />วันหยุด
                <span className="ml-auto tabular-nums text-[12px] text-ink-3">{days.filter((d) => d.slice(0, 7) === month && holidayOn.has(d)).length}</span>
              </div>
              {(['m', 't', 'r', 'p'] as const).map((k) => (
                <div key={k} className="flex items-center gap-2.5 text-[13px] text-ink-2">
                  <i className="w-[9px] h-[9px] rounded-full" style={{ backgroundColor: KIND_STYLE[k].dot }} />{KIND_STYLE[k].label}
                  <span className="ml-auto tabular-nums text-[12px] text-ink-3">{monthItems.filter((e) => e.kind === k).length}</span>
                </div>
              ))}
            </div>
          </section>

          <section className={CARD}>
            <div className={CARD_H}>
              <h2 className={CARD_TITLE}>วันหยุดเดือนนี้</h2>
              <button type="button" onClick={() => setHolidayOpen(true)} className={LINK}>ทั้งปี <ChevronRight size={15} /></button>
            </div>
            <div className="px-[18px] pb-3.5">
              {holidays.filter((h) => h.date.startsWith(month)).length === 0
                ? <p className="py-3 text-center text-[13px] text-ink-3">ไม่มีวันหยุดในเดือนนี้</p>
                : holidays.filter((h) => h.date.startsWith(month)).map((h) => (
                  <button key={h.id} type="button" onClick={() => setSelDay(h.date)} className="w-full flex items-center gap-3 py-2 border-t border-line first:border-t-0 text-left cursor-pointer group">
                    <span className="w-9 shrink-0 rounded-[9px] bg-[#FEF2F2] text-center py-0.5"><b className="block text-[14px] font-semibold text-[#B42318] tabular-nums">{Number(h.date.slice(8))}</b></span>
                    <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink group-hover:text-brand">{h.name}</span>
                  </button>
                ))}
            </div>
          </section>

          <section className={CARD}>
            <div className={CARD_H}>
              <div><h2 className={CARD_TITLE}>งานใกล้ถึงกำหนด</h2><p className={CARD_SUB}>7 วันข้างหน้า · {upcoming.length} งาน</p></div>
              {hiddenCount > 0 && <button type="button" onClick={() => setAllOpen(true)} className={LINK}>ดูทั้งหมด <ChevronRight size={15} /></button>}
            </div>
            <div className="px-[18px] pb-3">
              {upcoming.length === 0 ? <p className="py-5 text-center text-[13px] text-ink-3">ไม่มีงานครบกำหนดใน 7 วันนี้</p> : (
                <>
                  {upcoming.map((t, i) => upRow(t, i, true, i >= shown))}
                  <span data-more="" hidden />
                </>
              )}
            </div>
          </section>
        </div>
      </div>

      {/* "ดูทั้งหมด": the full list in a popup; a task opens in the task popup on top, closing it lands back here. */}
      {createPortal(
        <AnimatePresence>
          {allOpen && (
            <motion.div className="fixed inset-0 z-50 flex items-center justify-center p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <div className="absolute inset-0 bg-[rgba(15,19,26,.42)]" onClick={() => setAllOpen(false)} />
              <motion.div role="dialog" aria-modal="true" aria-label="งานใกล้ถึงกำหนด" initial={{ y: 12, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 8, opacity: 0 }} transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                className="relative w-full max-w-lg max-h-[86vh] flex flex-col bg-white rounded-[18px] shadow-2xl overflow-hidden">
                <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-3 border-b border-line">
                  <div><h2 className="text-[17px] font-bold text-ink">งานใกล้ถึงกำหนด</h2><p className="text-[12.5px] text-ink-3">7 วันข้างหน้า · {upcoming.length} งาน</p></div>
                  <button type="button" onClick={() => setAllOpen(false)} aria-label="ปิด" className="w-9 h-9 rounded-[10px] flex items-center justify-center text-ink-2 hover:bg-soft cursor-pointer"><X size={19} /></button>
                </div>
                <div className="flex-1 overflow-y-auto px-5 py-2">{upcoming.map((t, i) => upRow(t, i))}</div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}

      <ScheduleMeetingModal
        isOpen={scheduling || Boolean(editingMeeting)}
        onClose={() => { setScheduling(false); setEditingMeeting(null); setStartRepeating(false); }}
        startRepeating={startRepeating}
        projects={projects}
        employees={employees}
        currentUserId={me}
        onAddMeeting={handleAddMeeting}
        orgSections={orgSections}
        meetingToEdit={editingMeeting}
        onUpdateMeeting={handleUpdateMeeting}
      />
      <HolidayPanel open={holidayOpen} onClose={() => setHolidayOpen(false)} startYear={Number(month.slice(0, 4))}
        onShowInCalendar={(d) => { setMonth(d.slice(0, 7)); setSelDay(d); setHolidayOpen(false); }} />
      <CancelMeetingModal meeting={cancellingMeeting} onClose={() => setCancellingMeeting(null)} onConfirm={handleUpdateMeeting} />
      <MeetingDetailModal
        meeting={viewingMeeting}
        employees={employees}
        onClose={() => setViewingMeeting(null)}
        onEdit={(m) => { setViewingMeeting(null); setEditingMeeting(m); }}
        onCancel={(m) => { setViewingMeeting(null); setCancellingMeeting(m); }}
        projectTitle={viewingMeeting?.projectId ? projectById.get(viewingMeeting.projectId)?.title : undefined}
        taskTitle={viewingMeeting?.taskId ? projectTasks.find((t) => t.id === viewingMeeting.taskId)?.title : undefined}
        onGoToProject={viewingMeeting?.projectId ? () => { const id = viewingMeeting.projectId!; setViewingMeeting(null); openProject(id, 'meetings'); } : undefined}
      />
    </div>
  );
}
