import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';
import { useAppData } from '../context/AppDataContext';
import { ApiError, fetchHandoverSummary, HandoverSummary } from '../lib/api';
import { useEscapeToClose } from '../lib/useEscapeToClose';
import PeoplePicker from './ui/PeoplePicker';
import { BTN, BTN_PRI } from './ui/wp';
import { Employee } from '../types';

type Mode = 'deactivate' | 'delete' | 'reactivate';

// นำออกจากระบบ (2569-12-01) — one dialog behind the card's 🗑 icon. Someone leaving is normally
// "ปิดใช้งาน": their unfinished work goes to whoever takes over, the account can't sign in any more, and
// their history stays. "ลบถาวร" is still there for a mistaken account. An account already switched off
// gets "เปิดใช้งานอีกครั้ง" instead.
export default function RemoveEmployeeModal({ target, onClose, onDelete }: { target: Employee | null; onClose: () => void; onDelete: (id: string, reason: string) => Promise<void> }) {
  const { employees, currentUser, handleDeactivateEmployee, handleReactivateEmployee } = useAppData();
  // Frozen when the dialog opens — switching the account off must not flip this dialog into its other mode.
  const [inactive, setInactive] = useState(false);
  const [mode, setMode] = useState<Mode>('deactivate');
  const [receiver, setReceiver] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [summary, setSummary] = useState<HandoverSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  useEffect(() => {
    const off = target?.isActive === false;
    setInactive(off); setMode(off ? 'reactivate' : 'deactivate'); setReceiver([]); setReason(''); setError(''); setDone(''); setSummary(null);
    if (!target || off) return;
    let live = true;
    fetchHandoverSummary(target.id).then((s) => { if (live) setSummary(s); }).catch(() => { if (live) setSummary({ tasks: 0, projects: 0, divisions: [] }); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.id]);
  useEscapeToClose(Boolean(target), onClose);

  const people = useMemo(() => employees.filter((e) => e.id !== target?.id && e.isActive !== false), [employees, target?.id]);
  const hasWork = Boolean(summary && (summary.tasks || summary.projects || summary.divisions.length));
  const canSubmit = !busy && (mode === 'reactivate' || (mode === 'delete' ? reason.trim() : !hasWork || receiver[0]));

  const submit = async () => {
    if (!target || !canSubmit) return;
    setBusy(true); setError('');
    try {
      if (mode === 'reactivate') { await handleReactivateEmployee(target.id); onClose(); }
      else if (mode === 'delete') { await onDelete(target.id, reason.trim()); onClose(); }
      else {
        const moved = await handleDeactivateEmployee(target.id, receiver[0] ?? null, reason.trim());
        const to = employees.find((e) => e.id === receiver[0]);
        setDone(moved && to ? `ปิดใช้งานแล้ว · โอนงาน ${moved.tasks} · โครงการ ${moved.projects}${moved.divisions.length ? ` · หัวหน้าฝ่าย ${moved.divisions.length}` : ''} ให้ ${to.nickname || to.name}` : 'ปิดใช้งานแล้ว');
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'ทำรายการไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally { setBusy(false); }
  };

  const opt = (m: Mode, title: string) => (
    <button type="button" onClick={() => setMode(m)} aria-pressed={mode === m}
      className={`flex-1 h-9 rounded-lg text-[13px] font-semibold cursor-pointer transition-colors ${mode === m ? (m === 'delete' ? 'bg-white text-[#B42318] shadow-[0_1px_2px_rgba(16,24,40,.12)]' : 'bg-white text-brand-ink shadow-[0_1px_2px_rgba(16,24,40,.12)]') : 'text-ink-3 hover:text-ink'}`}>{title}</button>
  );

  return createPortal(
    <AnimatePresence>
      {target && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <motion.div className="absolute inset-0 bg-black/15 backdrop-blur-sm" onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} />
          <motion.div role="dialog" aria-modal="true" aria-label="นำออกจากระบบ" initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.97 }} transition={{ duration: 0.2 }}
            className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md">
            <div className="flex items-start justify-between gap-3 px-5 pt-5">
              <div className="min-w-0">
                <h3 className="text-[16px] font-bold text-ink">{inactive ? 'บัญชีที่ปิดใช้งาน' : 'นำออกจากระบบ'}</h3>
                <p className="text-[13px] text-ink-3 truncate">{target.name}{target.role ? ` · ${target.role}` : ''}</p>
              </div>
              <button type="button" onClick={onClose} aria-label="ปิด" className="p-1 -m-1 text-ink-3 hover:text-ink cursor-pointer"><X size={18} /></button>
            </div>

            {done ? (
              <div className="px-5 py-5 space-y-4">
                <p className="text-[13.5px] text-[#05603A] bg-[#ECFDF3] rounded-[10px] px-3.5 py-2.5">{done}</p>
                <div className="flex justify-end"><button type="button" className={BTN_PRI} onClick={onClose}>เสร็จ</button></div>
              </div>
            ) : (
              <>
                <div className="px-5 py-4 space-y-4">
                  <div className="flex gap-0.5 bg-soft-2 rounded-xl p-1">
                    {inactive ? opt('reactivate', 'เปิดใช้งานอีกครั้ง') : opt('deactivate', 'ปิดใช้งาน')}
                    {opt('delete', 'ลบถาวร')}
                  </div>

                  {mode === 'deactivate' && (
                    <>
                      <ul className="text-[13px] text-ink space-y-1">
                        <li>• เข้าสู่ระบบไม่ได้ทันที</li>
                        <li>• ประวัติงานและชื่อในงานเดิมยังอยู่</li>
                        <li>• เปิดใช้งานอีกครั้งได้</li>
                      </ul>
                      <div className="rounded-xl border border-line px-3.5 py-3 space-y-3">
                        <p className="text-[13px] text-ink">
                          งานที่ยังค้าง{' '}
                          {!summary ? <span className="text-ink-3">กำลังโหลด…</span> : hasWork ? (
                            <b className="font-semibold">{[summary.tasks && `${summary.tasks} งาน`, summary.projects && `${summary.projects} โครงการ`, summary.divisions.length && `หัวหน้า/ผู้แทน ${summary.divisions.join(', ')}`].filter(Boolean).join(' · ')}</b>
                          ) : <span className="text-ink-3">ไม่มี</span>}
                        </p>
                        {hasWork && (
                          <PeoplePicker id="handover-to" label="โอนให้" people={people} value={receiver} onChange={setReceiver} placeholder="เลือกคนรับงานต่อ" meId={currentUser?.id} />
                        )}
                      </div>
                    </>
                  )}
                  {mode === 'reactivate' && <p className="text-[13px] text-ink">กลับมาเข้าสู่ระบบได้ด้วยชื่อผู้ใช้และรหัสผ่านเดิม · งานที่โอนไปแล้วไม่ย้ายกลับ</p>}
                  {mode === 'delete' && <p className="text-[13px] text-[#B42318]">ลบบัญชีและข้อมูลเข้าสู่ระบบถาวร กู้คืนไม่ได้ · ใช้กับบัญชีที่สร้างผิดเท่านั้น</p>}

                  {mode !== 'reactivate' && (
                    <div>
                      <label htmlFor="remove-reason" className="block text-[12.5px] font-semibold text-ink mb-1.5">เหตุผล{mode === 'delete' && <span className="text-[#B42318]"> *</span>}</label>
                      <textarea id="remove-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={mode === 'deactivate' ? 'เช่น ลาออก' : 'ระบุเหตุผล'}
                        className="w-full rounded-[10px] border border-line-2 bg-white px-3 py-2 text-[13.5px] text-ink placeholder:text-[#767676] focus:outline-none focus:border-brand" />
                    </div>
                  )}
                  {error && <p role="alert" className="text-[13px] text-[#B42318] bg-[#FDF2F3] rounded-[10px] px-3.5 py-2.5">{error}</p>}
                </div>
                <div className="flex justify-end gap-2 px-5 py-4 border-t border-line">
                  <button type="button" className={BTN} onClick={onClose}>ยกเลิก</button>
                  <button type="button" onClick={submit} disabled={!canSubmit}
                    className={mode === 'delete' ? 'inline-flex items-center gap-1.5 h-9 px-4 rounded-[10px] text-[13px] font-semibold bg-[#D92D20] text-white hover:bg-[#B42318] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed' : BTN_PRI}>
                    {busy ? 'กำลังบันทึก…' : mode === 'delete' ? 'ลบถาวร' : mode === 'reactivate' ? 'เปิดใช้งาน' : hasWork ? 'โอนงานและปิดใช้งาน' : 'ปิดใช้งาน'}
                  </button>
                </div>
              </>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
