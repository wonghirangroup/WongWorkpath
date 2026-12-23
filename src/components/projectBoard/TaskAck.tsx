// หัวหน้ารับทราบงาน (req 2569-12-03 ข้อ 1–2, server migration 063).
// A task an employee creates waits for their ฝ่าย head (or deputy) — work goes on meanwhile, with a badge.
// ไม่อนุมัติ = reason + confirm, and the task can't start or be sent until the head changes it to อนุมัติ.
import { isProjectDelegate } from '../../lib/ownership';
import { useEffect, useRef, useState } from 'react';
import { Check, Clock, RotateCcw, X } from 'lucide-react';
import { useAppData } from '../../context/AppDataContext';
import { useConfirm } from '../../context/ConfirmContext';
import { stepConfirm, ConfirmedStep } from '../../lib/stepConfirm';
import { ApiError } from '../../lib/api';
import { openTaskPopup, takeTaskFocus } from '../../lib/taskPopup';
import { displayName } from '../../lib/people';
import type { ProjectTaskItem } from './types';
import { BTN_SM, CARD, CARD_H, CARD_TITLE, TONE } from '../ui/wp';

// A finished / deleted task no longer waits for the head (ack_reject is refused once done) — hide it everywhere.
const waiting = (t: ProjectTaskItem) => t.ackStatus === 'wait' && t.status !== 'done';
const live = (t: ProjectTaskItem) => waiting(t) || t.ackStatus === 'no';
/** No head on the task = a head's / deputy's own task, acknowledged by the executives (ผู้ใช้ 14 ธ.ค. 2569). */
const ackWho = (t: ProjectTaskItem) => (t.ackHeadId ? 'หัวหน้า' : 'ผู้บริหาร');

/** Small badge after a task's title — nothing once the head has acknowledged it. */
function HeadAckChip({ task }: { task: ProjectTaskItem }) {
  if (!live(task)) return null;
  const no = task.ackStatus === 'no';
  return (
    <span className="inline-flex items-center px-1.5 rounded-md text-[11.5px] font-semibold whitespace-nowrap shrink-0"
      style={no ? { backgroundColor: TONE.late.bg, color: TONE.late.fg } : { backgroundColor: TONE.draft.bg, color: TONE.draft.fg }}>
      {no ? `${ackWho(task)}ไม่อนุมัติ` : `รอ${ackWho(task)}รับทราบ`}
    </span>
  );
}

function useAck() {
  const { currentUser, employees, handleTaskAction } = useAppData();
  const confirm = useConfirm();
  const me = currentUser?.id ?? '';
  const nameOf = (id?: string) => { const e = employees.find((x) => x.id === id); return e ? displayName(e) : 'หัวหน้า'; };
  const isHeadOf = (t: ProjectTaskItem) => t.ackHeadId === me || currentUser?.accountType === 'executive';
  /** Asks "ยืนยัน?" first (lib/stepConfirm) — false = they cancelled. */
  const ask = (step: ConfirmedStep, t: ProjectTaskItem) => confirm(stepConfirm(step, t.title));
  return { me, nameOf, isHeadOf, handleTaskAction, ask };
}

const errText = (err: unknown) => (err instanceof ApiError ? err.message : 'บันทึกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');

