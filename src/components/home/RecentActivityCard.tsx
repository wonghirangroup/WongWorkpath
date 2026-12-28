import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { useAppData } from '../../context/AppDataContext';
import { displayName } from '../../lib/people';
import { formatRelativeTimeTh } from '../../lib/datetime';
import { fetchRecentTaskUpdates, RecentTaskUpdate } from '../../lib/api';
import { openTaskPopup } from '../../lib/taskPopup';
import { useOpenNotification } from '../../lib/useOpenNotification';
import { CARD, CARD_H, CARD_TITLE, LINK } from '../ui/wp';

// "ความเคลื่อนไหวล่าสุด" card — notifications + task updates I haven't opened yet (ผู้ใช้ 22 ธ.ค.).
// Shared by the staff home and the executive home (ผู้ใช้ 23 ธ.ค.: แทนการ์ดประชุมของผู้บริหาร).
type Feed = { key: string; text: string; at: string; unread: boolean; open: () => void };

export default function RecentActivityCard({ className = '' }: { className?: string }) {
  const { notifications, employees, taskNews } = useAppData();
  const navigate = useNavigate();
  const openNotification = useOpenNotification();
  const [recentUpdates, setRecentUpdates] = useState<RecentTaskUpdate[]>([]);
  const newUpdateCount = Object.values(taskNews).reduce((n, x) => n + x.updates, 0);
  useEffect(() => { fetchRecentTaskUpdates().then(setRecentUpdates).catch(() => {}); }, [newUpdateCount]);
  const recent = useMemo<Feed[]>(() => {
    const byId = new Map(employees.map((e) => [e.id, e]));
    const items: Feed[] = notifications.map((n) => ({ key: n.id, text: n.message || n.title, at: n.timestamp, unread: !n.read, open: () => openNotification(n) }));
    // Updates now come as a "มีอัปเดตงานใหม่" notification too (23 ธ.ค.) — only add the ones written before that (no matching notification).
    const notified = notifications.filter((n) => n.title === 'มีอัปเดตงานใหม่');
    const t = (s: string) => new Date(s.replace(' ', 'T')).getTime();
    for (const u of recentUpdates) {
      if (notified.some((n) => (n.taskId === u.taskId || n.message.includes(`"${u.taskTitle}"`)) && Math.abs(t(n.timestamp) - t(u.at)) < 5 * 60_000)) continue;
      const who = u.authorId && byId.get(u.authorId) ? displayName(byId.get(u.authorId)!) : 'มีคน';
      items.push({ key: `upd-${u.id}`, text: `${who} อัปเดตงาน "${u.taskTitle}": ${u.body}`, at: u.at, unread: !u.seen && (taskNews[u.taskId]?.updates ?? 0) > 0, open: () => openTaskPopup(u.taskId) });
    }
    return items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notifications, taskNews, employees, recentUpdates]);

  // Wide screens (xl): the card only fills the room the other cards leave — it never makes the row
  // taller, so the "โครงการของฉัน" card beside it doesn't stretch with the feed (ผู้ใช้ 28 ธ.ค.).
  // Rows that don't fit whole are hidden (measured), the rest are behind ดูทั้งหมด.
  const listRef = useRef<HTMLUListElement>(null);
  const [fit, setFit] = useState(5);
  useLayoutEffect(() => {
    const ul = listRef.current;
    if (!ul) return;
    const measure = () => {
      if (!window.matchMedia('(min-width: 1280px)').matches) { setFit(5); return; }
      const max = ul.clientHeight;
      let n = 0;
      for (const li of Array.from(ul.children) as HTMLElement[]) { if (li.offsetTop + li.offsetHeight <= max + 1) n++; else break; }
      setFit(Math.max(1, n));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(ul);
    return () => ro.disconnect();
  }, [recent]);

  return (
    <section className={`${CARD} xl:relative xl:min-h-[230px] ${className}`}>
      <div className="flex flex-col xl:absolute xl:inset-0">
      <div className={CARD_H}>
        <h2 className={CARD_TITLE}>ความเคลื่อนไหวล่าสุด</h2>
        <button type="button" onClick={() => navigate('/notifications')} className={LINK}>ดูทั้งหมด <ChevronRight size={15} /></button>
      </div>
      {recent.length === 0 ? <p className="px-[18px] pb-4 text-sm text-ink-3">ยังไม่มีความเคลื่อนไหว</p> : (
        <ul ref={listRef} className="relative px-2 pb-2 xl:flex-1 xl:min-h-0 xl:overflow-hidden">
          {recent.map((n, i) => (
            <li key={n.key} className={i >= fit ? 'max-xl:hidden xl:invisible' : ''} aria-hidden={i >= fit || undefined}>
              <button type="button" onClick={n.open}
                className="group w-full text-left rounded-[10px] px-2.5 py-2.5 hover:bg-soft cursor-pointer flex items-start gap-2.5">
                <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${n.unread ? 'bg-[#E5484D]' : 'bg-line-2'}`} aria-label={n.unread ? 'ยังไม่ได้เปิดดู' : undefined} />
                <span className="min-w-0 flex-1">
                  <span className="text-[13px] text-ink line-clamp-2" title={n.text}>{n.text}</span>
                  <small className="block text-[11.5px] text-ink-3">{formatRelativeTimeTh(n.at)}</small>
                </span>
                <ChevronRight size={15} className="mt-1 text-ink-3 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity" />
              </button>
            </li>
          ))}
        </ul>
      )}
      </div>
    </section>
  );
}
