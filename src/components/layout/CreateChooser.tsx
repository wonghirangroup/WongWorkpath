import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronLeft, ChevronRight, FileText, Folder, Repeat, Users, X } from 'lucide-react';
import { openRoutineForm } from '../projectBoard/Routines';
import { useEscapeToClose } from '../../lib/useEscapeToClose';
import { openStandaloneTask } from '../projectBoard/StandaloneTaskHost';

// "สร้างใหม่" (SYNCZAG mockup 2569-11-26): pick what to make — งาน, งานประจำ or โครงการ.
// งานประจำ (ผู้ใช้ 11 ธ.ค. 2569) → a second step: งานประจำ (repeating task) or ประชุมประจำ (the calendar's meeting form, set to repeat).
// งาน → straight to "สร้างงาน" (งานเดี่ยว, ผู้ใช้ 2569-12-09: no project question out here — a project's own
// "+ เพิ่มงาน" adds into it). โครงการ → the project wizard.
export default function CreateChooser({ open, onClose, onProject }: { open: boolean; onClose: () => void; onProject: () => void }) {
  const navigate = useNavigate();
  const [step, setStep] = useState<'main' | 'routine'>('main');
  useEffect(() => { if (open) setStep('main'); }, [open]);
  useEscapeToClose(open, () => onClose());
  const close = onClose;

  const card = (Icon: typeof Folder, th: string, en: string, line: string, onClick: () => void, tint: string) => (
    <button type="button" onClick={onClick}
      className="group w-full flex items-center gap-3.5 rounded-2xl border border-line bg-white px-4 py-3.5 text-left cursor-pointer hover:border-brand/50 hover:bg-soft transition-colors">
      <span className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0" style={{ backgroundColor: tint }}><Icon size={20} className="text-brand-ink" /></span>
      <span className="min-w-0 flex-1">
        {/* ผู้ใช้ 21 ธ.ค. 2569: Thai name | English name — close together, a thin divider between. */}
        {en
          ? <span className="flex items-center"><b className="text-[15px] font-semibold text-ink">{th}</b><small className="ml-2 border-l border-line pl-2 text-[12px] leading-4 text-ink-3">{en}</small></span>
          : <b className="block text-[15px] font-semibold text-ink">{th}</b>}
        <span className="block text-[12.5px] text-ink-3">{line}</span>
      </span>
      <ChevronRight size={18} className="text-ink-3 transition-transform group-hover:translate-x-0.5" />
    </button>
  );

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-50 flex items-center justify-center p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <div className="absolute inset-0 bg-[rgba(15,19,26,.42)]" onClick={close} />
          <motion.div role="dialog" aria-modal="true" aria-label="สร้างใหม่" initial={{ y: 12, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 8, opacity: 0 }} transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            className="relative w-full max-w-md bg-white rounded-[18px] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-line">
              <h2 className="inline-flex items-center gap-1.5 text-[19px] font-bold text-ink">
                {step === 'routine' && <button type="button" onClick={() => setStep('main')} aria-label="ย้อนกลับ" className="w-8 h-8 -ml-1.5 rounded-lg flex items-center justify-center text-ink-2 hover:bg-soft cursor-pointer"><ChevronLeft size={19} /></button>}
                {step === 'routine' ? 'งานประจำ' : 'สร้างใหม่'}
              </h2>
              <button type="button" onClick={close} aria-label="ปิด" className="w-9 h-9 rounded-[10px] flex items-center justify-center text-ink-2 hover:bg-soft cursor-pointer"><X size={19} /></button>
            </div>
            <div className="p-5 flex flex-col gap-2.5">
              {step === 'main' ? (
                <>
                  {card(FileText, 'งาน', 'Task', 'งานเดี่ยว ไม่อยู่ในโครงการ', () => { close(); openStandaloneTask(); }, '#E6F0FF')}
                  {card(Repeat, 'งานประจำ', 'Routine', 'งานหรือประชุมที่ทำซ้ำ ทุกวัน/สัปดาห์/เดือน', () => setStep('routine'), '#EEF0FF')}
                  {card(Folder, 'โครงการ', 'Project', 'เริ่มโครงการใหม่ หลายงาน หลายคน', () => { close(); onProject(); }, '#E0F6F5')}
                </>
              ) : (
                <>
                  {card(Repeat, 'งานประจำ', '', 'เช่น ส่งรายงานทุกวันจันทร์ ปิดบัญชีสิ้นเดือน', () => { close(); openRoutineForm(); }, '#E6F0FF')}
                  {card(Users, 'ประชุมประจำ', '', 'เช่น ประชุมทีมทุกวันจันทร์ 9 โมง', () => { close(); navigate('/calendar?new=meeting-repeat'); }, '#E0F6F5')}
                </>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
