import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { CalendarDays, FileText, FolderKanban, Home, Settings, type LucideIcon } from 'lucide-react';
import { useNavBadges } from '../../lib/navPending';

// แถบเมนูล่างจอแบบกระจก (มือถือเท่านั้น · ผู้ใช้ 23 ธ.ค. 2569 ตามแถบของ iPhone): หน้าแรก · งาน · ปฏิทิน ·
// Drive · ตั้งค่า (the rest of the menu stays behind ☰ in the header).
// · At rest the selected tab sits in a soft gray capsule.
// · Tap: the capsule turns into a clear glass lens, glides to the tab (never past the bar's edge), then settles
//   back into the gray capsule — like iOS.
// · Drag: the lens is glued to the finger and stretches with the finger's speed;
//   release opens the tab under it.
// Every position is a fraction of the track (the bar's inner box), so it always lines up with the buttons
// whatever the screen width — no stored pixel widths. Red counts are the sidebar's own (lib/navPending).

type TabId = 'dashboard' | 'tasks' | 'calendar' | 'docs' | 'settings';
type Tab = { id: TabId; label: string; Icon: LucideIcon };
export const TAB_BAR_IDS: TabId[] = ['dashboard', 'tasks', 'calendar', 'docs', 'settings'];
const ALL_TABS: Tab[] = [
  { id: 'dashboard', label: 'หน้าแรก', Icon: Home },
  { id: 'tasks', label: 'งาน', Icon: FolderKanban },
  { id: 'calendar', label: 'ปฏิทิน', Icon: CalendarDays },
  { id: 'docs', label: 'Drive', Icon: FileText },
  { id: 'settings', label: 'ตั้งค่า', Icon: Settings },
];
const PAD = 6; // bar padding = the track's inset
const ROW_H = 52; // bar height 64 − padding
const LENS_H = 80; // the lens pokes out a little above and below the bar
const LENS_W = 1.45; // lens width, in tabs
const TAP_LENS_MS = 240; // how long a tap shows the clear lens before it settles into the gray capsule

