import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronRight, Search, Send } from 'lucide-react';
import { useAppData } from '../context/AppDataContext';
import { openTaskPopup } from '../lib/taskPopup';
import { displayName } from '../lib/people';
import { Employee } from '../types';
import { ProjectTaskItem } from './projectBoard/types';
import { openStandaloneTask } from './projectBoard/StandaloneTaskHost';
import EmployeeAvatar from './EmployeeAvatar';
import Dropdown from './Dropdown';
import { PageEnter } from './Motion';
import { BTN_PRI, CARD, CARD_H, CARD_TITLE, LINK, PILL, TONE } from './ui/wp';
import RedCount from './ui/RedCount';
import { isPendingReceived } from '../lib/pendingWork';
import GlassSegment from './ui/GlassSegment';

// งานที่ฉันมอบหมาย (ผู้ใช้ 11 ธ.ค. 2569): anyone can hand a task to anyone (same or another ฝ่าย) — the one who
// handed it out wants to see where it is now. A menu of its own for everyone + a short card on หน้าของฉัน.
// "Mine to follow" = I created it (or, as an executive, assigned it) and someone else does it — งานเดี่ยว and
// งานในโครงการ alike. An executive follows the topic they handed down, not each subtask the head split it into
// (those show as "งานย่อย x/y" on the topic, and in the head's own list). Read only: opening a row opens the usual task popup.

type T = ProjectTaskItem;
const todayISO = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
const DAY = 86_400_000;
const daysLate = (t: T) => {
  if (t.status === 'done' || !t.dueDateISO) return 0;
  const d = Math.round((new Date(todayISO()).getTime() - new Date(t.dueDateISO).getTime()) / DAY);
  return d > 0 ? d : 0;
};

export function delegatedTasks(tasks: T[], me: string): T[] {
  return tasks
    .filter((t) => (t.status as string) !== 'cancelled' && (t.creatorEmployeeId === me || (t.fromExecutiveId === me && !t.parentTaskId))
      && t.assigneeEmployeeIds.length > 0 && !t.assigneeEmployeeIds.includes(me))
    // Still open first → most late → nearest due date.
    .sort((a, b) => Number(a.status === 'done') - Number(b.status === 'done') || daysLate(b) - daysLate(a)
      || (a.dueDateISO ?? '9999').localeCompare(b.dueDateISO ?? '9999'));
}

/** มอบหมายให้ฉัน: someone else made it (or an executive handed it down) and I do it. */
export function receivedTasks(tasks: T[], me: string): T[] {
  return tasks
    .filter((t) => (t.status as string) !== 'cancelled' && t.assigneeEmployeeIds.includes(me)
      && ((t.creatorEmployeeId && t.creatorEmployeeId !== me) || (t.fromExecutiveId && t.fromExecutiveId !== me)))
    .sort((a, b) => Number(a.status === 'done') - Number(b.status === 'done') || daysLate(b) - daysLate(a)
      || (a.dueDateISO ?? '9999').localeCompare(b.dueDateISO ?? '9999'));
}

/** Who holds it right now: the reviewer while it waits for review, else the doer. */
const holderOf = (t: T) => (t.status === 'review' ? (t.reviewerEmployeeIds ?? [])[0] : t.assigneeEmployeeIds[0]);
export function delegatedStatus(t: T) {
  if (t.status === 'done') return { l: 'เสร็จแล้ว', ...TONE.done };
  if (t.status === 'review') return { l: t.reviewStage === 2 ? 'รอผู้บริหารอนุมัติ' : 'รอตรวจ', ...TONE.review };
  if (daysLate(t) > 0) return { l: `เลยกำหนด ${daysLate(t)} วัน`, ...TONE.late };
  if (t.reviewNote && t.status === 'in_progress') return { l: 'ต้องแก้ไข', ...TONE.revise };
  if (t.status === 'todo') return { l: t.acceptedAt ? 'รับงานแล้ว' : 'ยังไม่เริ่ม', ...TONE.draft };
  return { l: 'กำลังทำ', ...TONE.work };
}

