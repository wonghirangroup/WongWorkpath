import { useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useAppData } from '../../context/AppDataContext';
import { ApiError } from '../../lib/api';
import PeoplePicker from '../ui/PeoplePicker';
import { BTN, BTN_PRI } from '../ui/wp';
import type { ProjectRow } from './types';

// ตั้งค่าโครงการ (ผู้บริหารเท่านั้น, server sql/067):
// · อนุมัติงานก่อนเริ่ม — on: every new task in this project waits for an executive or the delegate before it starts.
// · ผู้แทนผู้บริหาร — may approve in place of an executive, for this project's tasks only.
export default function ProjectSettingsModal({ project, onClose, onNotice }: { project: ProjectRow; onClose: () => void; onNotice?: (msg: string) => void }) {
  const { employees, handleProjectSettings } = useAppData();
  const [on, setOn] = useState(Boolean(project.taskApproval));
  const [delegate, setDelegate] = useState<string[]>(project.approvalDelegateId ? [project.approvalDelegateId] : []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const people = employees.filter((e) => e.accountType !== 'executive' && e.isActive !== false);

  const save = async () => {
    setBusy(true); setError('');
    try {
      await handleProjectSettings(project.id, { taskApproval: on, approvalDelegateId: delegate[0] ?? null });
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

        <div className="px-5 py-4 space-y-5">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <p id="ps-approval" className="text-[14px] font-semibold text-ink">อนุมัติงานก่อนเริ่ม</p>
              <p className="text-[12.5px] text-[#6F6F6F]">เปิด = งานใหม่ในโครงการนี้ต้องรอผู้บริหารหรือผู้แทนอนุมัติก่อนเริ่ม</p>
            </div>
            <button type="button" role="switch" aria-checked={on} aria-labelledby="ps-approval" onClick={() => setOn((v) => !v)}
              className={`relative w-11 h-6 rounded-full shrink-0 cursor-pointer transition-colors ${on ? 'bg-brand' : 'bg-[#CBD5E1]'}`}>
              <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : ''}`} />
            </button>
          </div>
          {!on && project.taskApproval && <p className="-mt-3 text-[12.5px] text-ink-2">ปิดแล้ว งานที่รออนุมัติอยู่จะเริ่มได้ทันที</p>}

          <div>
            <PeoplePicker id="ps-delegate" label="ผู้แทนผู้บริหาร" people={people} value={delegate} onChange={(ids) => setDelegate(ids.slice(-1))} placeholder="ไม่มีผู้แทน" />
            <p className="mt-1 text-[12.5px] text-[#6F6F6F]">อนุมัติงานแทนผู้บริหารได้ เฉพาะโครงการนี้</p>
          </div>
          {error && <p role="alert" className="text-[13px] text-[#B42318] bg-[#FDF2F3] rounded-[10px] px-3.5 py-2.5">{error}</p>}
        </div>

        <div className="flex justify-end gap-2 px-5 py-3 border-t border-line">
          <button type="button" className={BTN} onClick={onClose}>ยกเลิก</button>
          <button type="button" className={BTN_PRI} disabled={busy} onClick={save}>{busy ? 'กำลังบันทึก…' : 'บันทึก'}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
