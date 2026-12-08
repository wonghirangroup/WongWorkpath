import { useEffect, useState } from 'react';
import { Megaphone, X } from 'lucide-react';
import { Announcement, fetchAnnouncements } from '../../lib/api';

// ประกาศจากแอดมิน (065): the newest one still running, as a bar above every page. Each person can hide it for
// themselves (remembered in this browser only — a display preference, not data). A new announcement shows again.
const KEY = 'wp_hidden_announcements';
const hidden = (): string[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; } };
// Other pages (ภาพรวมระบบ) post/remove announcements — they fire this so the bar refreshes at once.
export const ANNOUNCEMENTS_CHANGED = 'wp:announcements-changed';

export default function AnnouncementBar() {
  const [list, setList] = useState<Announcement[]>([]);
  const [gone, setGone] = useState<string[]>(hidden);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const load = () => fetchAnnouncements().then(setList).catch(() => undefined);
    load();
    const t = setInterval(load, 5 * 60_000);
    window.addEventListener(ANNOUNCEMENTS_CHANGED, load);
    return () => { clearInterval(t); window.removeEventListener(ANNOUNCEMENTS_CHANGED, load); };
  }, []);
  const a = list.find((x) => !gone.includes(x.id));
  if (!a) return null;
  const hide = () => {
    const next = [...gone.filter((id) => list.some((x) => x.id === id)), a.id];
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* ignore */ }
    setGone(next); setOpen(false);
  };
  const long = a.body.length > 90 || a.body.includes('\n');
  return (
    <div role="status" className="mb-4 flex items-start gap-3 rounded-2xl border border-[#BFD7FF] bg-[#EEF4FF] px-4 py-3">
      <span className="mt-0.5 grid place-items-center w-8 h-8 rounded-lg bg-white text-brand shrink-0"><Megaphone size={16} /></span>
      <div className="min-w-0 flex-1">
        <p className="text-[13.5px] text-ink"><b className="font-semibold">ประกาศ: {a.title}</b></p>
        <p className={`text-[13px] text-ink-2 whitespace-pre-line ${open ? '' : 'line-clamp-1'}`}>{a.body}</p>
        {long && <button type="button" onClick={() => setOpen((v) => !v)} className="mt-0.5 text-[12.5px] font-medium text-brand-ink hover:underline cursor-pointer">{open ? 'ย่อ' : 'อ่านต่อ'}</button>}
      </div>
      <button type="button" onClick={hide} aria-label="ซ่อนประกาศนี้" title="ซ่อนประกาศนี้" className="shrink-0 p-1 rounded-lg text-ink-3 hover:text-ink hover:bg-white cursor-pointer"><X size={16} /></button>
    </div>
  );
}
