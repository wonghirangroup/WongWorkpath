import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronLeft, ChevronRight, FileText, Folder, X } from 'lucide-react';
import { useAppData } from '../../context/AppDataContext';
import { useEscapeToClose } from '../../lib/useEscapeToClose';
import { requestAddTask } from '../../lib/createIntent';
import { BTN, BTN_PRI } from '../ui/wp';
import { openStandaloneTask } from '../projectBoard/StandaloneTaskHost';

// "สร้างใหม่" (SYNCZAG mockup 2569-11-26): pick what to make — งาน (into a project you're in) or โครงการ.
// งาน → choose the project → it opens with its add-task form. โครงการ → the project wizard.
export default function CreateChooser({ open, onClose, onProject }: { open: boolean; onClose: () => void; onProject: () => void }) {
  const { projects, currentUser, setTaskSelectedProjectId } = useAppData();
  const navigate = useNavigate();
  const [step, setStep] = useState<'pick' | 'project'>('pick');
  const [projectId, setProjectId] = useState('');
  const me = currentUser?.id ?? '';
  const isExec = currentUser?.accountType === 'executive';
  useEscapeToClose(open, () => close());

  // Projects you can add work to: running ones you own or are in (executives: any running one).
  const mine = projects
    .filter((p) => p.status !== 'completed' && p.status !== 'cancelled') // unapproved ones too: planning is allowed
    .filter((p) => isExec || p.ownerEmployeeIds.includes(me) || p.memberEmployeeIds.includes(me))
    .sort((a, b) => a.title.localeCompare(b.title, 'th'));

  function close() { setStep('pick'); setProjectId(''); onClose(); }
  const goTask = () => {
    if (!projectId) return;
    if (projectId === '__job') { close(); openStandaloneTask(); return; }
    requestAddTask(projectId);
    setTaskSelectedProjectId(projectId);
    close();
    navigate('/tasks');
  };

  const card = (Icon: typeof Folder, th: string, en: string, line: string, onClick: () => void, tint: string) => (
    <button type="button" onClick={onClick}
      className="group w-full flex items-center gap-3.5 rounded-2xl border border-line bg-white px-4 py-3.5 text-left cursor-pointer hover:border-brand/50 hover:bg-soft transition-colors">
      <span className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0" style={{ backgroundColor: tint }}><Icon size={20} className="text-brand-ink" /></span>
      <span className="min-w-0 flex-1">
        <b className="block text-[15px] font-semibold text-ink">{th} <small className="font-normal text-[12px] text-ink-3">{en}</small></b>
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
              <h2 className="text-[19px] font-bold text-ink">{step === 'pick' ? 'สร้างใหม่' : 'สร้างงาน'}</h2>
              <button type="button" onClick={close} aria-label="ปิด" className="w-9 h-9 rounded-[10px] flex items-center justify-center text-ink-2 hover:bg-soft cursor-pointer"><X size={19} /></button>
            </div>
            {step === 'pick' ? (
              <div className="p-5 flex flex-col gap-2.5">
                {card(FileText, 'งาน', 'Task', 'งานเดี่ยว หรือเพิ่มเข้าโปรเจกต์', () => setStep('project'), '#E6F0FF')}
                {card(Folder, 'โครงการ', 'Project', 'เริ่มโครงการใหม่ หลายงาน หลายคน', () => { close(); onProject(); }, '#E0F6F5')}
              </div>
            ) : (
              <>
                <div className="p-5">
                  <label htmlFor="cc-project" className="block text-[12.5px] font-semibold text-ink mb-1.5">โปรเจกต์</label>
                    <select id="cc-project" autoFocus value={projectId} onChange={(e) => setProjectId(e.target.value)}
                      className="w-full h-10 rounded-[10px] border border-line-2 bg-white px-3 text-[13.5px] text-ink focus:outline-none focus:border-brand">
                      <option value="">เลือกโปรเจกต์…</option>
                      {/* งานเดี่ยว (no project, can be ส่วนตัว, no executive approval) — 2569-11-30 */}
                      <option value="__job">ไม่ผูกโปรเจกต์ (งานเดี่ยว)</option>
                      {mine.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
                    </select>
                </div>
                <div className="flex justify-between gap-2 px-5 py-3 border-t border-line">
                  <button type="button" className={BTN} onClick={() => setStep('pick')}><ChevronLeft size={15} /> ย้อนกลับ</button>
                  <button type="button" className={BTN_PRI} disabled={!projectId} onClick={goTask}>ถัดไป <ChevronRight size={15} /></button>
                </div>
              </>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
