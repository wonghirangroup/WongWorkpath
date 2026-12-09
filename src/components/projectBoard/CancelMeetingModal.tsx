import { useState, useEffect, FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { X, Ban } from 'lucide-react';
import { Meeting } from '../../types';
import { useEscapeToClose } from '../../lib/useEscapeToClose';
import type { MeetingUpdate } from '../../lib/api';

interface CancelMeetingModalProps {
  meeting: Meeting | null;
  onClose: () => void;
  onConfirm: (id: string, updates: MeetingUpdate, reason: string) => Promise<void>;
}

// Requires a typed reason before a meeting can be cancelled — sets status to 'cancelled' rather
// than hard-deleting the row, so the meeting still shows up (with its reason) instead of just
// disappearing from the project's "การประชุม" tab.
export default function CancelMeetingModal({ meeting, onClose, onConfirm }: CancelMeetingModalProps) {
  useEscapeToClose(Boolean(meeting), onClose);
  const [reason, setReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  // นัดประจำ (sql/073): cancel just this one, or this and every later one.
  const [scope, setScope] = useState<'this' | 'following'>('this');

  useEffect(() => {
    setReason('');
    setScope('this');
    setFormError('');
  }, [meeting]);

  if (!meeting) return null;

  const isValid = reason.trim() !== '';

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!isValid || isSubmitting) return;
    setFormError('');
    setIsSubmitting(true);
    try {
      await onConfirm(meeting.id, { status: 'cancelled', cancellationReason: reason.trim(), ...(meeting.seriesId ? { scope } : {}) }, reason.trim());
      onClose();
    } catch {
      setFormError('ยกเลิกการประชุมไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsSubmitting(false);
    }
  };

  return createPortal(
    <AnimatePresence>
      {meeting && (
        <motion.div key="cancel-meeting-modal" className="fixed inset-0 z-50 flex items-center justify-center">
          <motion.div
            className="absolute inset-0 bg-black/15 backdrop-blur-sm"
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            transition={{ type: 'spring', stiffness: 300, damping: 24, mass: 0.9 }}
            role="dialog" aria-modal="true" aria-label="ยกเลิกการประชุม" className="relative bg-white rounded-2xl shadow-[0px_12px_36px_-8px_rgba(0,0,0,0.12)] w-full max-w-sm mx-4 overflow-hidden flex flex-col"
          >
            <div className="flex justify-between items-center px-5 pt-5 pb-2 shrink-0">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-800 flex items-center gap-1.5">
                  <Ban size={15} className="text-red-600" /> ยกเลิกการประชุม
                </h3>
                <p className="text-[11px] text-[#6F6F6F] mt-0.5 truncate">{meeting.title}</p>
              </div>
              <button onClick={onClose} className="text-slate-500 hover:text-slate-800 cursor-pointer shrink-0" type="button">
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="px-5 pt-3 pb-5 space-y-3">
              {meeting.seriesId && (
                <div role="radiogroup" aria-label="ยกเลิกนัดไหน" className="grid grid-cols-2 gap-1 p-1 rounded-[11px] bg-soft border border-line">
                  {([['this', 'เฉพาะนัดนี้'], ['following', 'นัดนี้และครั้งถัดไป']] as const).map(([v, l]) => (
                    <button key={v} type="button" role="radio" aria-checked={scope === v} onClick={() => setScope(v)}
                      className={`h-8 rounded-lg text-[13px] font-semibold transition-colors ${scope === v ? 'bg-white text-ink shadow-[0_1px_3px_rgba(11,27,54,.12)]' : 'text-ink-2 hover:text-ink cursor-pointer'}`}>
                      {l}
                    </button>
                  ))}
                </div>
              )}
              <div>
                <label className="block text-[#272220] font-bold text-[11px] mb-1">
                  เหตุผลที่ยกเลิก <span className="text-[#0066FF]">*</span>
                </label>
                <textarea
                  autoFocus
                  rows={3}
                  placeholder="เช่น ผู้เข้าร่วมหลักติดภารกิจ..."
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="w-full p-2.5 text-sm border border-[#E5E5E5] rounded-lg placeholder:text-[#767676] focus:outline-none focus:border-[#0066FF]"
                />
              </div>

              {formError && (
                <p className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{formError}</p>
              )}

              <div className="flex items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 h-10 text-sm font-semibold text-[#6F6F6F] hover:bg-slate-50 rounded-lg border border-[#E5E5E5] cursor-pointer"
                >
                  ปิด
                </button>
                <button
                  type="submit"
                  disabled={!isValid || isSubmitting}
                  className={`flex-1 h-10 text-white font-bold text-sm rounded-lg transition-colors ${
                    isValid && !isSubmitting ? 'bg-red-600 hover:bg-red-700 cursor-pointer' : 'bg-red-300 cursor-not-allowed'
                  }`}
                >
                  {isSubmitting ? 'กำลังยกเลิก...' : 'ยืนยันยกเลิก'}
                </button>
              </div>
            </form>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
