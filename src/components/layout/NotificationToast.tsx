import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';
import { useAppData } from '../../context/AppDataContext';
import { getNotificationVisual } from './notificationVisual';
import { useOpenNotification } from '../../lib/useOpenNotification';

const AUTO_DISMISS_MS = 6000;

// Corner announcement for a notification that arrived mid-session (AppDataContext decides what
// counts as new). Uses the app's standard dark toast (Design.md → Toasts) so it reads as the same
// family as every create/delete confirmation. Auto-dismisses after 6s, paused while hovered so a
// longer message can actually be read.
// 2569-12-09 (ผู้ใช้: ค้างบนจอตลอดในมือถือ): a tap on a phone fired mouseenter with no mouseleave, so the
// timer stayed paused forever — only a real mouse pauses it now. Moved to the top on phones too, as a
// light card (ผู้ใช้: ย้ายไปด้านบน + การ์ดพื้นหลังดีๆ).
export default function NotificationToast() {
  const { notificationToast, dismissNotificationToast } = useAppData();
  const openNotification = useOpenNotification();
  const [isHovered, setIsHovered] = useState(false);
  const notif = notificationToast?.notification;
  const visual = notif ? getNotificationVisual(notif) : null;

  useEffect(() => {
    if (!notif || isHovered) return;
    const timer = setTimeout(dismissNotificationToast, AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [notif?.id, isHovered]);

  return createPortal(
    <AnimatePresence>
      {notif && visual && (
        <motion.div
          key={notif.id}
          role="status"
          aria-live="polite"
          initial={{ opacity: 0, y: -16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -16 }}
          transition={{ type: 'spring', stiffness: 300, damping: 24, mass: 0.9 }}
          onPointerEnter={(e) => { if (e.pointerType === 'mouse') setIsHovered(true); }}
          onPointerLeave={() => setIsHovered(false)}
          className="fixed left-1/2 -translate-x-1/2 top-3 sm:top-4 z-60 w-[min(24rem,calc(100vw-1.5rem))] bg-white/95 backdrop-blur-md text-ink rounded-2xl border border-line shadow-[0_12px_32px_-8px_rgba(15,23,42,0.25)] px-4 py-3.5 flex items-start gap-3"
        >
          <span
            className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
            style={{ backgroundColor: visual.bg, color: visual.fg }}
          >
            <visual.Icon size={17} />
          </span>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-ink leading-snug">{notif.title}</p>
            <p className="text-xs text-ink-2 mt-0.5 line-clamp-2">{notif.message}</p>
            <div className="flex items-center gap-3 mt-2">
              <button
                type="button"
                onClick={() => { openNotification(notif); dismissNotificationToast(); }}
                className="text-brand-ink font-semibold text-xs hover:underline cursor-pointer"
              >
                {notif.linkId ? 'ดูโครงการ' : 'รับทราบ'}
              </button>
              {notificationToast.moreCount > 0 && (
                <span className="text-[11px] text-ink-3">และอีก {notificationToast.moreCount} รายการที่กระดิ่ง</span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={dismissNotificationToast}
            aria-label="ปิดการแจ้งเตือน"
            className="text-ink-3 hover:text-ink cursor-pointer shrink-0"
          >
            <X size={16} />
          </button>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
