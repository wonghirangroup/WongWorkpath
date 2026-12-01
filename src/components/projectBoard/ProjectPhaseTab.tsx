import { useEffect, useState } from 'react';
import { Check, ChevronRight, Flag, ListPlus, Play, X } from 'lucide-react';
import { ProjectRow, ProjectTaskItem } from './types';
import { BTN, BTN_PRI, CARD, CARD_H, CARD_TITLE } from '../ui/wp';
import { useAppData } from '../../context/AppDataContext';
import { ApiError, ProjectPhaseState, addProjectRequirement, closeProjectPhase, deleteProjectRequirement, fetchProjectPhases, startProjectPhase } from '../../lib/api';
import { formatThaiDateShort } from '../../lib/datetime';
import { isApprovalGated } from '../../lib/projectApproval';
import { displayName } from './CreateProjectModal';
import { openTaskPopup } from '../../lib/taskPopup';

// Phase (ข้อ 5, server sql/060) — a project runs in phases inside the same project:
//  ปิด Phase (owner/executive, no approval · write a summary · unfinished tasks carry on) → จด requirement (anyone on the
//  team) → เริ่ม Phase ถัดไป (picked requirements become tasks). Every closed phase stays in the history.
const day = (s?: string) => (s ? formatThaiDateShort(String(s).slice(0, 10)) : '—');
const field = 'w-full rounded-[10px] border border-line-2 bg-white px-3 text-[13.5px] text-ink placeholder:text-[#767676] focus:outline-none focus:border-brand';

