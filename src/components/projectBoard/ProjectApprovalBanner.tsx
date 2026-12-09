import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, FileEdit, Play, Send, Undo2, XCircle } from 'lucide-react';
import { Employee } from '../../types';
import { ProjectRow } from './types';
import { ApiError, ProjectApprovalLog, ProjectApprovalStep, fetchProjectApprovals } from '../../lib/api';
import { canSubmitProjectApproval, isApprovalGated } from '../../lib/projectApproval';
import { formatThaiDateTimeShort } from '../../lib/datetime';
import { displayName } from '../../lib/people';
import { useConfirm } from '../../context/ConfirmContext';

interface ProjectApprovalBannerProps {
  project: ProjectRow;
  employees: Employee[];
  currentUserId: string;
  isExecutive: boolean;
  // ผู้แทนที่มีสิทธิ์อนุมัติปิด/เปิดโครงการ (sql/068) answers close/reopen requests too — never their own.
  canDecideClose?: boolean;
  onAction: (step: ProjectApprovalStep, text?: string) => Promise<void>;
}

// อนุมัติโครงการ (server/routes/project-approvals.ts, sql/056) — a strip at the top of a project while something
// waits on the executive, or the last decision needs reading:
//   ร่าง/ไอเดีย → owner: "ส่งขออนุมัติ" (+ the last "ตีกลับเพราะ…")  ·  รออนุมัติ → exec: อนุมัติ / ตีกลับ · owner: ดึงคืน
//   รออนุมัติปิด / รอเปิดอีกครั้ง → exec: อนุมัติ / ไม่อนุมัติ (เหตุผล) · owner: ดึงคืน
//   ไม่อนุมัติปิด / เปิด → the reason, once, until the next request
// Nothing otherwise.
export default function ProjectApprovalBanner({ project, employees, currentUserId, isExecutive, canDecideClose, onAction }: ProjectApprovalBannerProps) {
  const confirm = useConfirm();
  const [log, setLog] = useState<ProjectApprovalLog[]>([]);
  const [notInstalled, setNotInstalled] = useState(false);
  const [busy, setBusy] = useState<ProjectApprovalStep | null>(null);
  const [error, setError] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetchProjectApprovals(project.id)
      .then((rows) => { if (!cancelled) { setLog(rows); setNotInstalled(false); } })
      .catch((err) => { if (!cancelled && err instanceof ApiError && (err.status === 404 || err.status === 503)) setNotInstalled(true); });
    return () => { cancelled = true; };
  }, [project.id, project.status]);

  const gated = isApprovalGated(project.status);
  const lastCR = log.find((l) => l.action.startsWith('close') || l.action.startsWith('reopen'));
  const closed = project.status === 'completed' || project.status === 'cancelled';
  const pendingClose = !gated && !closed && lastCR?.action === 'close_requested';
  const pendingReopen = closed && lastCR?.action === 'reopen_requested';
  const refusedClose = !gated && !closed && lastCR?.action === 'close_rejected';
  const refusedReopen = closed && lastCR?.action === 'reopen_rejected';
  const latest = log.find((l) => ['submitted', 'approved', 'rejected', 'withdrawn'].includes(l.action));

  const mode = gated ? 'open' : pendingClose || refusedClose ? 'close' : pendingReopen || refusedReopen ? 'reopen' : null;
  if (!mode) return null;

  const nameOf = (id?: string) => {
    const e = id ? employees.find((x) => x.id === id) : undefined;
    return e ? displayName(e) : 'ไม่ทราบผู้ใช้งาน';
  };
  const mine = canSubmitProjectApproval(project, currentUserId);
  // ผู้บริหารเป็นผู้รับผิดชอบหลัก (หรือคนกดเป็นผู้บริหาร) = ไม่ต้องขออนุมัติ — any owner just starts it (server project-approvals submit).
  const execOwner = project.ownerEmployeeIds.some((id) => { const e = employees.find((x) => x.id === id); return e?.accountType === 'executive' && e.isActive !== false; });
  const selfStart = isExecutive || execOwner;
  const decider = mode === 'open' ? isExecutive : isExecutive || (!!canDecideClose && lastCR?.actorEmployeeId !== currentUserId);
  const waiting = mode === 'open' ? project.status === 'pending_review' : pendingClose || pendingReopen;
  const refused = mode === 'open' ? !waiting && latest?.action === 'rejected' : refusedClose || refusedReopen;
  const refusal = mode === 'open' ? latest : lastCR;
  const steps = {
    open: { approve: 'approve', reject: 'reject', withdraw: 'withdraw' },
    close: { approve: 'close_approve', reject: 'close_reject', withdraw: 'close_withdraw' },
    reopen: { approve: 'reopen_approve', reject: 'reopen_reject', withdraw: 'close_withdraw' },
  }[mode] as Record<'approve' | 'reject' | 'withdraw', ProjectApprovalStep>;

  const run = async (step: ProjectApprovalStep, text?: string) => {
    setBusy(step);
    setError('');
    try {
      await onAction(step, text);
      setRejecting(false);
      setReason('');
    } catch (err) {
      if (err instanceof ApiError && (err.status === 404 || err.status === 503)) { setNotInstalled(true); return; }
      setError(err instanceof ApiError ? err.message : 'ทำรายการไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setBusy(null);
    }
  };

  const submit = async () => {
    const ok = selfStart
      ? await confirm({ title: 'เริ่มโครงการนี้?', message: `"${project.title}" · ${execOwner ? 'มีผู้บริหารเป็นผู้รับผิดชอบหลัก' : 'คุณเป็นผู้บริหาร'} ไม่ต้องขออนุมัติ เริ่มงานในโครงการได้ทันที`, confirmLabel: 'เริ่มโครงการ' })
      : await confirm({ title: 'ส่งโครงการให้ผู้บริหารอนุมัติ?', message: `"${project.title}" · ระหว่างรอยังแก้รายละเอียดได้ หรือดึงคำขอคืนได้`, confirmLabel: 'ส่งขออนุมัติ' });
    if (ok) run('submit');
  };

  const TITLES = {
    open: waiting ? (isExecutive ? 'โครงการนี้รอคุณอนุมัติ' : 'ส่งขออนุมัติแล้ว · รอผู้บริหาร') : refused ? 'ผู้บริหารตีกลับให้แก้ไข' : selfStart ? 'โครงการนี้ยังไม่เริ่ม' : 'โครงการนี้ยังเป็นร่าง',
    close: waiting ? (decider ? 'ขอปิดโครงการ · รอคุณอนุมัติ' : 'ส่งปิดโครงการแล้ว · รอผู้บริหาร') : 'ผู้บริหารยังไม่อนุมัติปิดโครงการ',
    reopen: waiting ? (decider ? 'ขอเปิดโครงการอีกครั้ง · รอคุณอนุมัติ' : 'ขอเปิดอีกครั้งแล้ว · รอผู้บริหาร') : 'ผู้บริหารไม่อนุมัติเปิดโครงการอีกครั้ง',
  };
  const body = mode === 'open' && !waiting && selfStart ? (execOwner ? 'มีผู้บริหารเป็นผู้รับผิดชอบหลัก · ไม่ต้องขออนุมัติ กดเริ่มโครงการได้เลย' : 'คุณเป็นผู้บริหาร · ไม่ต้องขออนุมัติ กดเริ่มโครงการได้เลย')
    : mode === 'open' && !waiting ? 'วางแผนและเพิ่มงานได้ แต่ยังเริ่มงานหรือส่งงานไม่ได้ จนกว่าผู้บริหารจะอนุมัติ'
    : waiting && lastCR && mode !== 'open' ? `ส่งโดย ${nameOf(lastCR.actorEmployeeId)} · ${formatThaiDateTimeShort(lastCR.createdAt)}${lastCR.note ? ` · ${lastCR.note}` : ''}`
    : waiting && latest?.action === 'submitted' ? `ส่งโดย ${nameOf(latest.actorEmployeeId)} · ${formatThaiDateTimeShort(latest.createdAt)}`
    : '';

  const tone = waiting ? { box: 'bg-[#FEF6EC] border-[#F6DDB5]', icon: 'text-[#B45309]', Icon: Clock }
    : refused ? { box: 'bg-[#FDF2F3] border-[#F5C2C7]', icon: 'text-[#B42318]', Icon: AlertTriangle }
    : { box: 'bg-soft border-line', icon: 'text-ink-3', Icon: FileEdit };

  const BTN = 'inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[10px] text-[13px] font-semibold cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed transition-colors';
  return (
    <div className={`rounded-2xl border px-4 py-3.5 ${tone.box}`} role="status">
      <div className="flex flex-col md:flex-row md:items-center gap-3">
        <tone.Icon size={20} className={`shrink-0 ${tone.icon}`} />
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-semibold text-ink">{TITLES[mode]}</p>
          {refused && refusal?.note && (
            <p className="text-[13px] text-ink mt-0.5"><span className="font-semibold">เหตุผล:</span> {refusal.note}<span className="text-ink-3"> · {nameOf(refusal.actorEmployeeId)} · {formatThaiDateTimeShort(refusal.createdAt)}</span></p>
          )}
          {body && <p className="text-[13px] text-ink-3">{body}</p>}
          {notInstalled && <p className="text-xs font-medium text-[#92400E] mt-1">ระบบอนุมัติฝั่งหลังบ้านยังไม่เปิดใช้งาน</p>}
        </div>

        <div className="flex flex-wrap gap-2 shrink-0">
          {mode === 'open' && !waiting && mine && (
            <button type="button" onClick={submit} disabled={!!busy || notInstalled} className={`${BTN} bg-brand hover:bg-brand-hover text-white`}>
              {selfStart ? <Play size={15} /> : <Send size={15} />} {busy === 'submit' ? (selfStart ? 'กำลังเริ่ม…' : 'กำลังส่ง…') : selfStart ? 'เริ่มโครงการ' : 'ส่งขออนุมัติ'}
            </button>
          )}
          {waiting && decider && !rejecting && (
            <>
              <button type="button" onClick={() => setRejecting(true)} disabled={!!busy || notInstalled} className={`${BTN} border border-[#F5C2C7] bg-white text-[#B42318] hover:bg-[#FDF2F3]`}>
                <XCircle size={15} /> {mode === 'open' ? 'ตีกลับ' : 'ไม่อนุมัติ'}
              </button>
              <button type="button" onClick={() => run(steps.approve)} disabled={!!busy || notInstalled} className={`${BTN} bg-[#15803D] hover:bg-[#166534] text-white`}>
                <CheckCircle2 size={15} /> {busy === steps.approve ? 'กำลังอนุมัติ…' : mode === 'close' ? 'อนุมัติปิดโครงการ' : mode === 'reopen' ? 'อนุมัติเปิดอีกครั้ง' : 'อนุมัติโครงการ'}
              </button>
            </>
          )}
          {waiting && !decider && mine && mode !== 'reopen' && (
            <button type="button" onClick={() => run(steps.withdraw)} disabled={!!busy || notInstalled} className={`${BTN} border border-line-2 bg-white text-ink hover:bg-soft`}>
              <Undo2 size={15} /> {busy === steps.withdraw ? 'กำลังดึงคืน…' : 'ดึงคำขอคืน'}
            </button>
          )}
        </div>
      </div>

      {rejecting && (
        <div className="mt-3 md:pl-8 space-y-2">
          <label htmlFor="reject-reason" className="block text-[13px] font-semibold text-ink">{mode === 'open' ? 'สิ่งที่ต้องแก้ไข' : 'เหตุผล'} <span className="text-[#B42318]">*</span></label>
          <textarea id="reject-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={mode === 'open' ? 'เช่น ขอแผนงานรายเดือนเพิ่ม' : 'เช่น ยังขาดสรุปผลโครงการ'}
            className="w-full p-2.5 text-[13.5px] bg-white border border-line-2 rounded-[10px] placeholder:text-[#767676] focus:outline-none focus:border-brand" />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => { setRejecting(false); setReason(''); }} className={`${BTN} border border-line-2 bg-white text-ink hover:bg-soft`}>ยกเลิก</button>
            <button type="button" onClick={() => run(steps.reject, reason.trim())} disabled={!reason.trim() || !!busy || notInstalled} className={`${BTN} bg-[#D92D20] hover:bg-[#B42318] text-white`}>
              {busy === steps.reject ? 'กำลังส่ง…' : mode === 'open' ? 'ตีกลับเป็นร่าง' : 'ยืนยันไม่อนุมัติ'}
            </button>
          </div>
        </div>
      )}

      {error && <p className="mt-2 text-[13px] text-[#B42318]">{error}</p>}
    </div>
  );
}
