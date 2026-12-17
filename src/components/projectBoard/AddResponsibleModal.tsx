import { useState, useEffect, useRef, useMemo, FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { CheckCircle2, Info, Search, X, Undo2 } from 'lucide-react';
import { Employee } from '../../types';
import { displayName } from '../../lib/people';
import EmployeeAvatar from '../EmployeeAvatar';
import Dropdown from '../Dropdown';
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

type Role = 'owner' | 'member';
const REASON_MAX = 500;
const ROLE_OPTIONS: { value: Role; label: string }[] = [{ value: 'member', label: 'ผู้รับผิดชอบร่วม' }, { value: 'owner', label: 'ผู้รับผิดชอบหลัก' }];
const ALL = '__all__';

function Avatar({ e }: { e: Employee }) {
  return e.avatar
    ? <img src={e.avatar} alt="" className="w-8 h-8 rounded-full object-cover shrink-0" />
    : <EmployeeAvatar name={e.name} sizePx={32} />;
}

// "จัดการสมาชิก" (ผู้ใช้ 14 ธ.ค. 2569 — was add-only "เพิ่มสมาชิก"): the team on top (change หลัก/ร่วม, เอาออก),
// everyone else below with a search + ฝ่าย filter (tick = add as ผู้รับผิดชอบร่วม). Same rules and change-request flow
// as before, nothing new on the server:
//  • a current owner, ผู้บริหาร or Super Admin saves straight away;
//  • anyone else gives a reason and sends a request carrying the full new lists.
// At least one ผู้รับผิดชอบหลัก must stay. Removing someone leaves their tasks with them (warned per row).
export default function AddResponsibleModal({
  isOpen, onClose, projectId, projectTitle, currentOwnerIds, currentMemberIds, currentMemberDuties,
  employees, currentUserId, isExecutive, changeRequests, onSave, onRequestChange,
}: AddResponsibleModalProps) {
  const confirm = useConfirm();
  const { currentUser, projectTasks } = useAppData();
  const isSuper = currentUser?.accountType === 'superadmin';
  const canEditDirectly = isExecutive || isSuper || isOwner(resolveValidIds(currentOwnerIds, employees), currentUserId);
  const pendingRequest = changeRequests.find(
    (r) => r.entityType === 'project' && r.entityId === projectId && r.status === 'pending'
  );

  const initial = useMemo(() => {
    const m: Record<string, Role> = {};
    currentMemberIds.forEach((id) => { m[id] = 'member'; });
    currentOwnerIds.forEach((id) => { m[id] = 'owner'; });
    return m;
  }, [currentOwnerIds, currentMemberIds]);

  const [roles, setRoles] = useState<Record<string, Role>>({});
  const [query, setQuery] = useState('');
  const [dept, setDept] = useState<string>(ALL);
  const [reason, setReason] = useState('');
  const [reasonTouched, setReasonTouched] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [sent, setSent] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setRoles(initial);
      setQuery('');
      setDept(ALL);
      setReason('');
      setReasonTouched(false);
      setFormError('');
      setSent(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const byId = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const teamIds = Object.keys(initial).filter((id) => byId.has(id));
  const added = Object.keys(roles).filter((id) => !initial[id]);
  const removed = teamIds.filter((id) => !roles[id]);
  const changed = teamIds.filter((id) => roles[id] && roles[id] !== initial[id]);
  const isDirty = added.length + removed.length + changed.length > 0 || reason.trim() !== '';
  const ownerCount = Object.values(roles).filter((r) => r === 'owner').length;

  const openTasksOf = (id: string) => projectTasks.filter((t) => t.projectId === projectId && t.assigneeEmployeeIds.includes(id) && t.status !== 'done').length;

  const confirmingRef = useRef(false);
  const requestClose = async () => {
    if (isSubmitting || confirmingRef.current) return;
    if (!sent && isDirty) {
      confirmingRef.current = true;
      const ok = await confirm({ title: 'ปิดโดยไม่บันทึก?', message: 'การเปลี่ยนแปลงสมาชิกที่ทำไว้จะไม่ถูกบันทึก', confirmLabel: 'ปิด', tone: 'danger' });
      confirmingRef.current = false;
      if (!ok) return;
    }
    onClose();
  };
  useEscapeToClose(isOpen, requestClose);

  const setRole = (id: string, role: Role | null) => setRoles((prev) => {
    const next = { ...prev };
    if (role) next[id] = role; else delete next[id];
    return next;
  });

  const q = query.trim().toLowerCase();
  const matches = (e: Employee) => (!q || [e.name, e.nickname, e.department, e.division].some((v) => v?.toLowerCase().includes(q)))
    && (dept === ALL || e.department === dept);
  const depts = useMemo(() => [...new Set(employees.filter((e) => e.isActive !== false && e.department).map((e) => e.department as string))].sort((a, b) => a.localeCompare(b, 'th')), [employees]);
  const team = teamIds.map((id) => byId.get(id)!).filter(matches)
    .sort((a, b) => Number(initial[b.id] === 'owner') - Number(initial[a.id] === 'owner'));
  const others = employees.filter((e) => !initial[e.id] && e.isActive !== false && e.accountType !== 'superadmin' && matches(e))
    .sort((a, b) => Number(!!roles[b.id]) - Number(!!roles[a.id]) || displayName(a).localeCompare(displayName(b), 'th'));

  const reasonTrim = reason.trim();
  const reasonError = canEditDirectly ? '' : !reasonTrim ? 'กรุณาระบุเหตุผล' : reason.length > REASON_MAX ? `ยาวเกิน ${REASON_MAX} ตัวอักษร` : '';
  const ownerError = ownerCount === 0 ? 'ต้องมีผู้รับผิดชอบหลักอย่างน้อย 1 คน' : '';
  const hasChanges = added.length + removed.length + changed.length > 0;
  const isValid = hasChanges && !reasonError && !ownerError && !pendingRequest;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setReasonTouched(true);
    if (!isValid || isSubmitting) return;
    if (removed.length) {
      const names = removed.map((id) => displayName(byId.get(id)!)).join(', ');
      const ok = await confirm({ title: 'เอาออกจากโครงการ?', message: `${names} จะไม่อยู่ในทีมโครงการนี้แล้ว · งานที่มอบให้ไว้ยังอยู่กับเขา`, confirmLabel: 'เอาออก', tone: 'danger' });
      if (!ok) return;
    }
    setFormError('');
    setIsSubmitting(true);
    const ids = Object.keys(roles);
    const duties: Record<string, string> = {};
    Object.entries(currentMemberDuties).forEach(([id, d]) => { if (roles[id]) duties[id] = d; });
    const updates: ResponsibleUpdates = {
      ownerEmployeeIds: ids.filter((id) => roles[id] === 'owner'),
      memberEmployeeIds: ids.filter((id) => roles[id] === 'member'),
      memberDuties: duties,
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
      setFormError(err instanceof ApiError ? err.message : 'บันทึกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsSubmitting(false);
    }
  };

  const requester = pendingRequest ? employees.find((e) => e.id === pendingRequest.requestedBy) : undefined;
  const summary = [added.length && `เพิ่ม ${added.length}`, removed.length && `เอาออก ${removed.length}`, changed.length && `เปลี่ยนบทบาท ${changed.length}`].filter(Boolean).join(' · ');
  const sub = (e: Employee) => [e.department, e.role].filter(Boolean).join(' · ');

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <motion.div key="add-responsible-modal" className="fixed inset-0 z-50 flex items-center justify-center p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <div className="absolute inset-0 bg-[rgba(15,19,26,.42)]" onClick={requestClose} />
          <motion.div
            initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            role="dialog" aria-modal="true" aria-labelledby="add-responsible-title"
            className="relative bg-white rounded-[18px] shadow-2xl w-full max-w-[640px] max-h-[90vh] flex flex-col"
          >
            <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-3.5 border-b border-line shrink-0">
              <div className="min-w-0">
                <h3 id="add-responsible-title" className="text-[19px] font-bold text-ink leading-tight">จัดการสมาชิก</h3>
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
                <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4 space-y-4">
                  <div className="flex gap-2 max-sm:flex-col">
                    <label className="relative flex-1 min-w-0">
                      <span className="sr-only">ค้นหา</span>
                      <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden />
                      <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="ค้นหาชื่อ ชื่อเล่น หรือฝ่าย"
                        className="w-full h-10 pl-9 pr-3 text-[13.5px] border border-line-2 rounded-[10px] placeholder:text-[#767676] focus:outline-none focus:border-brand" />
                    </label>
                    <div className="sm:w-48">
                      <Dropdown<string> value={dept} onChange={setDept} options={[{ value: ALL, label: 'ทุกฝ่าย' }, ...depts.map((d) => ({ value: d, label: d }))]} />
                    </div>
                  </div>

                  <section>
                    <h4 className="text-[12.5px] font-semibold text-ink-2 mb-1.5">ในโครงการ · {teamIds.length - removed.length} คน</h4>
                    {team.length === 0 ? <p className="text-[13px] text-ink-3 py-2">ไม่พบคนที่ค้นหาในทีม</p> : (
                      <ul className="divide-y divide-line border border-line rounded-xl">
                        {team.map((e) => {
                          const gone = !roles[e.id];
                          const open = gone ? openTasksOf(e.id) : 0;
                          return (
                            <li key={e.id} className={`flex items-center gap-3 px-3 py-2 ${gone ? 'bg-[#FDF2F3]' : ''}`}>
                              <span className={gone ? 'opacity-50' : ''}><Avatar e={e} /></span>
                              <span className="min-w-0 flex-1">
                                <b className={`block text-[13.5px] font-semibold truncate ${gone ? 'text-ink-3 line-through' : 'text-ink'}`}>{displayName(e)}{e.id === currentUserId ? ' (คุณ)' : ''}</b>
                                <small className={`block text-[12px] truncate ${gone ? 'text-[#B42318]' : 'text-ink-3'}`}>{gone ? `จะเอาออก${open ? ` · มีงานค้าง ${open} งาน (งานยังอยู่กับเขา)` : ''}` : sub(e) || '—'}</small>
                              </span>
                              {gone ? (
                                <button type="button" onClick={() => setRole(e.id, initial[e.id])} className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg text-[12.5px] text-ink-2 border border-line-2 hover:bg-white cursor-pointer shrink-0"><Undo2 size={14} /> ยกเลิก</button>
                              ) : (
                                <>
                                  <div className="w-[160px] max-sm:w-[132px] shrink-0"><Dropdown<Role> size="compact" value={roles[e.id]} onChange={(r) => setRole(e.id, r)} options={ROLE_OPTIONS} /></div>
                                  <button type="button" onClick={() => setRole(e.id, null)} className="h-8 px-2.5 rounded-lg text-[12.5px] text-[#B42318] border border-line-2 hover:bg-[#FDF2F3] cursor-pointer shrink-0">เอาออก</button>
                                </>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </section>

                  <section>
                    <h4 className="text-[12.5px] font-semibold text-ink-2 mb-1.5">เพิ่มคน{added.length ? ` · เลือกแล้ว ${added.length}` : ''}</h4>
                    {others.length === 0 ? <p className="text-[13px] text-ink-3 py-2">ไม่พบคนที่ค้นหา</p> : (
                      <ul className="divide-y divide-line border border-line rounded-xl">
                        {others.map((e) => {
                          const on = !!roles[e.id];
                          return (
                            <li key={e.id} className={`flex items-center gap-3 px-3 py-2 ${on ? 'bg-[#F3F7FF]' : ''}`}>
                              <label className="flex items-center gap-3 min-w-0 flex-1 cursor-pointer">
                                <input type="checkbox" checked={on} onChange={() => setRole(e.id, on ? null : 'member')} className="w-4 h-4 accent-[#0066FF] cursor-pointer shrink-0" />
                                <Avatar e={e} />
                                <span className="min-w-0">
                                  <b className="block text-[13.5px] font-semibold text-ink truncate">{displayName(e)}{e.id === currentUserId ? ' (คุณ)' : ''}</b>
                                  <small className="block text-[12px] text-ink-3 truncate">{sub(e) || '—'}</small>
                                </span>
                              </label>
                              {on && <div className="w-[160px] max-sm:w-[132px] shrink-0"><Dropdown<Role> size="compact" value={roles[e.id]} onChange={(r) => setRole(e.id, r)} options={ROLE_OPTIONS} /></div>}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </section>

                  {!canEditDirectly && !pendingRequest && (
                    <div>
                      <label htmlFor="add-reason" className="block text-[12.5px] font-semibold text-ink mb-1.5">เหตุผล <span className="text-[#B42318]">*</span></label>
                      <textarea
                        id="add-reason" rows={2} maxLength={REASON_MAX + 50} value={reason}
                        onChange={(e) => setReason(e.target.value)} onBlur={() => setReasonTouched(true)}
                        aria-invalid={reasonTouched && Boolean(reasonError)} placeholder="เช่น งานเพิ่มขึ้น ต้องการคนช่วย"
                        className={`w-full px-3 py-2.5 text-[13.5px] border rounded-[10px] placeholder:text-[#767676] focus:outline-none ${reasonTouched && reasonError ? 'border-[#E0566F]' : 'border-line-2 focus:border-brand'}`}
                      />
                      <p className="mt-1 flex justify-between gap-3 text-[12px]">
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
                  <span className={`mr-auto text-[12.5px] ${ownerError ? 'text-[#B42318]' : 'text-ink-3'}`}>{ownerError || summary}</span>
                  <button type="button" onClick={requestClose} className={BTN}>ยกเลิก</button>
                  <button type="submit" disabled={!isValid || isSubmitting} className={BTN_PRI}>
                    {isSubmitting ? (canEditDirectly ? 'กำลังบันทึก…' : 'กำลังส่ง…') : canEditDirectly ? 'บันทึก' : 'ส่งคำขออนุมัติ'}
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
