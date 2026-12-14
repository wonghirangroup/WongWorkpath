import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ShieldCheck, UserCheck, X } from 'lucide-react';
import { useAppData } from '../../context/AppDataContext';
import { ApiError } from '../../lib/api';
import PeoplePicker from '../ui/PeoplePicker';
import { BTN, BTN_PRI } from '../ui/wp';
import type { ProjectRow } from './types';
import { isProjectDelegate, type DelegatePerm } from '../../lib/ownership';
import { defaultReviewersFor, updateProjectReviewers, useReviewerSettings } from '../../lib/reviewerSettings';
import { displayName } from '../../lib/people';

const PERMS: { id: DelegatePerm; label: string }[] = [
  { id: 'task_start', label: 'อนุมัติงานก่อนเริ่ม' },
  { id: 'flag', label: 'อนุมัติงานสำคัญ (ติดธง)' },
  { id: 'close', label: 'อนุมัติปิด/เปิดโครงการ' },
  { id: 'edit', label: 'แก้โครงการ + ตั้งค่า' },
];

// ตั้งค่าโครงการ (ผู้บริหารเท่านั้น, server sql/067):
// · อนุมัติงานก่อนเริ่ม — on: every new task in this project waits for an executive or the delegate before it starts.
// · ผู้แทนผู้บริหาร — acts for an executive in this project only, with the rights ticked below (sql/068).
// · ผู้ตรวจงาน (2569-12-09) — who a new task here goes to for review (pre-filled in the add-task form, changeable).
//   Set by executives, the delegate and the project's main owners. None = ผู้แทน → executives.
// The delegate opens this too: read-only, except the switch when they hold 'edit'. Main owners: ผู้ตรวจงาน only.
export default function ProjectSettingsModal({ project, onClose, onNotice }: { project: ProjectRow; onClose: () => void; onNotice?: (msg: string) => void }) {
  const { employees, handleProjectSettings, currentUser } = useAppData();
  const isExec = currentUser?.accountType === 'executive';
  const me = currentUser?.id ?? '';
  const isDelegate = isProjectDelegate(project, me);
  // ผู้ใช้ 14 ธ.ค. 2569: ผู้รับผิดชอบหลัก can turn อนุมัติงานก่อนเริ่ม on/off too.
  const canSwitch = isExec || isProjectDelegate(project, me, 'edit') || (!!me && project.ownerEmployeeIds.includes(me));
  const canReviewers = isExec || isDelegate || (!!me && project.ownerEmployeeIds.includes(me));
  const canSave = canSwitch || canReviewers;
  const rvSettings = useReviewerSettings();
  const savedReviewers = rvSettings?.projects?.[project.id] ?? [];
  const [reviewers, setReviewers] = useState<string[] | null>(null);
  const reviewerIds = reviewers ?? savedReviewers;
  const fallback = defaultReviewersFor({ id: '', ownerEmployeeIds: project.ownerEmployeeIds }, null, employees);
  // ผู้ใช้ 14 ธ.ค. 2569: the ผู้รับผิดชอบหลัก picks the ผู้แทน too, but may only grant อนุมัติงานก่อนเริ่ม.
  const isOwnerHere = !isExec && !!me && project.ownerEmployeeIds.includes(me);
  const canDelegate = isExec || isOwnerHere;
  const permEditable = (id: DelegatePerm) => isExec || (isOwnerHere && id === 'task_start');
  const [perms, setPerms] = useState<DelegatePerm[]>(project.delegatePerms ?? ['task_start', 'flag']);
  const togglePerm = (id: DelegatePerm) => setPerms((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const [on, setOn] = useState(Boolean(project.taskApproval));
  const [delegate, setDelegate] = useState<string[]>(project.approvalDelegateId ? [project.approvalDelegateId] : []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const people = employees.filter((e) => e.accountType !== 'executive' && e.isActive !== false);
  const anyone = employees.filter((e) => e.isActive !== false && e.accountType !== 'superadmin');
  const nameOf = (id: string) => { const e = employees.find((x) => x.id === id); return e ? displayName(e) : ''; };

  const save = async () => {
    setBusy(true); setError('');
    try {
      if (canReviewers && reviewers && reviewers.join(',') !== savedReviewers.join(',')) await updateProjectReviewers(project.id, reviewers);
      if (canSwitch) await handleProjectSettings(project.id, canDelegate ? { taskApproval: on, approvalDelegateId: delegate[0] ?? null, delegatePerms: perms } : { taskApproval: on });
      onNotice?.('บันทึกตั้งค่าโครงการแล้ว');
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'บันทึกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally { setBusy(false); }
  };

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[rgba(11,27,54,.35)]" role="dialog" aria-modal="true" aria-labelledby="ps-title"
      onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="w-full max-w-lg rounded-2xl bg-white shadow-[0_24px_64px_rgba(11,27,54,.25)]">
        <div className="flex items-start gap-3 px-5 pt-4 pb-3 border-b border-line">
          <div className="min-w-0 flex-1">
            <h2 id="ps-title" className="text-[17px] font-bold text-ink">ตั้งค่าโครงการ</h2>
            <p className="mt-0.5 text-[12.5px] text-ink-3 truncate">{project.code} · {project.title}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="ปิด" className="text-ink-3 hover:text-ink cursor-pointer"><X size={18} /></button>
        </div>

        {/* Two groups (ผู้ใช้ 2569-12-09 — "ผู้ตรวจงาน vs ผู้แทน looks like the same thing"):
            ตรวจงาน = everyday pass / send back · อนุมัติแทนผู้บริหาร = the executive's own steps. */}
        <div className="px-5 py-4 space-y-3">
          <section className="rounded-xl border border-line p-4">
            <div className="flex items-start gap-2.5 mb-3">
              <span className="w-8 h-8 rounded-lg bg-brand-soft text-brand-ink grid place-items-center shrink-0"><UserCheck size={16} /></span>
              <div className="min-w-0">
                <h3 className="text-[14px] font-semibold text-ink">ตรวจงาน</h3>
                <p className="text-[12.5px] text-[#6F6F6F]">กดผ่าน หรือส่งกลับให้แก้ งานในโครงการนี้</p>
              </div>
            </div>
            <PeoplePicker id="ps-reviewers" label="ผู้ตรวจงาน" people={anyone} value={reviewerIds} multiple
              onChange={setReviewers} placeholder={`ไม่ได้ตั้ง · ใช้ ${fallback.map(nameOf).filter(Boolean).join(', ') || 'ไม่มีผู้ตรวจ'}`} />
            <p className="mt-1 text-[12px] text-ink-3">ใส่ให้ตอนเพิ่มงาน เปลี่ยนได้ทุกงาน</p>
          </section>

          <section className="rounded-xl border border-line p-4 space-y-3.5">
            <div className="flex items-start gap-2.5">
              <span className="w-8 h-8 rounded-lg bg-soft-2 text-ink-2 grid place-items-center shrink-0"><ShieldCheck size={16} /></span>
              <div className="min-w-0">
                <h3 className="text-[14px] font-semibold text-ink">อนุมัติแทนผู้บริหาร</h3>
                <p className="text-[12.5px] text-[#6F6F6F]">ขั้นที่ปกติผู้บริหารเป็นคนกด เช่น งานสำคัญ (ติดธง)</p>
              </div>
            </div>
            {canDelegate ? (
              <PeoplePicker id="ps-delegate" label="ผู้แทน (1 คน)" people={people} value={delegate} onChange={(ids) => { const next = ids.slice(-1); setDelegate(next); if (isOwnerHere && next[0] !== project.approvalDelegateId) setPerms((p) => p.filter((x) => x === 'task_start')); }} placeholder="ไม่มี · ผู้บริหารอนุมัติเอง" />
            ) : isDelegate ? (
              <p className="text-[13px] text-ink"><span className="font-semibold">คุณเป็นผู้แทน</span> ของโครงการนี้</p>
            ) : (
              <p className="text-[13px] text-ink-2">ผู้แทน: <span className="text-ink">{project.approvalDelegateId ? nameOf(project.approvalDelegateId) || '—' : 'ไม่มี · ผู้บริหารอนุมัติเอง'}</span></p>
            )}
            {delegate.length > 0 && (canDelegate || isDelegate) && (
              <fieldset>
                <legend className="text-[12.5px] font-semibold text-ink mb-1.5">{canDelegate ? 'ผู้แทนทำแทนได้' : 'สิทธิ์ของคุณ'}</legend>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {PERMS.map((p) => {
                    const checked = perms.includes(p.id);
                    return (
                      <label key={p.id} className={`flex items-center gap-2 h-9 px-3 rounded-[10px] border text-[13px] ${checked ? 'border-brand bg-brand-soft text-brand-ink' : 'border-line text-ink-2'} ${permEditable(p.id) ? 'cursor-pointer' : canDelegate ? 'opacity-60' : ''}`}>
                        <input type="checkbox" className="sr-only" checked={checked} disabled={!permEditable(p.id)} onChange={() => togglePerm(p.id)} />
                        <span className={`w-4 h-4 rounded flex items-center justify-center shrink-0 ${checked ? 'bg-brand text-white' : 'border border-line-2 bg-white'}`}>{checked && <Check size={12} strokeWidth={3} />}</span>
                        {p.label}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            )}
            <div className="flex items-start gap-3 pt-3 border-t border-line">
              <div className="min-w-0 flex-1">
                <p id="ps-approval" className="text-[13.5px] font-semibold text-ink">อนุมัติงานก่อนเริ่ม</p>
                <p className="text-[12.5px] text-[#6F6F6F]">เปิด = งานใหม่ต้องรอผู้บริหารหรือผู้แทนอนุมัติก่อนเริ่ม</p>
              </div>
              <button type="button" role="switch" aria-checked={on} aria-labelledby="ps-approval" disabled={!canSwitch} onClick={() => setOn((v) => !v)}
                className={`relative w-11 h-6 rounded-full shrink-0 cursor-pointer disabled:cursor-not-allowed disabled:opacity-60 transition-colors ${on ? 'bg-brand' : 'bg-[#CBD5E1]'}`}>
                <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : ''}`} />
              </button>
            </div>
            {!on && project.taskApproval && <p className="-mt-2 text-[12.5px] text-ink-2">ปิดแล้ว งานที่รออนุมัติอยู่จะเริ่มได้ทันที</p>}
          </section>
          {error && <p role="alert" className="text-[13px] text-[#B42318] bg-[#FDF2F3] rounded-[10px] px-3.5 py-2.5">{error}</p>}
        </div>

        <div className="flex justify-end gap-2 px-5 py-3 border-t border-line">
          <button type="button" className={BTN} onClick={onClose}>{canSave ? 'ยกเลิก' : 'ปิด'}</button>
          {canSave && <button type="button" className={BTN_PRI} disabled={busy} onClick={save}>{busy ? 'กำลังบันทึก…' : 'บันทึก'}</button>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
