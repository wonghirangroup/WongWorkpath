import { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { EASE_OUT } from '../Motion';

// แผงด้านข้างเลื่อนจากขวา (CLAUDE.md §9.9) — shared by หน้าของฉัน "ดูทั้งหมด" and รายงาน → ระยะเวลาการทำงาน.
// `z` lets a panel sit under the task popup (z-50), so closing the popup lands back on the list.
export default function SidePanel({ open, onClose, labelledBy, className, z = 'z-50', children }: {
  open: boolean; onClose: () => void; labelledBy: string; className: string; z?: string; children: ReactNode;
}) {
  const reduce = useReducedMotion();
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div key="side-panel" className={`fixed inset-0 ${z} flex justify-end`}>
          <motion.div className="absolute inset-0 bg-black/30" onClick={onClose}
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.22 }} />
          <motion.aside role="dialog" aria-modal="true" aria-labelledby={labelledBy} className={className}
            initial={reduce ? { opacity: 0 } : { opacity: 0, x: 48 }}
            animate={{ opacity: 1, x: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, x: 48, transition: { duration: 0.2, ease: 'easeIn' } }}
            transition={{ duration: 0.34, ease: EASE_OUT }}>
            {children}
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
