import { useMemo, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { useAppData } from '../../context/AppDataContext';
import { isOpen, isOverdue, needsRevision } from '../../lib/myWork';
import { buildApprovalQueue, getDecisions, subscribeDecisions } from '../../lib/approvalQueue';
import { displayName } from '../../lib/people';
import EmployeeAvatar from '../EmployeeAvatar';
import { BTN_SM, CARD, CARD_H, CARD_SUB, CARD_TITLE, PILL, TONE } from '../ui/wp';

// Below the company report for ผู้บริหาร (mockup 2569-11-24): ผลงานรายฝ่าย · ภาระงานรายคน · การอนุมัติ.
export default function ExecReportExtra() {
  const { employees, projects, projectTasks, currentUser, projectRequests } = useAppData();
  const navigate = useNavigate();
  const decisions = useSyncExternalStore(subscribeDecisions, getDecisions);
  const staff = useMemo(() => employees.filter((e) => e.accountType === 'employee'), [employees]);

  const divisions = useMemo(() => {
    const names = Array.from(new Set(staff.map((e) => e.division || e.department || 'ไม่ระบุฝ่าย')));
    return names.map((d) => {
      const ids = new Set(staff.filter((e) => (e.division || e.department || 'ไม่ระบุฝ่าย') === d).map((e) => e.id));
      const ts = projectTasks.filter((t) => t.assigneeEmployeeIds.some((id) => ids.has(id)));
      const ps = new Set(ts.map((t) => t.projectId));
      const done = ts.filter((t) => t.status === 'done').length;
      return { d, people: ids.size, projects: ps.size, tasks: ts.length, late: ts.filter(isOverdue).length, rate: ts.length ? Math.round((done / ts.length) * 100) : 0 };
    }).sort((a, b) => b.tasks - a.tasks);
  }, [staff, projectTasks]);

  const load = useMemo(() => staff.map((e) => {
    const mine = projectTasks.filter((t) => t.assigneeEmployeeIds.includes(e.id));
    return { e, open: mine.filter(isOpen).length, late: mine.filter(isOverdue).length };
  }).sort((a, b) => b.open - a.open), [staff, projectTasks]);
  const maxOpen = Math.max(1, ...load.map((l) => l.open));

  const pending = buildApprovalQueue(projectTasks, projects, currentUser?.id ?? '', employees.filter((e) => e.accountType === 'executive').map((e) => e.id), projectRequests).length;
  const revising = projectTasks.filter(needsRevision).length;
  const okToday = decisions.filter((d) => d.ok).length, backToday = decisions.length - okToday;

  return (
    <div className="space-y-3.5">
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] gap-3.5 items-stretch">
        <section className={`${CARD} overflow-hidden`}>
          <div className={CARD_H}><div><h2 className={CARD_TITLE}>ผลงานรายฝ่าย</h2><p className={CARD_SUB}>เทียบทุกฝ่ายจากงานของคนในฝ่าย</p></div></div>
          {/* มือถือ: การ์ดรายฝ่ายแทนตารางที่ต้องเลื่อนข้าง (ผู้ใช้ 14 ธ.ค. 2569) */}
          <ul className="sm:hidden border-t border-line">
            {divisions.map((r) => (
              <li key={r.d} className="px-[18px] py-3 border-t border-line first:border-t-0">
                <div className="flex items-baseline justify-between gap-2">
                  <b className="min-w-0 truncate text-[13.5px] font-semibold text-ink">{r.d}</b>
                  <small className="shrink-0 text-[12px] text-ink-3">{r.people} คน</small>
                </div>
                <p className="mt-0.5 text-[12.5px] text-ink-2 tabular-nums">
                  โครงการ {r.projects} · งาน {r.tasks} · <span style={{ color: r.late ? TONE.late.fg : undefined }}>ล่าช้า {r.late}</span>
                </p>
                <span className="mt-1.5 flex items-center gap-2">
                  <span className="flex-1 h-2 rounded-full bg-soft-2 overflow-hidden"><i className="sz-grow block h-full rounded-full" style={{ width: `${r.rate}%`, backgroundColor: TONE.done.fg }} /></span>
                  <span className="tabular-nums text-[12px] text-ink-2 w-9 text-right">{r.rate}%</span>
                </span>
              </li>
            ))}
          </ul>
          <div className="overflow-x-auto border-t border-line max-sm:hidden">
            <table className="w-full table-fixed text-[13px] min-w-[560px]">
              <colgroup><col style={{ width: '34%' }} /><col style={{ width: '14%' }} /><col style={{ width: '14%' }} /><col style={{ width: '14%' }} /><col style={{ width: '24%' }} /></colgroup>
              <thead><tr className="text-[12.5px] font-semibold text-ink-3 bg-soft">
                <th className="px-[18px] py-2.5 text-left">ฝ่าย</th><th className="px-3 py-2.5 text-center">โครงการ</th><th className="px-3 py-2.5 text-center">งาน</th><th className="px-3 py-2.5 text-center">ล่าช้า</th><th className="px-3 py-2.5 text-left">อัตรางานเสร็จ</th>
              </tr></thead>
              <tbody>
                {divisions.map((r) => (
                  <tr key={r.d} className="border-t border-line">
                    <td className="px-[18px] py-2.5"><b className="block font-semibold text-ink truncate">{r.d}</b><small className="block text-[12px] text-ink-3">{r.people} คน</small></td>
                    <td className="px-3 py-2.5 text-center tabular-nums">{r.projects}</td>
                    <td className="px-3 py-2.5 text-center tabular-nums">{r.tasks}</td>
                    <td className="px-3 py-2.5 text-center tabular-nums" style={{ color: r.late ? TONE.late.fg : undefined }}>{r.late}</td>
                    <td className="px-3 py-2.5">
                      <span className="flex items-center gap-2">
                        <span className="flex-1 h-2 rounded-full bg-soft-2 overflow-hidden"><i className="sz-grow block h-full rounded-full" style={{ width: `${r.rate}%`, backgroundColor: TONE.done.fg }} /></span>
                        <span className="tabular-nums text-[12px] text-ink-2 w-9 text-right">{r.rate}%</span>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className={CARD}>
          <div className={CARD_H}><div><h2 className={CARD_TITLE}>ภาระงานรายคน</h2><p className={CARD_SUB}>งานค้างของแต่ละคน · ใช้ดูว่าใครงานล้นก่อนมอบงานเพิ่ม</p></div></div>
          <ul className="px-[18px] pb-4 space-y-2">
            {load.slice(0, 8).map(({ e, open, late }) => (
              <li key={e.id} className="grid grid-cols-[26px_minmax(0,1fr)_96px_22px_auto] items-center gap-2.5">
                {e.avatar ? <img src={e.avatar} alt="" className="w-6.5 h-6.5 rounded-full object-cover" /> : <EmployeeAvatar name={e.name} sizePx={26} />}
                <span className="min-w-0"><b className="block text-[13px] font-semibold text-ink truncate">{displayName(e)}</b><small className="block text-[11px] text-ink-3 truncate">{e.role}</small></span>
                <span className="h-2 rounded bg-soft-2 overflow-hidden"><i className="block h-full rounded" style={{ width: `${(open / maxOpen) * 100}%`, backgroundColor: open >= 4 ? TONE.late.fg : open >= 3 ? TONE.revise.fg : TONE.work.fg }} /></span>
                <span className="tabular-nums text-[13px] text-ink text-right">{open}</span>
                {late ? <span className={PILL} style={{ backgroundColor: TONE.late.bg, color: TONE.late.fg }}>ล่าช้า {late}</span> : <span />}
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className={`${CARD} px-[18px] py-4`}>
        <h2 className={`${CARD_TITLE} mb-3`}>การอนุมัติ</h2>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {([['รอคุณพิจารณาตอนนี้', pending, 'รายการ', pending ? TONE.revise.fg : TONE.done.fg], ['กำลังแก้ไขตามที่ส่งกลับ', revising, 'งาน', TONE.revise.fg], ['อนุมัติในรอบนี้', okToday, 'รายการ', TONE.done.fg], ['ส่งกลับในรอบนี้', backToday, 'รายการ', TONE.revise.fg]] as const).map(([l, v, u, c]) => (
            <div key={l} className="rounded-xl bg-soft px-3.5 py-3">
              <small className="block text-[12px] text-ink-3">{l}</small>
              <b className="text-[22px] font-semibold tabular-nums" style={{ color: c }}>{v}</b> <span className="text-[12px] text-ink-3">{u}</span>
            </div>
          ))}
        </div>
        {pending > 0 && <button type="button" onClick={() => navigate('/approvals')} className={`${BTN_SM} mt-3`}>ไปที่รออนุมัติ <ChevronRight size={14} /></button>}
      </section>
    </div>
  );
}