export default function MobileTabBar({ ids }: { ids: string[] }) {
  const TABS = ALL_TABS.filter((t) => ids.includes(t.id));
  const N = TABS.length;
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const badges = useNavBadges();
  const trackRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<number | null>(null); // finger position as a fraction of the track, while dragging
  // A press only turns into a drag once the finger has really moved; a plain tap is a tap.
  const press = useRef<{ f: number; px: number; dragging: boolean } | null>(null);
  const trackW = useRef(1); // px, measured fresh at every press (only used to keep the lens inside the bar)
  const [stretch, setStretch] = useState(0); // 0…1 from the finger's speed
  const lastMove = useRef<{ x: number; t: number } | null>(null);
  const [tapLens, setTapLens] = useState(false);
  // The tab just picked, until the route has caught up — otherwise for one frame the lens heads back to the old tab
  // before it turns round to the new one.
  const [pending, setPending] = useState<number | null>(null);
  const tapTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(tapTimer.current), []);
  // In-app browsers (LINE) read a finger drag as "swipe down to close the page" — the bar keeps the gesture.
  useEffect(() => {
    const bar = trackRef.current?.parentElement;
    if (!bar) return;
    const hold = (e: TouchEvent) => { if (e.cancelable) e.preventDefault(); };
    bar.addEventListener('touchmove', hold, { passive: false });
    return () => bar.removeEventListener('touchmove', hold);
  }, []);
  // Let the stretch relax back when the finger stops moving.
  useEffect(() => {
    if (!stretch) return;
    const id = window.setTimeout(() => setStretch((s) => (s < 0.04 ? 0 : s * 0.5)), 60);
    return () => window.clearTimeout(id);
  }, [stretch]);

  const routeIdx = TABS.findIndex((t) => pathname === `/${t.id}` || pathname.startsWith(`/${t.id}/`));
  useEffect(() => { if (pending !== null && pending === routeIdx) setPending(null); }, [pending, routeIdx]);
  // Safety: if a page refuses to open (blocked route), stop waiting for it.
  useEffect(() => { if (pending === null) return; const id = window.setTimeout(() => setPending(null), 1500); return () => window.clearTimeout(id); }, [pending]);
  const shownIdx = pending ?? routeIdx;
  const idxAt = (f: number) => Math.max(0, Math.min(N - 1, Math.floor(f * N)));
  const dragging = drag !== null;
  const glass = dragging || tapLens; // clear lens look (vs the gray capsule)
  const live = dragging ? idxAt(drag) : shownIdx;

  // Lens geometry as fractions of the track (height in px).
  const wFrac = glass ? (LENS_W / N) * (1 + stretch * 0.2) : 1 / N;
  const lensH = glass ? LENS_H * (1 - stretch * 0.08) : ROW_H;
  // Keep the whole lens inside the bar left/right (it may reach into the bar's padding, not past it).
  const half = Math.max(1 / (2 * N), wFrac / 2 - PAD / trackW.current);
  const clamp = (f: number) => Math.max(half, Math.min(1 - half, f));
  const cf = clamp(dragging ? drag : (shownIdx + 0.5) / N);

  const go = (i: number) => { if (i !== routeIdx) navigate(`/${TABS[i].id}`); };
  const frac = (e: ReactPointerEvent) => {
    const r = trackRef.current!.getBoundingClientRect();
    return (e.clientX - r.left) / (r.width || 1);
  };
  const onDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const track = trackRef.current;
    if (!track) return;
    trackW.current = track.getBoundingClientRect().width || 1;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* older browsers: the bar still works by tap */ }
    lastMove.current = { x: e.clientX, t: performance.now() };
    press.current = { f: frac(e), px: e.clientX, dragging: false };
  };
  const onMove = (e: ReactPointerEvent<HTMLElement>) => {
    const p = press.current;
    if (!p) return;
    if (!p.dragging) {
      if (Math.abs(e.clientX - p.px) < 6) return;
      p.dragging = true;
      window.clearTimeout(tapTimer.current);
      setTapLens(false);
    }
    const now = performance.now();
    const prev = lastMove.current;
    if (prev && now > prev.t) {
      const speed = Math.abs(e.clientX - prev.x) / (now - prev.t); // px per ms
      setStretch((s) => Math.min(1, Math.max(s, speed / 1.6)));
    }
    lastMove.current = { x: e.clientX, t: now };
    setDrag(frac(e));
  };
  const onUp = (e: ReactPointerEvent<HTMLElement>) => {
    const p = press.current;
    if (!p) return;
    press.current = null;
    const i = idxAt(p.dragging ? frac(e) : p.f);
    setDrag(null);
    setStretch(0);
    if (i !== routeIdx) setPending(i);
    if (p.dragging || i !== routeIdx) {
      // iOS: the clear lens travels to the tab (after a tap, or from where the finger let go) and only once it has
      // arrived does it settle into the gray capsule — no gray shadow sliding along behind.
      setTapLens(true);
      window.clearTimeout(tapTimer.current);
      tapTimer.current = window.setTimeout(() => setTapLens(false), TAP_LENS_MS);
    }
    go(i);
  };
  const onCancel = () => { press.current = null; setDrag(null); setStretch(0); };

  const content = (t: Tab, on: boolean) => {
    const n = badges[t.id] ?? 0;
    return (
      <>
        <t.Icon size={22} strokeWidth={on ? 2.1 : 1.9} aria-hidden />
        <span className="text-[11px] font-medium leading-none">{t.label}</span>
        {n > 0 && <span aria-hidden className="absolute top-1 left-1/2 ml-1.5 min-w-4 h-4 px-1 rounded-full bg-[#E5484D] text-white text-[10px] font-semibold leading-4 text-center tabular-nums">{n > 99 ? '99+' : n}</span>}
      </>
    );
  };
  const tone = (on: boolean) => (on ? 'text-[#0066FF]' : 'text-[#1C1C1E]');

  return (
    <>
    {/* soft fade under the bar so page content melts into it */}
    <div aria-hidden className="md:hidden print:hidden fixed z-20 inset-x-0 bottom-0 h-[calc(110px+env(safe-area-inset-bottom))] pointer-events-none sz-glass-fade" />
    <nav
      aria-label="เมนูหลัก"
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onCancel}
      data-no-ripple
      // The tab already acted on pointerup — swallow the follow-up click so it can't land on whatever the new page
      // puts under the finger.
      onTouchEnd={(e) => { if (e.cancelable) e.preventDefault(); }}
      className="md:hidden print:hidden fixed z-30 left-4 right-4 bottom-[calc(14px+env(safe-area-inset-bottom))] h-[64px] rounded-[32px] p-1.5 touch-none select-none sz-glass-bar"
    >
      <div ref={trackRef} className="relative h-full flex">
        {TABS.map((t, i) => {
          const n = badges[t.id] ?? 0;
          return (
            <button
              key={t.id}
              type="button"
              // Keyboard / screen readers (a pointer tap is handled by the bar on release).
              onClick={(e) => { if (e.detail === 0) go(i); }}
              aria-current={i === routeIdx ? 'page' : undefined}
              aria-label={`${t.label}${n ? ` · ค้าง ${n}` : ''}`}
              className={`relative z-[1] !scale-none flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors duration-200 ${tone(i === live)}`}
            >
              {content(t, i === live)}
            </button>
          );
        })}
        {(shownIdx >= 0 || dragging) && (
          // The capsule / lens — BEHIND the buttons, so the icons and labels are always drawn once, crisp (ผู้ใช้ 23 ธ.ค.:
          // a magnified copy inside the lens looked like a doubled reflection while it moved).
          <span
            aria-hidden
            className={`sz-glass-lens absolute z-0 pointer-events-none ${glass ? 'is-glass' : ''} ${dragging ? 'is-drag' : ''}`}
            style={{ left: `${cf * 100}%`, top: '50%', width: `${wFrac * 100}%`, height: lensH, borderRadius: lensH / 2, transform: 'translate(-50%, -50%)' }}
          >
            {/* the glass skin fades and settles into the gray capsule instead of snapping */}
            <span className={`sz-glass-skin absolute inset-0 rounded-[inherit] ${glass ? 'is-on' : ''} ${dragging ? '!transition-none' : ''}`} />
          </span>
        )}
      </div>
    </nav>
    </>
  );
}