export default function ProjectPhaseTab({ row, tasks }: { row: ProjectRow; tasks: ProjectTaskItem[] }) {
  const { currentUser, employees, reloadProjectTasks } = useAppData();
  const me = currentUser?.id ?? '';
  const isExec = currentUser?.accountType === 'executive';
  const isOwnerMe = row.ownerEmployeeIds.includes(me);
  const onTeam = isOwnerMe || row.memberEmployeeIds.includes(me) || isExec;
  const running = !isApprovalGated(row.status) && !['completed', 'cancelled', 'pending_close'].includes(row.status);
  const canManage = (isOwnerMe || isExec) && running;

  const [state, setState] = useState<ProjectPhaseState | null>(null);
  const [mode, setMode] = useState<'close' | 'start' | null>(null);
  const [summary, setSummary] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [reqText, setReqText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = () => fetchProjectPhases(row.id).then(setState).catch((e) => setError(e instanceof ApiError ? e.message : 'โหลด Phase ไม่สำเร็จ'));
  useEffect(() => { setState(null); setMode(null); void load(); }, [row.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn: () => Promise<unknown>, ok: string, reloadTasks = false) => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      await fn();
      await load();
      if (reloadTasks) await reloadProjectTasks();
      setMode(null); setSummary(''); setPicked([]); setNotice(ok);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'ทำรายการไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally { setBusy(false); }
  };

  const top = tasks.filter((t) => !t.parentTaskId);
  const current = top.filter((t) => t.phaseNo === undefined);
  const done = current.filter((t) => t.status === 'done').length;
  const open = current.length - done;
  const nameOf = (id?: string) => { const e = employees.find((x) => x.id === id); return e ? displayName(e) : ''; };

  if (!state) return <p className="text-[13px] text-ink-3 px-1 py-6">{error || 'กำลังโหลด Phase…'}</p>;
  const pending = state.requirements.filter((q) => q.usedPhaseNo === undefined);
  const closed = state.phases.filter((p) => p.closedAt).reverse();
  const now = state.phases.find((p) => p.no === state.current);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-4 items-start">
      <section className={`${CARD} overflow-hidden`}>
        <div className={CARD_H}>
          <h2 className={`${CARD_TITLE} inline-flex items-center gap-2`}>
            <Flag size={16} className="text-brand" />
            {state.open ? <>Phase {state.current} <span className="text-[12px] font-normal text-ink-3">· ตอนนี้</span></> : <>ปิด Phase {state.current - 1} แล้ว <span className="text-[12px] font-normal text-ink-3">· รอเริ่ม Phase {state.current}</span></>}
          </h2>
          <span className="text-[12px] text-ink-3 tabular-nums">งานเสร็จ {done}/{current.length}</span>
        </div>
        <dl className="grid grid-cols-[96px_minmax(0,1fr)] gap-x-3 gap-y-2 px-[18px] pb-4 text-[13px]">
          <dt className="text-ink-3">เริ่มเมื่อ</dt><dd className="text-ink">{state.open ? day(now?.startedAt) : '—'}</dd>
          {state.open && now && now.requirements.length > 0 && <><dt className="text-ink-3">เริ่มจาก</dt><dd className="text-ink">{now.requirements.join(' · ')}</dd></>}
          <dt className="text-ink-3">สิ้นสุดโครงการ</dt><dd className="text-ink">{row.endDate || '—'}</dd>
        </dl>

        {notice && <p role="status" className="mx-[18px] mb-3 flex items-center gap-2 rounded-[10px] bg-[#E7F6EC] text-[#15803D] px-3.5 py-2.5 text-[13px] font-semibold"><Check size={15} /> {notice}</p>}

        {mode === 'close' && (
          <div className="mx-[18px] mb-4 space-y-2.5 rounded-xl border border-line p-3.5">
            <label htmlFor="phase-summary" className="block text-[13px] font-bold text-ink">สรุป Phase {state.current} <span className="text-[#B42318]">*</span></label>
            <textarea id="phase-summary" rows={3} autoFocus value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="ทำอะไรไปแล้ว ได้ผลยังไง" className={`${field} py-2.5 resize-y`} />
            <p className="text-[12px] text-ink-3">{open > 0 ? `งานที่ยังไม่เสร็จ ${open} งาน จะยกไป Phase ${state.current + 1}` : 'งานเสร็จครบทุกงาน'}</p>
          </div>
        )}
        {mode === 'start' && (
          <div className="mx-[18px] mb-4 space-y-2 rounded-xl border border-line p-3.5">
            <p className="text-[13px] font-bold text-ink">เลือก requirement มาเป็นงานใน Phase {state.current}</p>
            {pending.length === 0 ? <p className="text-[12.5px] text-ink-3">ยังไม่มี requirement · เริ่มได้เลยแล้วเพิ่มงานทีหลัง</p> : pending.map((q) => (
              <label key={q.id} className="flex items-start gap-2.5 text-[13px] text-ink cursor-pointer">
                <input type="checkbox" className="mt-0.5 accent-brand" checked={picked.includes(q.id)} onChange={(e) => setPicked((l) => (e.target.checked ? [...l, q.id] : l.filter((x) => x !== q.id)))} />
                <span>{q.text}</span>
              </label>
            ))}
            {open > 0 && <p className="text-[12px] text-ink-3">มีงานที่ยกมาจาก Phase ก่อน {open} งาน</p>}
          </div>
        )}
        {error && <p role="alert" className="mx-[18px] mb-3 text-[12.5px] text-[#B42318]">{error}</p>}

        <div className="flex flex-wrap items-center justify-end gap-2 px-[18px] py-3 border-t border-line bg-soft">
          {!canManage && <span className="mr-auto text-[12px] text-ink-3">{running ? 'เจ้าของโครงการเป็นคนปิด/เริ่ม Phase' : 'ใช้ได้เมื่อโครงการกำลังดำเนินการ'}</span>}
          {canManage && mode && <button type="button" className={BTN} onClick={() => { setMode(null); setError(''); }}>ยกเลิก</button>}
          {canManage && state.open && (mode === 'close'
            ? <button type="button" className={BTN_PRI} disabled={busy || !summary.trim()} onClick={() => run(() => closeProjectPhase(row.id, summary.trim()), `ปิด Phase ${state.current} แล้ว`, true)}>{busy ? 'กำลังบันทึก…' : `ยืนยันปิด Phase ${state.current}`}</button>
            : !mode && <button type="button" className={BTN_PRI} onClick={() => { setMode('close'); setNotice(''); }}>ปิด Phase {state.current}</button>)}
          {canManage && !state.open && (mode === 'start'
            ? <button type="button" className={BTN_PRI} disabled={busy} onClick={() => run(() => startProjectPhase(row.id, picked), `เริ่ม Phase ${state.current} แล้ว${picked.length ? ` · งานใหม่ ${picked.length} งาน` : ''}`, true)}><Play size={15} /> {busy ? 'กำลังเริ่ม…' : `เริ่ม Phase ${state.current}`}</button>
            : !mode && <button type="button" className={BTN_PRI} onClick={() => { setMode('start'); setPicked(pending.map((q) => q.id)); setNotice(''); }}><Play size={15} /> เริ่ม Phase {state.current}</button>)}
        </div>
      </section>

      <section className={`${CARD} overflow-hidden`}>
        <div className={CARD_H}><h2 className={CARD_TITLE}>Requirement รอ Phase ถัดไป</h2><span className="text-[12px] text-ink-3 tabular-nums">{pending.length}</span></div>
        {pending.length === 0 && <p className="px-[18px] pb-3 text-[13px] text-ink-3">ยังไม่มี requirement</p>}
        {pending.length > 0 && (
          <ul className="px-[18px] pb-3 space-y-1.5">
            {pending.map((q) => (
              <li key={q.id} className="flex items-start gap-2 text-[13px]">
                <span className="mt-[7px] w-1.5 h-1.5 rounded-full bg-ink-3 shrink-0" />
                <span className="min-w-0 flex-1 text-ink">{q.text}<small className="block text-[11.5px] text-ink-3">{nameOf(q.createdBy)}</small></span>
                {(q.createdBy === me || isOwnerMe || isExec) && (
                  <button type="button" aria-label={`ลบ ${q.text}`} onClick={() => run(() => deleteProjectRequirement(row.id, q.id), 'ลบ requirement แล้ว')}
                    className="grid place-items-center w-7 h-7 rounded-lg text-ink-3 hover:bg-soft hover:text-ink cursor-pointer"><X size={14} /></button>
                )}
              </li>
            ))}
          </ul>
        )}
        {onTeam && running && (
          <form className="flex gap-2 px-[18px] pb-4" onSubmit={(e) => { e.preventDefault(); if (reqText.trim()) void run(() => addProjectRequirement(row.id, reqText.trim()), 'จด requirement แล้ว').then(() => setReqText('')); }}>
            <input value={reqText} onChange={(e) => setReqText(e.target.value)} placeholder="จด requirement สำหรับ Phase ถัดไป" aria-label="requirement ใหม่" className={`${field} h-9`} />
            <button type="submit" className={BTN} disabled={busy || !reqText.trim()}><ListPlus size={15} /> จด</button>
          </form>
        )}

        <div className={CARD_H + ' border-t border-line'}><h2 className={CARD_TITLE}>ประวัติ Phase</h2></div>
        {closed.length === 0 ? <p className="px-[18px] pb-5 text-[13px] text-ink-3">ยังไม่มี Phase ที่ปิดแล้ว</p> : (
          <ul className="border-t border-line divide-y divide-line">
            {closed.map((p) => {
              const its = top.filter((t) => t.phaseNo === p.no);
              return (
                <li key={p.no}>
                  <details className="group">
                    <summary className="flex items-center gap-2 px-[18px] py-2.5 cursor-pointer list-none hover:bg-soft">
                      <ChevronRight size={15} className="text-ink-3 transition-transform group-open:rotate-90" />
                      <b className="text-[13px] font-semibold text-ink">Phase {p.no}</b>
                      <span className="text-[12px] text-ink-3">{day(p.startedAt)} – {day(p.closedAt)}</span>
                      <span className="ml-auto text-[12px] text-ink-3 tabular-nums">เสร็จ {p.done}/{p.tasks}{p.carriedOver ? ` · ยกไป ${p.carriedOver}` : ''}</span>
                    </summary>
                    <div className="px-[18px] pb-3.5 pl-[41px] space-y-2 text-[13px]">
                      {p.summary && <p className="text-ink whitespace-pre-wrap">{p.summary}</p>}
                      <p className="text-[12px] text-ink-3">ปิดโดย {nameOf(p.closedBy) || '—'}{p.requirements.length > 0 && ` · เริ่มจาก ${p.requirements.join(' · ')}`}</p>
                      {its.length > 0 && (
                        <ul className="space-y-1">
                          {its.map((t) => (
                            <li key={t.id}>
                              <button type="button" onClick={() => openTaskPopup(t.id)} className="flex items-center gap-2 text-left hover:underline cursor-pointer">
                                {t.status === 'done' ? <Check size={13} className="text-[#15803D] shrink-0" /> : <X size={13} className="text-ink-3 shrink-0" />}
                                <span className={t.status === 'done' ? 'text-ink' : 'text-ink-3 line-through'}>{t.title}</span>
                                <span className="text-[11.5px] text-ink-3">{t.assigneeEmployeeIds.map(nameOf).filter(Boolean).join(', ')}</span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
