import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, ChevronRight, Clock, RotateCcw } from 'lucide-react';
import { useAppData } from '../../context/AppDataContext';
import { inReview, isOpen, isOverdue, needsRevision, todayISO } from '../../lib/myWork';
import { useTaskKeys } from '../../lib/useTaskKeys';
import { openTaskPopup } from '../../lib/taskPopup';
import { displayName } from '../../lib/people';
import EmployeeAvatar from '../EmployeeAvatar';
import { CARD, CARD_H, CARD_TITLE, LINK, TONE } from '../ui/wp';
import GlassSegment from '../ui/GlassSegment';

// "รายงานของฉัน" (SYNCZAG mockup 2569-11-26) — looking back at my own work, for employees and leads.
// Everything shown comes from data the API really has: no month-over-month deltas or first-pass rates
// (the DB doesn't store completion dates or send-back history yet). Executives keep the company page.

const WEEKS_AHEAD = 5;
const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00`); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const MONTH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const shortDate = (iso: string) => { const d = new Date(`${iso}T00:00:00`); return `${d.getDate()} ${MONTH[d.getMonth()]}`; };

export default function MyReport() {
  const { currentUser, projectTasks, projects, employees, orgDivisions } = useAppData();
  // หัวหน้าฝ่าย / ผู้แทน also see their whole ฝ่าย (ผู้ใช้ตัดสิน 2569-12-01: พนักงาน = ของตัวเอง · หัวหน้า = ทั้งฝ่าย ·
  // ผู้บริหาร = ทั้งบริษัท on ReportsPage). 'me' = my own work, otherwise a ฝ่าย name.
  const myDivisions = orgDivisions.filter((d) => currentUser && (d.headEmployeeId === currentUser.id || d.deputyEmployeeId === currentUser.id));
  const [scope, setScope] = useState<string>('me');
  const navigate = useNavigate();
  const keys = useTaskKeys();
  const me = currentUser?.id ?? '';
  const today = todayISO();
  const byId = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const divisionView = scope !== 'me' && myDivisions.some((d) => d.name === scope);
  const people = useMemo(
    () => new Set(divisionView ? employees.filter((e) => e.division === scope && e.isActive !== false).map((e) => e.id) : [me]),
    [divisionView, employees, scope, me],
  );
  const mine = useMemo(() => projectTasks.filter((t) => t.assigneeEmployeeIds.some((id) => people.has(id))), [projectTasks, people]);
  const done = mine.filter((t) => t.status === 'done').length;
  const openT = mine.filter(isOpen);
  const late = mine.filter(isOverdue).length;
  const revise = mine.filter(needsRevision).length;
  const waitingMine = mine.filter(inReview).length;

  const kpi = [
    { Icon: CheckCircle2, label: 'งานเสร็จแล้ว', v: String(done), unit: 'งาน', note: `จาก ${mine.length} งานที่ได้รับ`, c: TONE.done },
    // No "on time %": the DB has no completion date, so a done task past its due date may still have been on time.
    { Icon: Clock, label: 'รอตรวจ', v: String(waitingMine), unit: 'งาน', note: waitingMine ? 'ส่งแล้ว รอผลตรวจ' : 'ไม่มีงานรอผลตรวจ', c: TONE.review },
    { Icon: AlertTriangle, label: 'งานค้าง', v: String(openT.length), unit: 'งาน', note: late ? `เลยกำหนด ${late} งาน` : 'ไม่มีงานเลยกำหนด', c: TONE.late, bad: late > 0 },
    { Icon: RotateCcw, label: 'ถูกส่งกลับแก้ไข', v: String(revise), unit: 'งาน', note: revise ? (divisionView ? 'รอแก้ไขและส่งใหม่' : 'รอคุณแก้ไขและส่งใหม่') : 'ไม่มีงานค้างแก้', c: TONE.revise, bad: revise > 0 },
  ];

  // Open work by due week: overdue first, then the next five weeks.
  const weeks = useMemo(() => {
    const due = mine.filter((t) => isOpen(t) && t.dueDateISO);
    const out = [{ label: 'เลยกำหนด', n: due.filter((t) => t.dueDateISO! < today).length, late: true }];
    for (let w = 0; w < WEEKS_AHEAD; w++) {
      const from = addDays(today, w * 7), to = addDays(today, w * 7 + 6);
      out.push({ label: w === 0 ? 'สัปดาห์นี้' : shortDate(from), n: due.filter((t) => t.dueDateISO! >= from && t.dueDateISO! <= to).length, late: false });
    }
    return out;
  }, [mine, today]);
  const maxWeek = Math.max(1, ...weeks.map((w) => w.n));

  // Donut: my open work by state.
  const slices = [
    { label: 'ยังไม่เริ่ม', n: openT.filter((t) => t.status === 'todo').length, c: TONE.draft.dot },
    { label: 'กำลังทำ', n: openT.filter((t) => t.status !== 'todo' && !inReview(t) && !needsRevision(t)).length, c: TONE.work.dot },
    { label: 'ต้องแก้ไข', n: revise, c: TONE.revise.dot },
    { label: 'รอตรวจ', n: openT.filter(inReview).length, c: TONE.review.dot },
  ];
  const sliceTotal = Math.max(1, slices.reduce((n, s) => n + s.n, 0));
  const C = 2 * Math.PI * 46;
  let offset = 0;

  // A lead (owner of an active project) also reviews: their table is what they checked, and the
  // right card is their team's workload. Everyone else sees what reviewers asked them to fix.
  const ownedActive = projects.filter((p) => p.status === 'in_progress' && p.ownerEmployeeIds.includes(me));
  const isLead = ownedActive.length > 0;
  const recent = useMemo(() => {
    const pool = isLead ? projectTasks.filter((t) => (t.reviewerEmployeeIds ?? []).includes(me)) : mine;
    return pool.filter((t) => t.status === 'done' || t.status === 'review' || needsRevision(t)).sort((a, b) => (b.dueDateISO ?? '').localeCompare(a.dueDateISO ?? '')).slice(0, 5);
  }, [isLead, projectTasks, mine, me]);
  const resultOf = (t: (typeof recent)[number]) => (t.status === 'done' ? { l: 'ผ่าน', c: TONE.done } : t.status === 'review' ? { l: 'รอตรวจ', c: TONE.review } : { l: 'ส่งกลับแก้ไข', c: TONE.revise });
  const team = useMemo(() => {
    const ids = [...new Set(ownedActive.flatMap((p) => [...p.ownerEmployeeIds, ...p.memberEmployeeIds]))].filter((id) => id !== me);
    return ids.map((id) => {
      const open = projectTasks.filter((t) => t.assigneeEmployeeIds.includes(id) && isOpen(t));
      return { id, open: open.length, late: open.filter(isOverdue).length };
    }).sort((a, b) => b.open - a.open);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectTasks, me, projects]);
  const teamMax = Math.max(1, ...team.map((r) => r.open));
  const waiting = projectTasks.filter((t) => t.status === 'review' && (t.reviewerEmployeeIds ?? []).includes(me)).length;
  const feedback = mine.filter((t) => needsRevision(t) && t.reviewNote);

  const avatar = (id: string, size: number) => { const e = byId.get(id); return e ? (e.avatar ? <img src={e.avatar} alt="" className="rounded-full object-cover" style={{ width: size, height: size }} /> : <EmployeeAvatar name={e.name} sizePx={size} />) : null; };

  return (
    <div className="space-y-3.5">
      {myDivisions.length > 0 && (
        <GlassSegment role="tablist" aria-label="ดูรายงานของ" className="inline-flex gap-1 p-1 rounded-[11px] bg-soft border border-line">
          {[{ v: 'me', l: 'ของฉัน' }, ...myDivisions.map((d) => ({ v: d.name, l: `ทั้งฝ่าย ${d.name}` }))].map((o) => (
            <button key={o.v} type="button" role="tab" aria-selected={scope === o.v} onClick={() => setScope(o.v)}
              className={`h-8 px-3 rounded-lg text-[13px] font-semibold transition-colors ${scope === o.v ? 'text-brand-ink' : 'text-ink-2 hover:text-ink cursor-pointer'}`}>{o.l}</button>
          ))}
        </GlassSegment>
      )}
      <section className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        {kpi.map(({ Icon, label, v, unit, note, c, bad }) => (
          <div key={label} className={`${CARD} px-4 py-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 items-center`}>
            <span className="row-span-2 w-10 h-10 rounded-xl grid place-items-center" style={{ backgroundColor: c.bg, color: c.dot }}><Icon size={19} /></span>
            <span className="text-[12.5px] text-ink-2">{label}</span>
            <span className="flex items-baseline gap-1.5"><b className="text-[26px] leading-tight font-semibold text-ink tabular-nums">{v}</b>{unit && <small className="text-[12.5px] text-ink-3">{unit}</small>}</span>
            <span className={`col-span-2 mt-2.5 pt-2 border-t border-dashed border-line text-[12px] ${bad ? 'text-[#9E3A4B]' : 'text-ink-3'}`}>{note}</span>
          </div>
        ))}
      </section>


      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] gap-3.5 items-stretch">
        <div className="min-w-0 flex flex-col gap-3.5">
          <section className={CARD}>
            <div className={CARD_H}><h2 className={CARD_TITLE}>กำหนดส่ง {WEEKS_AHEAD} สัปดาห์ข้างหน้า</h2><span className="text-[12px] text-ink-3">งานที่ยังไม่เสร็จ</span></div>
            <div className="px-[18px] pb-4">
              <div className="h-[170px] flex items-end gap-3 border-b border-line bg-[linear-gradient(var(--color-line)_1px,transparent_1px)] bg-[length:100%_42.5px]">
                {weeks.map((w) => (
                  <div key={w.label} className="flex-1 flex flex-col items-center justify-end h-full" title={`${w.label} · ${w.n} งาน`}>
                    <span className="text-[11px] tabular-nums text-ink-2 mb-1">{w.n || ''}</span>
                    <span className="sz-growy w-full max-w-9 rounded-t-md" style={{ height: `${(w.n / maxWeek) * 130}px`, backgroundColor: w.late ? '#E0566F' : '#00A99D', minHeight: w.n ? 4 : 0 }} />
                  </div>
                ))}
              </div>
              <div className="flex gap-3 pt-1.5">{weeks.map((w) => <span key={w.label} className={`flex-1 text-center text-[11.5px] ${w.late ? 'text-[#9E3A4B]' : 'text-ink-3'}`}>{w.label}</span>)}</div>
            </div>
          </section>

          <section className={`${CARD} flex-1 overflow-hidden`}>
            <div className={CARD_H}>
              <h2 className={CARD_TITLE}>{isLead ? 'งานที่ฉันตรวจล่าสุด' : 'งานที่ส่งล่าสุด'}</h2>
              <button type="button" onClick={() => navigate('/tasks?tab=my_tasks')} className={LINK}>งานทั้งหมด <ChevronRight size={15} /></button>
            </div>
            {recent.length === 0 ? <p className="px-[18px] pb-5 text-sm text-ink-3">ยังไม่มีงานที่ส่งตรวจ</p> : (
              <table className="w-full table-fixed text-sm border-collapse">
                <thead><tr className="text-left text-[12px] text-ink-3 bg-soft border-y border-line">
                  <th className="pl-[18px] pr-3 py-2.5 font-medium w-[44%]">งาน</th>
                  <th className="px-3 py-2.5 font-medium max-sm:hidden">{isLead ? 'คนทำ' : 'โครงการ'}</th>
                  <th className="px-3 py-2.5 font-medium text-center max-sm:hidden">กำหนดส่ง</th>
                  <th className="pr-[18px] pl-3 py-2.5 font-medium text-center">ผลตรวจ</th>
                </tr></thead>
                <tbody>
                  {recent.map((t) => {
                    const r = resultOf(t);
                    return (
                      <tr key={t.id} onClick={() => openTaskPopup(t.id)} data-task-id={t.id} className="border-b border-line last:border-b-0 hover:bg-soft cursor-pointer">
                        <td className="pl-[18px] pr-3 py-3"><span className="block truncate font-semibold text-ink" title={keys.get(t.id)}>{t.title}</span></td>
                        <td className="px-3 py-3 text-[12.5px] text-ink-3 truncate max-sm:hidden">{isLead ? (byId.get(t.assigneeEmployeeIds[0]) ? displayName(byId.get(t.assigneeEmployeeIds[0])!) : '—') : projectById.get(t.projectId)?.title ?? ''}</td>
                        <td className="px-3 py-3 text-center text-[12.5px] text-ink-3 max-sm:hidden">{t.dueDateISO ? shortDate(t.dueDateISO) : '—'}</td>
                        <td className="pr-[18px] pl-3 py-3 text-center"><span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[12px] font-medium whitespace-nowrap" style={{ backgroundColor: r.c.bg, color: r.c.fg }}><i className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: r.c.dot }} />{r.l}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </section>
        </div>

        <div className="min-w-0 flex flex-col gap-3.5">
          <section className={CARD}>
            <div className={CARD_H}><h2 className={CARD_TITLE}>{divisionView ? 'งานของฝ่ายตอนนี้' : 'งานของฉันตอนนี้'}</h2><span className="text-[12px] text-ink-3 tabular-nums">{openT.length} งาน</span></div>
            <div className="px-[18px] pb-4 flex items-center gap-5">
              <svg viewBox="0 0 120 120" className="w-[132px] h-[132px] shrink-0" role="img" aria-label="สัดส่วนสถานะงาน">
                <circle cx="60" cy="60" r="46" fill="none" stroke="var(--color-soft-2)" strokeWidth="14" />
                {slices.map((sl) => { const len = (sl.n / sliceTotal) * C; const el = sl.n ? <circle key={sl.label} cx="60" cy="60" r="46" fill="none" stroke={sl.c} strokeWidth="14" strokeDasharray={`${Math.max(0, len - 2)} ${C}`} strokeDashoffset={-offset} transform="rotate(-90 60 60)" className="sz-dash" /> : null; offset += len; return el; })}
                <text x="60" y="58" textAnchor="middle" fontSize="24" fontWeight="600" className="fill-ink tabular-nums">{openT.length}</text>
                <text x="60" y="76" textAnchor="middle" fontSize="10" className="fill-ink-3">งานค้าง</text>
              </svg>
              <div className="flex-1 flex flex-col gap-2.5">
                {slices.map((sl) => <div key={sl.label} className="flex items-center gap-2.5 text-[13px] text-ink-2"><i className="w-[9px] h-[9px] rounded-full" style={{ backgroundColor: sl.c }} />{sl.label}<b className="ml-auto tabular-nums text-ink">{sl.n}</b></div>)}
              </div>
            </div>
          </section>

          {isLead ? (
            <section className={`${CARD} flex-1`}>
              <div className={CARD_H}><h2 className={CARD_TITLE}>งานของทีม</h2><span className="text-[12px] text-ink-3">{team.length} คน</span></div>
              <div className="px-[18px] pb-4 flex flex-col gap-3">
                {team.slice(0, 6).map((r) => (
                  <div key={r.id} className="grid grid-cols-[28px_64px_minmax(0,1fr)_22px_64px] items-center gap-2.5 text-[13px]">
                    {avatar(r.id, 28)}
                    <span className="truncate">{byId.get(r.id) ? displayName(byId.get(r.id)!) : ''}</span>
                    <span className="h-2 rounded-full bg-soft-2 overflow-hidden"><span className="sz-grow block h-full rounded-full bg-[#3D74E0]" style={{ width: `${(r.open / teamMax) * 100}%` }} /></span>
                    <span className="text-right font-semibold tabular-nums">{r.open}</span>
                    <span className={`text-right text-[11.5px] ${r.late ? 'text-[#9E3A4B]' : 'text-ink-3'}`}>{r.late ? `เลย ${r.late}` : 'ตรงเวลา'}</span>
                  </div>
                ))}
                <div className="grid grid-cols-3 gap-2 mt-1">
                  {[['งานค้างทั้งทีม', team.reduce((n, r) => n + r.open, 0)], ['เลยกำหนด', team.reduce((n, r) => n + r.late, 0)], ['รอฉันตรวจ', waiting]].map(([l, v]) => (
                    <div key={String(l)} className="rounded-[10px] bg-soft px-2.5 py-2"><span className="block text-[11.5px] text-ink-3">{l}</span><b className="text-[18px] font-semibold tabular-nums">{v}</b></div>
                  ))}
                </div>
              </div>
            </section>
          ) : (
            <section className={`${CARD} flex-1`}>
              <div className={CARD_H}><h2 className={CARD_TITLE}>ความเห็นจากผู้ตรวจ</h2><span className="text-[12px] text-ink-3">ต้องแก้ {feedback.length} งาน</span></div>
              <div className="px-[18px] pb-4 flex flex-col gap-2.5">
                {feedback.length === 0 ? <p className="text-sm text-ink-3">ไม่มีงานที่ถูกส่งกลับให้แก้ไข</p> : feedback.slice(0, 3).map((t) => (
                  <button key={t.id} type="button" onClick={() => openTaskPopup(t.id)} data-task-id={t.id} className="flex gap-2.5 items-start w-full text-left rounded-xl bg-soft px-3 py-2.5 hover:bg-soft-2 cursor-pointer">
                    {t.reviewerEmployeeIds?.[0] && avatar(t.reviewerEmployeeIds[0], 30)}
                    <span className="min-w-0 flex-1">
                      <b className="block text-[13px] text-ink truncate">{t.title}</b>
                      <span className="block text-[12.5px] text-ink-2 mt-0.5">“{t.reviewNote}”</span>
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
