import { useState, useEffect, useRef, FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { CheckCircle2, Info, X } from 'lucide-react';
import { Employee } from '../../types';
import { displayName } from '../../lib/people';
import PeoplePicker from '../ui/PeoplePicker';
import { BTN, BTN_PRI } from '../ui/wp';
import { ApiError, ChangeRequest } from '../../lib/api';
import { isOwner, resolveValidIds } from '../../lib/ownership';
import { useEscapeToClose } from '../../lib/useEscapeToClose';
import { useConfirm } from '../../context/ConfirmContext';
import { useAppData } from '../../context/AppDataContext';

export interface ResponsibleUpdates {
  ownerEmployeeIds: string[];
  memberEmployeeIds: string[];
  memberDuties: Record<string, string>;
}

interface AddResponsibleModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
  projectTitle: string;
  currentOwnerIds: string[];
  currentMemberIds: string[];
  currentMemberDuties: Record<string, string>;
  employees: Employee[];
  currentUserId: string;
  isExecutive: boolean;
  changeRequests: ChangeRequest[];
  onSave: (updates: ResponsibleUpdates) => Promise<void>;
  onRequestChange: (
    entityType: 'project' | 'project_task',
    entityId: string,
    requestType: 'edit' | 'delete',
    proposedChanges: Record<string, unknown> | undefined,
    reason: string
  ) => Promise<void>;
}

const REASON_MAX = 500;