/** ไม่อนุมัติ — reason required, then confirm. Sits above the task popup. */
function RejectDialog({ task, onClose, onDone, action = 'ack_reject' }: { task: ProjectTaskItem; onClose: () => void; onDone: (msg: string) => void; action?: 'ack_reject' | 'exec_reject' }) {
  const { nameOf, handleTaskAction } = useAck();
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const confirm = async () => {
    if (!why.trim()) { setError('กรุณาใส่เหตุผล'); return; }
    setBusy(true); setError('');
    try {
      await handleTaskAction(task.id, action, { note: why.trim() });
      onDone(`ไม่อนุมัติ "${task.title}" แล้ว · เปลี่ยนใจได้ในหน้างาน`);
      onClose();
    } catch (err) { setError(errText(err)); } finally { setBusy(false); }
  };
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-[rgba(11,27,54,.35)]" role="dialog" aria-modal="true" aria-labelledby="ack-reject-title"
      onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
      <div className="w-full max-w-md rounded-2xl bg-white shadow-[0_24px_64px_rgba(11,27,54,.25)]">
        <div className="flex items-start gap-3 px-5 pt-4 pb-2">
          <div className="min-w-0 flex-1">
            <h2 id="ack-reject-title" className="text-[16px] font-bold text-ink">ไม่อนุมัติงานนี้?</h2>
            <p className="mt-0.5 text-[12.5px] text-ink-3">{task.title} · {nameOf(task.creatorEmployeeId)}จะเริ่มหรือส่งงานนี้ไม่ได้ จนกว่าคุณจะเปลี่ยนเป็นอนุมัติ</p>
          </div>
          <button type="button" onClick={onClose} aria-label="ปิด" className="text-ink-3 hover:text-ink cursor-pointer"><X size={18} /></button>
        </div>
        <div className="px-5 pb-3">
          <label htmlFor="ack-why" className="block text-[12.5px] font-semibold text-ink mb-1.5">เหตุผล (คนสร้างงานจะเห็น) <span className="text-[#B42318]">*</span></label>
          <textarea id="ack-why" rows={3} autoFocus value={why} onChange={(e) => { setWhy(e.target.value); setError(''); }} placeholder="เช่น ซ้ำกับงานที่มีอยู่แล้ว"
            className={`w-full p-3 text-[13.5px] border rounded-[10px] placeholder:text-[#767676] focus:outline-none focus:border-brand ${error ? 'border-[#E0566F]' : 'border-line-2'}`} />
          <p className="mt-1 text-[12px] text-ink-3">กดพลาดไม่เป็นไร เปลี่ยนเป็นอนุมัติทีหลังได้</p>
          {error && <p role="alert" className="mt-1.5 text-[12.5px] text-[#B42318]">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 px-5 py-3 border-t border-line">
          <button type="button" onClick={onClose} className={BTN_SM}>ยกเลิก</button>
          <button type="button" onClick={confirm} disabled={busy}
            className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-[9px] bg-[#B42318] hover:bg-[#9B1C14] text-white text-[12.5px] font-semibold cursor-pointer disabled:opacity-50">
            {busy ? 'กำลังบันทึก…' : 'ยืนยันไม่อนุมัติ'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Whoever acknowledged it may take it back (กดพลาด) until the task is done — the same spot shows รับทราบ again. */
const undoable = (t: ProjectTaskItem, me: string, isHead: boolean) =>
  t.ackStatus === 'ok' && t.status !== 'done' && (t.ackBy ? t.ackBy === me : isHead);

/** The note at the top of the task popup: who it waits on, and the head's / creator's buttons. */
function HeadAckNote({ task, onNotice }: { task: ProjectTaskItem; onNotice: (msg: string) => void }) {
  const { me, nameOf, isHeadOf, handleTaskAction, ask } = useAck();
  const [rejecting, setRejecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Opened from the LINE card's รับทราบ button: scroll here and glow for a moment.
  const boxRef = useRef<HTMLDivElement>(null);
  const [glow, setGlow] = useState(false);
  const isHead = isHeadOf(task);
  const shown = live(task) || undoable(task, me, isHead);
  useEffect(() => {
    if (!shown || !takeTaskFocus(task.id, 'ack')) return;
    const t1 = setTimeout(() => { boxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); setGlow(true); }, 250);
    const t2 = setTimeout(() => setGlow(false), 2600);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [shown, task.id]);
  if (!shown) return null;
  const glowCls = `transition-shadow duration-500 ${glow ? 'shadow-[0_0_0_3px_rgba(0,102,255,.35)]' : ''}`;
  const head = task.ackHeadId ? nameOf(task.ackHeadId) : 'ผู้บริหาร';
  const run = async (action: 'ack' | 'ack_rerequest' | 'ack_undo', msg: string) => {
    if (!(await ask(action, task))) return;
    setBusy(true); setError('');
    try { await handleTaskAction(task.id, action); onNotice(msg); } catch (err) { setError(errText(err)); } finally { setBusy(false); }
  };
  const mine = task.creatorEmployeeId === me || task.assigneeEmployeeIds.includes(me);

  if (task.ackStatus === 'ok') {
    return (
      <div ref={boxRef} className={`flex items-start gap-2.5 rounded-[10px] px-3.5 py-3 ${glowCls}`} style={{ backgroundColor: TONE.done.bg }}>
        <Check size={17} className="shrink-0 mt-0.5" style={{ color: TONE.done.fg }} />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold text-ink">คุณรับทราบงานนี้แล้ว</p>
          <p className="text-[12.5px] text-ink-2">กดพลาด? ยกเลิกได้จนกว่างานจะเสร็จ</p>
          <div className="flex flex-wrap gap-2 mt-2">
            <button type="button" className={BTN_SM} disabled={busy} onClick={() => run('ack_undo', `ยกเลิกรับทราบ "${task.title}" แล้ว`)}><RotateCcw size={14} /> ยกเลิกรับทราบ</button>
          </div>
          {error && <p role="alert" className="mt-1.5 text-[12.5px] text-[#B42318]">{error}</p>}
        </div>
      </div>
    );
  }
  if (task.ackStatus === 'wait') {
    return (
      <div ref={boxRef} className={`flex items-start gap-2.5 rounded-[10px] px-3.5 py-3 ${glowCls}`} style={{ backgroundColor: TONE.work.bg }}>
        <Clock size={17} className="shrink-0 mt-0.5" style={{ color: TONE.work.fg }} />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold text-ink">{isHead ? `${nameOf(task.creatorEmployeeId)}สร้างงานนี้ · รอคุณรับทราบ` : `รอ${head}รับทราบ`}</p>
          <p className="text-[12.5px] text-ink-2">{isHead ? 'ระหว่างนี้คนทำเริ่มงานได้ตามปกติ' : 'ทำงานได้ตามปกติระหว่างรอ'}</p>
          {isHead && (
            <div className="flex flex-wrap gap-2 mt-2">
              <button type="button" className={BTN_SM} disabled={busy} onClick={() => setRejecting(true)}>ไม่อนุมัติ</button>
              <button type="button" disabled={busy} onClick={() => run('ack', `รับทราบ "${task.title}" แล้ว`)}
                className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-[9px] bg-brand hover:bg-brand-hover text-white text-[12.5px] font-semibold cursor-pointer disabled:opacity-50"><Check size={14} /> รับทราบ</button>
            </div>
          )}
          {error && <p role="alert" className="mt-1.5 text-[12.5px] text-[#B42318]">{error}</p>}
        </div>
        {rejecting && <RejectDialog task={task} onClose={() => setRejecting(false)} onDone={onNotice} />}
      </div>
    );
  }
  return (
    <div ref={boxRef} className={`flex items-start gap-2.5 rounded-[10px] px-3.5 py-3 ${glowCls}`} style={{ backgroundColor: TONE.late.bg }}>
      <X size={17} className="shrink-0 mt-0.5" style={{ color: TONE.late.fg }} />
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-semibold" style={{ color: TONE.late.fg }}>{head}ไม่อนุมัติงานนี้</p>
        {task.ackReason && <p className="text-[13px] text-ink whitespace-pre-wrap">{task.ackReason}</p>}
        {(isHead || mine) && (
          <div className="flex flex-wrap gap-2 mt-2">
            {isHead ? (
              <button type="button" disabled={busy} onClick={() => run('ack', `อนุมัติ "${task.title}" แล้ว · ทำงานต่อได้`)}
                className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-[9px] bg-brand hover:bg-brand-hover text-white text-[12.5px] font-semibold cursor-pointer disabled:opacity-50"><Check size={14} /> เปลี่ยนเป็นอนุมัติ</button>
            ) : (
              <button type="button" className={BTN_SM} disabled={busy} onClick={() => run('ack_rerequest', `ส่งให้${ackWho(task)}รับทราบอีกครั้งแล้ว`)}><RotateCcw size={14} /> แก้แล้วขอใหม่</button>
            )}
          </div>
        )}
        {error && <p role="alert" className="mt-1.5 text-[12.5px] text-[#B42318]">{error}</p>}
      </div>
    </div>
  );
}

/** หน้าของฉัน (หัวหน้า/ผู้แทน): new tasks waiting for me to acknowledge — nothing when there are none. */
export function AckInbox() {
  const { projectTasks, projects, currentUser } = useAppData();
  const { me, nameOf, handleTaskAction, ask } = useAck();
  const [busyId, setBusyId] = useState('');
  const isExec = currentUser?.accountType === 'executive';
  // ผู้บริหาร: tasks a head / deputy made (no head on the row) — any executive may acknowledge.
  const list = projectTasks.filter((t) => waiting(t) && (t.ackHeadId === me || (isExec && !t.ackHeadId)));
  if (list.length === 0) return null;
  const ack = async (t: ProjectTaskItem) => {
    if (!(await ask('ack', t))) return;
    setBusyId(t.id);
    try { await handleTaskAction(t.id, 'ack'); } catch { openTaskPopup(t.id); } finally { setBusyId(''); }
  };
  return (
    <section className={`${CARD} overflow-hidden`} id="t-ack">
      <div className={CARD_H}>
        <h2 className={CARD_TITLE}>งานใหม่รอคุณรับทราบ <span className="text-ink-3 font-medium tabular-nums">{list.length}</span></h2>
      </div>
      <ul>
        {list.map((t) => (
          <li key={t.id} className="flex items-center gap-3 px-[18px] py-3 border-t border-line">
            <button type="button" onClick={() => openTaskPopup(t.id)} data-task-id={t.id} className="min-w-0 flex-1 text-left cursor-pointer" title={t.title}>
              <b className="block text-[14px] font-semibold text-ink truncate">{t.title}</b>
              <span className="block text-[12.5px] text-ink-3 truncate">{nameOf(t.creatorEmployeeId)} · {t.projectId ? projects.find((p) => p.id === t.projectId)?.title ?? 'โครงการ' : 'งานเดี่ยว'}</span>
            </button>
            <button type="button" onClick={() => openTaskPopup(t.id)} data-task-id={t.id} className={BTN_SM}>ดูงาน</button>
            <button type="button" disabled={busyId === t.id} onClick={() => ack(t)}
              className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-[9px] bg-brand hover:bg-brand-hover text-white text-[12.5px] font-semibold cursor-pointer disabled:opacity-50">รับทราบ</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ── ตั้งค่าโครงการ → อนุมัติงานก่อนเริ่ม (server migration 067) ─────────────────────────────────────────
// A task made in a project with the switch on waits for an executive or the project's delegate — and,
// unlike the head's acknowledgement, can't start until one of them says yes.
const execLive = (t: ProjectTaskItem) => t.execOk === 'wait' || t.execOk === 'no';

function useExecApprover() {
  const { currentUser, projects } = useAppData();
  return (t: ProjectTaskItem) => currentUser?.accountType === 'executive'
    || (!!t.projectId && isProjectDelegate(projects.find((p) => p.id === t.projectId), currentUser?.id, 'task_start'));
}

function ExecChip({ task }: { task: ProjectTaskItem }) {
  if (!execLive(task)) return null;
  const no = task.execOk === 'no';
  return (
    <span className="inline-flex items-center px-1.5 rounded-md text-[11.5px] font-semibold whitespace-nowrap shrink-0"
      style={no ? { backgroundColor: TONE.late.bg, color: TONE.late.fg } : { backgroundColor: TONE.draft.bg, color: TONE.draft.fg }}>
      {no ? 'ผู้บริหารไม่อนุมัติ' : 'รอผู้บริหารอนุมัติ'}
    </span>
  );
}

function ExecNote({ task, onNotice }: { task: ProjectTaskItem; onNotice: (msg: string) => void }) {
  const { me, nameOf, handleTaskAction, ask } = useAck();
  const canApprove = useExecApprover();
  const [rejecting, setRejecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!execLive(task)) return null;
  const approver = canApprove(task);
  const mine = task.creatorEmployeeId === me || task.assigneeEmployeeIds.includes(me);
  const run = async (action: 'exec_ok' | 'exec_rerequest', msg: string) => {
    if (!(await ask(action, task))) return;
    setBusy(true); setError('');
    try { await handleTaskAction(task.id, action); onNotice(msg); } catch (err) { setError(errText(err)); } finally { setBusy(false); }
  };
  const approveBtn = (label: string) => (
    <button type="button" disabled={busy} onClick={() => run('exec_ok', `อนุมัติ "${task.title}" แล้ว · เริ่มงานได้`)}
      className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-[9px] bg-brand hover:bg-brand-hover text-white text-[12.5px] font-semibold cursor-pointer disabled:opacity-50"><Check size={14} /> {label}</button>
  );
  if (task.execOk === 'wait') {
    return (
      <div className="flex items-start gap-2.5 rounded-[10px] px-3.5 py-3" style={{ backgroundColor: TONE.work.bg }}>
        <Clock size={17} className="shrink-0 mt-0.5" style={{ color: TONE.work.fg }} />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold text-ink">{approver ? `${nameOf(task.creatorEmployeeId)}สร้างงานนี้ · รอคุณอนุมัติ` : 'รอผู้บริหารอนุมัติก่อนเริ่มงาน'}</p>
          <p className="text-[12.5px] text-ink-2">{approver ? 'อนุมัติแล้วคนทำจึงเริ่มงานได้' : 'โครงการนี้ตั้งให้งานใหม่ต้องได้รับอนุมัติก่อน'}</p>
          {approver && (
            <div className="flex flex-wrap gap-2 mt-2">
              <button type="button" className={BTN_SM} disabled={busy} onClick={() => setRejecting(true)}>ไม่อนุมัติ</button>
              {approveBtn('อนุมัติ')}
            </div>
          )}
          {error && <p role="alert" className="mt-1.5 text-[12.5px] text-[#B42318]">{error}</p>}
        </div>
        {rejecting && <RejectDialog task={task} action="exec_reject" onClose={() => setRejecting(false)} onDone={onNotice} />}
      </div>
    );
  }
  return (
    <div className="flex items-start gap-2.5 rounded-[10px] px-3.5 py-3" style={{ backgroundColor: TONE.late.bg }}>
      <X size={17} className="shrink-0 mt-0.5" style={{ color: TONE.late.fg }} />
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-semibold" style={{ color: TONE.late.fg }}>{nameOf(task.execOkBy)}ไม่อนุมัติงานนี้</p>
        {task.execOkReason && <p className="text-[13px] text-ink whitespace-pre-wrap">{task.execOkReason}</p>}
        {(approver || mine) && (
          <div className="flex flex-wrap gap-2 mt-2">
            {approver ? approveBtn('เปลี่ยนเป็นอนุมัติ') : (
              <button type="button" className={BTN_SM} disabled={busy} onClick={() => run('exec_rerequest', 'ส่งขออนุมัติอีกครั้งแล้ว')}><RotateCcw size={14} /> แก้แล้วขอใหม่</button>
            )}
          </div>
        )}
        {error && <p role="alert" className="mt-1.5 text-[12.5px] text-[#B42318]">{error}</p>}
      </div>
    </div>
  );
}

/** Badges after a task's title: head acknowledgement + executive approval (nothing once both are done). */
export function AckChip({ task }: { task: ProjectTaskItem }) {
  return <><HeadAckChip task={task} /><ExecChip task={task} /></>;
}

/** Notes at the top of the task popup for both kinds of approval. */
export function AckNote({ task, onNotice }: { task: ProjectTaskItem; onNotice: (msg: string) => void }) {
  return <><ExecNote task={task} onNotice={onNotice} /><HeadAckNote task={task} onNotice={onNotice} /></>;
}

/** หน้าแรก (ผู้บริหาร / ผู้แทนของโครงการ): new tasks waiting for approval before they start. */
export function ExecApprovalInbox() {
  const { projectTasks, projects } = useAppData();
  const { nameOf, handleTaskAction, ask } = useAck();
  const canApprove = useExecApprover();
  const [busyId, setBusyId] = useState('');
  const list = projectTasks.filter((t) => t.execOk === 'wait' && canApprove(t));
  if (list.length === 0) return null;
  const ok = async (t: ProjectTaskItem) => {
    if (!(await ask('exec_ok', t))) return;
    setBusyId(t.id);
    try { await handleTaskAction(t.id, 'exec_ok'); } catch { openTaskPopup(t.id); } finally { setBusyId(''); }
  };
  return (
    <section className={`${CARD} overflow-hidden`} id="t-exec-ok">
      <div className={CARD_H}>
        <h2 className={CARD_TITLE}>งานรออนุมัติก่อนเริ่ม <span className="text-ink-3 font-medium tabular-nums">{list.length}</span></h2>
      </div>
      <ul>
        {list.map((t) => (
          <li key={t.id} className="flex items-center gap-3 px-[18px] py-3 border-t border-line">
            <button type="button" onClick={() => openTaskPopup(t.id)} data-task-id={t.id} className="min-w-0 flex-1 text-left cursor-pointer" title={t.title}>
              <b className="block text-[14px] font-semibold text-ink truncate">{t.title}</b>
              <span className="block text-[12.5px] text-ink-3 truncate">{nameOf(t.creatorEmployeeId)} · {projects.find((p) => p.id === t.projectId)?.title ?? 'โครงการ'}</span>
            </button>
            <button type="button" onClick={() => openTaskPopup(t.id)} data-task-id={t.id} className={BTN_SM}>ดูงาน</button>
            <button type="button" disabled={busyId === t.id} onClick={() => ok(t)}
              className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-[9px] bg-brand hover:bg-brand-hover text-white text-[12.5px] font-semibold cursor-pointer disabled:opacity-50">อนุมัติ</button>
          </li>
        ))}
      </ul>
    </section>
  );
}