const shortDate = (iso?: string | null) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' }) : '—');
const avatar = (e: Employee, size: number) => (e.avatar ? <img src={e.avatar} alt="" className="rounded-full object-cover shrink-0" style={{ width: size, height: size }} /> : <EmployeeAvatar name={e.name} sizePx={size} />);

/** The table (desktop) / short rows (phone) — used here, on มอบหมายงาน (executives) and, compact, on หน้าของฉัน. */
export function DelegatedTable({ tasks, compact, received }: { tasks: T[]; compact?: boolean; received?: boolean }) {
  const { employees, projects } = useAppData();
  const emp = (id?: string) => employees.find((e) => e.id === id);
  const projectTitle = (t: T) => (t.projectId ? projects.find((p) => p.id === t.projectId)?.title ?? 'โครงการ' : 'งานเดี่ยว');
  const subs = (t: T, all: T[]) => {
    const list = all.filter((s) => s.parentTaskId === t.id);
    return list.length ? ` · งานย่อย ${list.filter((s) => s.status === 'done').length}/${list.length}` : '';
  };
  const { projectTasks } = useAppData();

  const rows = (
    <ul className={`${compact ? '' : 'md:hidden'} border-t border-line divide-y divide-line`}>
      {tasks.map((t) => {
        const holder = emp(holderOf(t));
        const st = delegatedStatus(t);
        return (
          <li key={t.id}>
            <button type="button" onClick={() => openTaskPopup(t.id)} data-task-id={t.id} className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-soft cursor-pointer">
              {holder ? avatar(holder, 28) : <span className="w-7 h-7 rounded-full bg-soft shrink-0" />}
              <span className="min-w-0 flex-1">
                <b className="block text-[13.5px] font-semibold text-ink truncate">{t.title}</b>
                <small className="block text-[12px] text-ink-3 truncate">{received ? `จาก ${(() => { const by = emp(t.fromExecutiveId ?? t.creatorEmployeeId); return by ? displayName(by) : '—'; })()}` : `อยู่ที่ ${holder ? displayName(holder) : '—'}`} · {t.dueDateISO ? `ส่ง ${shortDate(t.dueDateISO)}` : 'ไม่มีกำหนดส่ง'}</small>
              </span>
              <span className={PILL} style={{ backgroundColor: st.bg, color: st.fg }}>{st.l}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
  if (compact) return rows;

  return (
    <>
      <div className="hidden md:block border-t border-line">
        <table className="w-full table-fixed text-left text-[13px]">
          <colgroup><col style={{ width: '34%' }} /><col style={{ width: '19%' }} /><col style={{ width: '19%' }} /><col style={{ width: '16%' }} /><col style={{ width: '12%' }} /></colgroup>
          <thead><tr className="text-[12.5px] font-semibold text-ink-3 bg-soft">
            <th className="px-[18px] py-2.5">งาน</th><th className="px-3 py-2.5">{received ? 'มอบโดย' : 'มอบให้'}</th><th className="px-3 py-2.5">อยู่ที่ใครตอนนี้</th><th className="px-3 py-2.5 text-center">สถานะ</th><th className="px-3 py-2.5 text-center">กำหนดส่ง</th>
          </tr></thead>
          <tbody>
            {tasks.map((t) => {
              const to = emp(received ? t.fromExecutiveId ?? t.creatorEmployeeId : t.assigneeEmployeeIds[0]);
              const more = received ? 0 : t.assigneeEmployeeIds.length - 1;
              const holder = emp(holderOf(t));
              const st = delegatedStatus(t);
              const late = daysLate(t) > 0;
              return (
                <tr key={t.id} onClick={() => openTaskPopup(t.id)} data-task-id={t.id} className="border-t border-line hover:bg-soft cursor-pointer">
                  <td className="px-[18px] py-2.5"><b className="block font-semibold text-ink truncate">{t.title}</b><small className="block text-[12px] text-ink-3 truncate">{projectTitle(t)}{subs(t, projectTasks)}</small></td>
                  <td className="px-3 py-2.5"><span className="block text-ink truncate">{to ? displayName(to) : '—'}{more > 0 ? ` +${more}` : ''}</span><small className="block text-[12px] text-ink-3 truncate">{to?.department ?? ''}</small></td>
                  <td className="px-3 py-2.5">{holder ? <span className="flex items-center gap-2 min-w-0">{avatar(holder, 24)}<span className="truncate text-ink">{displayName(holder)}</span></span> : '—'}</td>
                  <td className="px-3 py-2.5 text-center"><span className={PILL} style={{ backgroundColor: st.bg, color: st.fg }}><i className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: st.dot }} />{st.l}</span></td>
                  <td className={`px-3 py-2.5 text-center whitespace-nowrap tabular-nums ${late ? 'text-[#B42318] font-semibold' : 'text-ink-3'}`}>{shortDate(t.dueDateISO)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {rows}
    </>
  );
}

type Tab = 'open' | 'late' | 'review' | 'done' | 'all' | 'todo' | 'doing' | 'revise' | 'work';
// มอบหมายให้ฉัน (ผู้ใช้ 23 ธ.ค. 2569): tabs from the doer's side — what I still have to do with it.
const isRevise = (t: T) => t.status === 'in_progress' && !!t.reviewNote;
// Just the main ones (ผู้ใช้ 23 ธ.ค.: เยอะไป) — กำลังทำ also holds the not-started ones.
const RECEIVED_TABS: [Tab, string][] = [['all', 'ทั้งหมด'], ['doing', 'กำลังทำ'], ['revise', 'แก้ไข'], ['review', 'รอตรวจ'], ['done', 'เสร็จแล้ว']];
// ฉันมอบหมาย (ผู้ใช้ 23 ธ.ค. 2569): what someone handing work out wants to know — not picked up yet? being worked on? waiting
// for review? late? done.
const DELEGATED_TABS: [Tab, string][] = [['all', 'ทั้งหมด'], ['todo', 'ยังไม่เริ่ม'], ['work', 'กำลังทำ'], ['review', 'รอตรวจ'], ['late', 'เลยกำหนด'], ['done', 'เสร็จแล้ว']];
const isWorking = (t: T) => t.status === 'in_progress' || t.status === 'blocked';
const isDoing = (t: T) => (t.status === 'todo' || t.status === 'in_progress' || t.status === 'blocked') && !isRevise(t);

// embedded = inside มอบงานใหม่ (executives, ผู้ใช้ 23 ธ.ค. 2569): no stat cards, no มอบหมายงานใหม่ button (that page has its own).
export default function DelegatedView({ embedded = false }: { embedded?: boolean }) {
  const { projectTasks, employees, currentUser } = useAppData();
  const me = currentUser?.id ?? '';
  const [params, setParams] = useSearchParams();
  const received = params.get('view') === 'received';
  const setReceived = (on: boolean) => setParams((p) => { if (on) p.set('view', 'received'); else p.delete('view'); return p; }, { replace: true });
  const all = useMemo(() => (received ? receivedTasks(projectTasks, me) : delegatedTasks(projectTasks, me)), [projectTasks, me, received]);
  const [tab, setTab] = useState<Tab>('all');
  const [where, setWhere] = useState<'all' | 'standalone' | 'project'>('all');
  const [who, setWho] = useState('all');
  const [q, setQ] = useState('');

  const count = {
    open: all.filter((t) => t.status !== 'done').length,
    late: all.filter((t) => daysLate(t) > 0).length,
    review: all.filter((t) => t.status === 'review').length,
    done: all.filter((t) => t.status === 'done').length,
    all: all.length,
    todo: all.filter((t) => t.status === 'todo').length,
    doing: all.filter(isDoing).length,
    revise: all.filter(isRevise).length,
    work: all.filter(isWorking).length,
  };
  const people = [...new Set(received ? all.map((t) => (t.fromExecutiveId ?? t.creatorEmployeeId) as string) : all.flatMap((t) => t.assigneeEmployeeIds))]
    .map((id) => employees.find((e) => e.id === id)).filter((e): e is Employee => !!e)
    .sort((a, b) => displayName(a).localeCompare(displayName(b), 'th'));

  const shown = all.filter((t) => {
    if (tab === 'open' && t.status === 'done') return false;
    if (tab === 'late' && daysLate(t) === 0) return false;
    if (tab === 'review' && t.status !== 'review') return false;
    if (tab === 'done' && t.status !== 'done') return false;
    if (tab === 'todo' && t.status !== 'todo') return false;
    if (tab === 'doing' && !isDoing(t)) return false;
    if (tab === 'revise' && !isRevise(t)) return false;
    if (tab === 'work' && !isWorking(t)) return false;
    if (where === 'standalone' && t.projectId) return false;
    if (where === 'project' && !t.projectId) return false;
    if (who !== 'all' && (received ? (t.fromExecutiveId ?? t.creatorEmployeeId) !== who : !t.assigneeEmployeeIds.includes(who))) return false;
    return !q.trim() || t.title.toLowerCase().includes(q.trim().toLowerCase());
  });

  // red งานค้าง on มอบหมายให้ฉัน — handed to me, not started yet (same rule as the sidebar badge, ผู้ใช้ 2569-12-15)
  const receivedPending = currentUser ? projectTasks.filter((t) => isPendingReceived(t, currentUser.id)).length : 0;
  const stats: [string, number, keyof typeof TONE][] = received ? [['กำลังทำ', count.doing, 'work'], ['แก้ไข', count.revise, 'revise'], ['รอตรวจ', count.review, 'review'], ['เสร็จแล้ว', count.done, 'done']] : [
    ['ยังไม่เริ่ม', count.todo, 'draft'], ['กำลังทำ', count.work, 'work'], ['รอตรวจ', count.review, 'review'], ['เลยกำหนด', count.late, 'late'],
  ];
  const TABS: [Tab, string][] = received ? RECEIVED_TABS : DELEGATED_TABS;

  return (
    <PageEnter className="space-y-3.5">
      {/* Summary — display only (CLAUDE.md §9.2); filtering is the tabs below. */}
      {/* มือถือ: ซ่อนการ์ดตัวเลข — ตัวเลขอยู่ในช่องเลือกสถานะแล้ว (ผู้ใช้ 14 ธ.ค. 2569: ดูเยอะ) */}
      {!embedded && <section className="grid grid-cols-2 xl:grid-cols-4 gap-3 max-sm:hidden">
        {stats.map(([label, n, tone]) => (
          <div key={label} className={`${CARD} px-4 py-3.5 flex items-center gap-3`}>
            <i className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: TONE[tone].dot }} />
            <span className="min-w-0 flex-1 text-[13px] text-ink-3">{label}</span>
            <b className="text-[22px] font-bold text-ink tabular-nums">{n}</b>
          </div>
        ))}
      </section>}

      <section className={`${CARD} overflow-hidden`}>
        <div className={`${CARD_H} max-sm:gap-2`}>
          {/* ฉันมอบหมาย | มอบหมายให้ฉัน (ผู้ใช้ 11 ธ.ค. 2569) */}
          <GlassSegment role="tablist" aria-label="ทิศทาง" className="grid grid-cols-2 gap-1 p-1 rounded-[11px] bg-soft border border-line sm:w-80 max-sm:flex-1 max-sm:min-w-0">
            {([[false, 'ฉันมอบหมาย'], [true, 'มอบหมายให้ฉัน']] as const).map(([v, l]) => (
              <button key={l} type="button" role="tab" aria-selected={received === v} onClick={() => { setReceived(v); setTab('all'); setWho('all'); }}
                className={`h-8 inline-flex items-center justify-center gap-1.5 rounded-lg text-[13px] font-semibold transition-colors ${received === v ? 'text-brand-ink' : 'text-ink-2 hover:text-ink cursor-pointer'}`}>{l}{v && <RedCount n={receivedPending} label={`ยังไม่เริ่ม ${receivedPending} งาน`} />}</button>
            ))}
          </GlassSegment>
          {!received && !embedded && <button type="button" aria-label="มอบหมายงานใหม่" className={`${BTN_PRI} max-sm:w-10 max-sm:px-0 max-sm:justify-center shrink-0`} onClick={() => openStandaloneTask({ delegate: true })}><Send size={15} /> <span className="max-sm:hidden">มอบหมายงานใหม่</span></button>}
        </div>

        <div className="flex gap-1 px-3.5 border-b border-line max-sm:hidden" role="tablist">
          {TABS.map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
              className={`relative px-3 py-2.5 text-[13px] font-medium whitespace-nowrap cursor-pointer ${tab === k ? 'text-brand-ink' : 'text-ink-3 hover:text-ink'}`}>
              {l} <span className={`ml-1 rounded-full px-1.5 text-[11px] tabular-nums ${(k === 'late' && count.late) || (received && k === 'revise' && count.revise) ? 'bg-[#FBEFF1] text-[#9E3A4B]' : 'bg-soft-2'}`}>{count[k]}</span>
              {tab === k && <span className="absolute left-2.5 right-2.5 -bottom-px h-0.5 rounded bg-brand" />}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 md:grid-cols-[minmax(0,1fr)_180px_200px] gap-2 px-3.5 py-3">
          {/* มือถือ: สถานะเป็น dropdown แทนแท็บที่ต้องเลื่อนข้าง (ผู้ใช้ 14 ธ.ค. 2569) */}
          <div className="sm:hidden">
            <Dropdown<Tab> value={tab} onChange={setTab} options={TABS.map(([k, l]) => ({ value: k, label: `${l} (${count[k]})` }))} />
          </div>
          <label className="relative max-md:col-span-2 max-sm:col-span-1 max-sm:order-3">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหาชื่องาน"
              className="w-full h-10 pl-9 pr-3 rounded-lg border border-line-2 bg-white text-[13px] placeholder:text-[#767676] focus:outline-none focus:border-brand" />
          </label>
          <Dropdown<'all' | 'standalone' | 'project'> size="compact" value={where} onChange={setWhere}
            options={[{ value: 'all', label: 'ทุกประเภท' }, { value: 'standalone', label: 'งานเดี่ยว' }, { value: 'project', label: 'งานในโครงการ' }]} />
          <div className="max-sm:order-4"><Dropdown<string> size="compact" value={who} onChange={setWho}
            options={[{ value: 'all', label: received ? 'มอบโดยทุกคน' : 'มอบให้ทุกคน' }, ...people.map((e) => ({ value: e.id, label: displayName(e) }))]} /></div>
        </div>

        {shown.length === 0 ? (
          <p className="mx-[18px] mb-4 rounded-xl border border-dashed border-line-2 py-8 text-center text-sm text-ink-3">
            {all.length === 0 ? (received ? 'ยังไม่มีงานที่คนอื่นมอบหมายให้คุณ' : 'ยังไม่มีงานที่คุณมอบหมายให้คนอื่น · กด "มอบหมายงานใหม่" แล้วเลือกคนทำ') : 'ไม่มีงานตรงกับที่เลือก'}
          </p>
        ) : <DelegatedTable tasks={shown} received={received} />}
      </section>
    </PageEnter>
  );
}

/** หน้าของฉัน: the open ones, shortest first — nothing when there are none. */
export function DelegatedCard() {
  const { projectTasks, currentUser } = useAppData();
  const navigate = useNavigate();
  const listPath = currentUser?.accountType === 'executive' ? '/assign' : '/delegated';
  const open = delegatedTasks(projectTasks, currentUser?.id ?? '').filter((t) => t.status !== 'done');
  if (open.length === 0) return null;
  return (
    <section className={`${CARD} overflow-hidden`}>
      <div className={CARD_H}>
        <h2 className={CARD_TITLE}>งานที่ฉันมอบหมาย <span className="ml-1 text-[12px] font-normal text-ink-3 tabular-nums">{open.length}</span></h2>
        <button type="button" onClick={() => navigate(listPath)} className={LINK}>ดูทั้งหมด <ChevronRight size={15} /></button>
      </div>
      <DelegatedTable tasks={open.slice(0, 4)} compact />
    </section>
  );
}
