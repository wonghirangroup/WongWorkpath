import { useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Download, Share, SquarePlus, X, Compass, ChevronRight } from 'lucide-react';
import { useInstallApp } from '../../lib/installApp';
import { useEscapeToClose } from '../../lib/useEscapeToClose';
import Tooltip from '../Tooltip';

// "ติดตั้งแอป" — only when this browser can actually install (see lib/installApp.ts).
// Chrome/Edge open their own dialog; iPhone and LINE get a short how-to instead.
// ผู้ใช้ 21 ธ.ค. 2569: desktop = a row in the profile menu (variant "menu") · phone = the bottom of the menu drawer.
export default function InstallAppButton({ collapsed = false, onDone, variant = 'side' }: { collapsed?: boolean; onDone?: () => void; variant?: 'side' | 'menu' }) {
  const { mode, promptInstall } = useInstallApp();
  const [help, setHelp] = useState(false);
  // The how-to box lives inside this component, so whatever holds it (the profile menu) closes only after it.
  const closeHelp = () => { setHelp(false); onDone?.(); };
  useEscapeToClose(help, closeHelp);
  if (!mode) return null;

  const click = () => {
    if (mode === 'prompt') { onDone?.(); void promptInstall(); }
    else setHelp(true);
  };

  return (
    <>
      {variant === 'menu' ? (
        <button type="button" role="menuitem" onClick={click} id="btn-install-app"
          className="w-full flex items-center gap-3.5 px-3 h-13 rounded-xl text-[15px] font-semibold text-[#272220] hover:bg-slate-50 cursor-pointer">
          <Download size={20} className="text-[#515151] shrink-0" />
          <span className="flex-1 text-left">ติดตั้งแอป</span>
          <ChevronRight size={18} className="text-slate-500" />
        </button>
      ) : (
      <Tooltip content={collapsed ? 'ติดตั้งแอป' : undefined} placement="right">
        <button
          type="button"
          onClick={click}
          id="btn-install-app"
          aria-label={collapsed ? 'ติดตั้งแอป' : undefined}
          className={`relative w-full flex items-center gap-[11px] h-10 rounded-[12px] text-[13.5px] font-medium text-ink-2 hover:text-ink hover:bg-soft cursor-pointer whitespace-nowrap ${collapsed ? 'px-[15px]' : 'px-3'}`}
        >
          <Download size={19} strokeWidth={1.75} className="shrink-0 text-ink-3" />
          <span className={`truncate transition-opacity duration-200 ${collapsed ? 'opacity-0' : 'opacity-100'}`}>ติดตั้งแอป</span>
        </button>
      </Tooltip>
      )}

      {createPortal(
        <AnimatePresence>
          {help && (
            <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-4">
              <motion.div className="absolute inset-0 bg-black/15 backdrop-blur-sm" onClick={closeHelp}
                initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} />
              <motion.div role="dialog" aria-modal="true" aria-label="ติดตั้งแอป"
                initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 12 }} transition={{ duration: 0.2 }}
                className="relative bg-white rounded-2xl shadow-2xl w-full max-w-sm p-5">
                <div className="flex justify-between items-center pb-3 mb-3 border-b border-line">
                  <h3 className="text-sm font-semibold text-ink">ติดตั้งแอป SYNCZAG</h3>
                  <button type="button" onClick={closeHelp} className="text-ink-3 hover:text-ink cursor-pointer" aria-label="ปิด"><X size={18} /></button>
                </div>
                {mode === 'line' ? (
                  <ol className="space-y-3 text-[13px] text-ink-2">
                    <Step n={1} icon={<span className="font-semibold text-ink">⋯</span>}>แตะปุ่ม <b className="text-ink">⋯</b> มุมขวาบนของ LINE</Step>
                    <Step n={2} icon={<Compass size={16} />}>เลือก <b className="text-ink">เปิดในเบราว์เซอร์</b> (Safari หรือ Chrome)</Step>
                    <Step n={3} icon={<Download size={16} />}>ล็อกอิน แล้วกด <b className="text-ink">ติดตั้งแอป</b> ในเมนูอีกครั้ง</Step>
                  </ol>
                ) : (
                  <ol className="space-y-3 text-[13px] text-ink-2">
                    <Step n={1} icon={<Share size={16} />}>แตะปุ่ม <b className="text-ink">แชร์</b> ของ Safari (แถบล่างของจอ)</Step>
                    <Step n={2} icon={<SquarePlus size={16} />}>เลือก <b className="text-ink">เพิ่มไปยังหน้าจอโฮม</b></Step>
                    <Step n={3} icon={<Download size={16} />}>แตะ <b className="text-ink">เพิ่ม</b> แล้วเปิดจากไอคอน SYNCZAG ได้เลย</Step>
                  </ol>
                )}
                <p className="mt-4 text-[12px] text-[#6F6F6F]">เปิดจากแอปครั้งแรกต้องล็อกอินอีกครั้ง</p>
              </motion.div>
            </div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}

function Step({ n, icon, children }: { n: number; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <li className="flex items-center gap-3">
      <span className="w-8 h-8 rounded-[10px] bg-soft text-ink-2 flex items-center justify-center shrink-0">{icon}</span>
      <span className="min-w-0"><span className="text-ink-3 tabular-nums mr-1">{n}.</span>{children}</span>
    </li>
  );
}