// "เพิ่มผู้รับผิดชอบ" — ADD-only: pick new ผู้รับผิดชอบหลัก (owners, equal rights) and/or ผู้รับผิดชอบร่วม
// (members). Nobody already on the project can be removed from here. Uses the existing rules and
// change-request flow, nothing new on the server:
//  • a current owner or ผู้บริหาร saves straight away;
//  • anyone else gives a reason and sends a request (pending until approved — nothing changes yet).
// The request carries the full new lists (current + added), exactly what EditProjectModal sends.
export default function AddResponsibleModal({
  isOpen, onClose, projectId, projectTitle, currentOwnerIds, currentMemberIds, currentMemberDuties,
  employees, currentUserId, isExecutive, changeRequests, onSave, onRequestChange,
}: AddResponsibleModalProps) {
  const confirm = useConfirm();
  const isSuper = useAppData().currentUser?.accountType === 'superadmin';
  const canEditDirectly = isExecutive || isSuper || isOwner(resolveValidIds(currentOwnerIds, employees), currentUserId);
  const pendingRequest = changeRequests.find(
    (r) => r.entityType === 'project' && r.entityId === projectId && r.status === 'pending'
  );
  const [newOwnerIds, setNewOwnerIds] = useState<string[]>([]);
  const [newMemberIds, setNewMemberIds] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [reasonTouched, setReasonTouched] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [sent, setSent] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setNewOwnerIds([]);
      setNewMemberIds([]);
      setReason('');
      setReasonTouched(false);
      setFormError('');
      setSent(false);
    }
  }, [isOpen]);

  const isDirty = newOwnerIds.length > 0 || newMemberIds.length > 0 || reason.trim() !== '';
  // Cancel / X / Escape / backdrop: ask first when something was picked or typed.
  const confirmingRef = useRef(false);
  const requestClose = async () => {
    if (isSubmitting || confirmingRef.current) return; // one confirm at a time (Escape can fire again while it's open)
    if (!sent && isDirty) {
      confirmingRef.current = true;
      const ok = await confirm({ title: 'ยกเลิกการเพิ่มผู้รับผิดชอบ?', message: 'รายชื่อและเหตุผลที่กรอกไว้จะไม่ถูกบันทึก', confirmLabel: 'ยกเลิกรายการ', tone: 'danger' });
      confirmingRef.current = false;
      if (!ok) return;
    }
    onClose();
  };
  useEscapeToClose(isOpen, requestClose);

  // Who can't be picked in each list, and why.
  const lockedFor = (role: 'owner' | 'member') => {
    const notes: Record<string, string> = {};
    currentOwnerIds.forEach((id) => { notes[id] = 'หลักอยู่แล้ว'; });
    currentMemberIds.forEach((id) => { notes[id] = 'ร่วมอยู่แล้ว'; });
    (role === 'owner' ? newMemberIds : newOwnerIds).forEach((id) => { notes[id] = role === 'owner' ? 'เลือกเป็นร่วมแล้ว' : 'เลือกเป็นหลักแล้ว'; });
    return notes;
  };

  const hasNewPeople = newOwnerIds.length + newMemberIds.length > 0;
  const reasonTrim = reason.trim();
  const reasonError = canEditDirectly ? '' : !reasonTrim ? 'กรุณาระบุเหตุผลที่ขอเพิ่ม' : reason.length > REASON_MAX ? `ยาวเกิน ${REASON_MAX} ตัวอักษร` : '';
  const isValid = hasNewPeople && !reasonError && !pendingRequest;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setReasonTouched(true);
    if (!isValid || isSubmitting) return;
    setFormError('');
    setIsSubmitting(true);
    const updates: ResponsibleUpdates = {
      ownerEmployeeIds: [...currentOwnerIds, ...newOwnerIds.filter((id) => !currentOwnerIds.includes(id))],
      memberEmployeeIds: [...currentMemberIds, ...newMemberIds.filter((id) => !currentMemberIds.includes(id))],
      memberDuties: currentMemberDuties,
    };
    try {
      if (canEditDirectly) {
        await onSave(updates);
        onClose();
      } else {
        await onRequestChange('project', projectId, 'edit', { ...updates }, reasonTrim);
        setSent(true);
      }
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'ส่งไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsSubmitting(false);
    }
  };

  const requester = pendingRequest ? employees.find((e) => e.id === pendingRequest.requestedBy) : undefined;

  // On the project first, then everyone else (mockup: เพิ่มสมาชิก = two short pickers side by side).
  const ordered = [...employees].sort((a, b) => Number(currentOwnerIds.includes(b.id) || currentMemberIds.includes(b.id)) - Number(currentOwnerIds.includes(a.id) || currentMemberIds.includes(a.id)));

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <motion.div key="add-responsible-modal" className="fixed inset-0 z-50 flex items-center justify-center p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <div className="absolute inset-0 bg-[rgba(15,19,26,.42)]" onClick={requestClose} />
          <motion.div
            initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            role="dialog" aria-modal="true" aria-labelledby="add-responsible-title"
            className="relative bg-white rounded-[18px] shadow-2xl w-full max-w-[720px] max-h-[90vh] flex flex-col"
          >
            <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-3.5 border-b border-line shrink-0">
              <div className="min-w-0">
                <h3 id="add-responsible-title" className="text-[19px] font-bold text-ink leading-tight">เพิ่มสมาชิก</h3>
                <p className="text-[13px] text-ink-3 truncate">{projectTitle}</p>
              </div>
              <button onClick={requestClose} className="w-9 h-9 rounded-[10px] flex items-center justify-center text-ink-2 hover:bg-soft cursor-pointer shrink-0" type="button" aria-label="ปิด"><X size={19} /></button>
            </div>

            {sent ? (
              <div className="px-6 py-8 text-center">
                <CheckCircle2 size={44} className="mx-auto text-[#00A99D]" />
                <p className="mt-3 text-[17px] font-bold text-ink">ส่งคำขอแล้ว · รออนุมัติ</p>
                <button type="button" onClick={onClose} className={`${BTN} mt-5`}>ปิด</button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
                <div className="flex-1 px-6 py-5 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <PeoplePicker id="add-owner-input" label="ผู้รับผิดชอบหลัก" people={ordered} value={newOwnerIds} onChange={setNewOwnerIds}
                      multiple meId={currentUserId} placeholder="เพิ่มคน" disabled={lockedFor('owner')} />
                    <PeoplePicker id="add-member-input" label="ผู้รับผิดชอบร่วม" people={ordered} value={newMemberIds} onChange={setNewMemberIds}
                      multiple meId={currentUserId} placeholder="เพิ่มคน" disabled={lockedFor('member')} />
                  </div>

                  {!canEditDirectly && !pendingRequest && (
                    <div>
                      <label htmlFor="add-reason" className="block text-[12.5px] font-semibold text-ink mb-1.5">เหตุผลที่ขอเพิ่ม <span className="text-[#B42318]">*</span></label>
                      <textarea
                        id="add-reason" rows={2} maxLength={REASON_MAX + 50} value={reason}
                        onChange={(e) => setReason(e.target.value)} onBlur={() => setReasonTouched(true)}
                        aria-invalid={reasonTouched && Boolean(reasonError)} aria-describedby="add-reason-help" placeholder="เช่น งานเพิ่มขึ้น ต้องการคนช่วย"
                        className={`w-full px-3 py-2.5 text-[13.5px] border rounded-[10px] placeholder:text-[#767676] focus:outline-none ${reasonTouched && reasonError ? 'border-[#E0566F]' : 'border-line-2 focus:border-brand'}`}
                      />
                      <p id="add-reason-help" className="mt-1 flex justify-between gap-3 text-[12px]">
                        <span className="text-[#B42318]">{reasonTouched ? reasonError : ''}</span>
                        <span className={reason.length > REASON_MAX ? 'text-[#B42318] font-semibold' : 'text-ink-3'}>{reason.length}/{REASON_MAX}</span>
                      </p>
                    </div>
                  )}

                  {pendingRequest && (
                    <p className="flex items-start gap-2.5 rounded-[10px] bg-[#FEF6EC] px-3.5 py-3 text-[13px] text-ink">
                      <Info size={17} className="shrink-0 text-[#B45309] mt-0.5" />
                      <span>มีคำขอรออนุมัติอยู่แล้ว · {requester ? displayName(requester) : 'ไม่ทราบผู้ใช้งาน'}: {pendingRequest.reason}</span>
                    </p>
                  )}

                  {formError && <p role="alert" className="text-[13px] text-[#B42318] bg-[#FDF2F3] rounded-[10px] px-3.5 py-2.5">{formError}</p>}
                </div>

                <div className="flex items-center justify-end gap-2 px-6 py-3.5 border-t border-line shrink-0">
                  <button type="button" onClick={requestClose} className={BTN}>ยกเลิก</button>
                  <button type="submit" disabled={!isValid || isSubmitting} className={BTN_PRI}>
                    {isSubmitting ? (canEditDirectly ? 'กำลังบันทึก…' : 'กำลังส่ง…') : canEditDirectly ? 'เพิ่มสมาชิก' : 'ส่งคำขออนุมัติ'}
                  </button>
                </div>
              </form>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
