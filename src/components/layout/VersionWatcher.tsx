import { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';

// New code after a deploy (ผู้ใช้ 9 ธ.ค. 2569: ไม่อยากให้ต้องกดรีเฟรชเอง).
// Each build writes /version.json (vite.config.ts) and bakes the same id into the page as __APP_VERSION__.
// We look every 5 minutes and whenever the tab comes back. On a new version:
//   - tab hidden → reload right away (nobody is looking)
//   - tab visible → a small bar "มีเวอร์ชันใหม่ · รีเฟรช", and reload by ourselves once the person has been idle
//     for a minute with no form being typed in and no popup open (so nothing they typed is lost).
// A lazy page whose file no longer exists after a deploy (vite:preloadError) reloads at once.
const CHECK_MS = 5 * 60_000;
const IDLE_MS = 60_000;
const RELOAD_KEY = 'wp_version_reload_at';

function reloadOnce() {
  // Never loop: at most one automatic reload per 30 seconds.
  const last = Number(sessionStorage.getItem(RELOAD_KEY) || 0);
  if (Date.now() - last < 30_000) return;
  sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  window.location.reload();
}

function busyEditing(): boolean {
  const el = document.activeElement as HTMLElement | null;
  const typing = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
  return typing || !!document.querySelector('[role="dialog"], [aria-modal="true"]');
}

export default function VersionWatcher() {
  const [stale, setStale] = useState(false);
  const lastActive = useRef(Date.now());

  useEffect(() => {
    if (import.meta.env.DEV || typeof __APP_VERSION__ === 'undefined') return;
    let found = false;
    const check = async () => {
      if (found) return;
      try {
        const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { v?: string };
        if (data.v && data.v !== __APP_VERSION__) {
          found = true;
          if (document.visibilityState === 'hidden') reloadOnce(); else setStale(true);
        }
      } catch { /* offline / not JSON — try again later */ }
    };
    const onVisible = () => {
      if (document.visibilityState === 'hidden' && found) reloadOnce();
      if (document.visibilityState === 'visible') void check();
    };
    const t = setInterval(check, CHECK_MS);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    window.addEventListener('online', onVisible);
    void check();
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      window.removeEventListener('online', onVisible);
    };
  }, []);

  // A page split into its own file that's gone after a deploy → load the new version.
  useEffect(() => {
    const onPreloadError = (e: Event) => { e.preventDefault(); reloadOnce(); };
    window.addEventListener('vite:preloadError', onPreloadError);
    return () => window.removeEventListener('vite:preloadError', onPreloadError);
  }, []);

  // While the bar is up: reload by ourselves once the person is idle and not in the middle of something.
  useEffect(() => {
    if (!stale) return;
    const mark = () => { lastActive.current = Date.now(); };
    const evs = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
    evs.forEach((ev) => window.addEventListener(ev, mark, { passive: true }));
    const t = setInterval(() => {
      if (Date.now() - lastActive.current >= IDLE_MS && !busyEditing()) reloadOnce();
    }, 10_000);
    return () => { clearInterval(t); evs.forEach((ev) => window.removeEventListener(ev, mark)); };
  }, [stale]);

  if (!stale) return null;
  return (
    <div role="status" className="fixed top-3 left-1/2 -translate-x-1/2 z-[60] max-w-[calc(100vw-24px)] flex items-center gap-3 rounded-2xl border border-line bg-white/95 backdrop-blur-md px-4 py-2.5 shadow-[0_16px_40px_-16px_rgba(11,27,54,.35)]">
      <RefreshCw size={16} className="shrink-0 text-brand" />
      <span className="text-[13px] text-ink">มีเวอร์ชันใหม่ของระบบ</span>
      <button type="button" onClick={() => { sessionStorage.removeItem(RELOAD_KEY); window.location.reload(); }}
        className="shrink-0 h-8 px-3 rounded-[9px] bg-brand hover:bg-brand-hover text-white text-[12.5px] font-semibold cursor-pointer">รีเฟรช</button>
    </div>
  );
}
