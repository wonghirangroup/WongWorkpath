import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';

// แท็บแบบแคปซูล (segmented control) ทุกหน้า — the same liquid-glass feel as the phone tab bar and the sidebar
// (ผู้ใช้ 23 ธ.ค. 2569). Wrap the existing row of buttons; the selected one is whichever has aria-selected="true" or
// aria-pressed="true". This draws the white capsule behind it (no per-button pill needed):
// · the capsule glides to a newly selected tab as clear glass, then fades back into the white capsule;
// · press and drag sideways — a glass lens follows the finger/mouse; let go and the nearest tab is clicked;
// · a plain tap/click is the button's own click; dragging up/down still scrolls the page (touch-action: pan-y).
type Box = { x: number; y: number; w: number; h: number };

export default function GlassSegment({ className = '', pillClassName = 'rounded-lg bg-white shadow-[0_1px_2px_rgba(16,24,40,.12)]', children, ...rest }: {
  className?: string; pillClassName?: string; children: ReactNode; role?: string; 'aria-label'?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [lens, setLens] = useState<Box | null>(null);
  const [glass, setGlass] = useState(false);
  const lastOn = useRef<HTMLElement | null>(null);
  const press = useRef<{ x: number; y: number; dragging: boolean } | null>(null);

  const buttons = () => Array.from(ref.current?.querySelectorAll<HTMLElement>('button') ?? []).filter((b) => !b.hasAttribute('disabled'));
  const rel = (el: HTMLElement): Box => {
    const box = ref.current!;
    const a = box.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    // absolute left/top count from the padding box (inside any border) and move with a scrolled row
    return { x: r.left - a.left - box.clientLeft + box.scrollLeft, y: r.top - a.top - box.clientTop + box.scrollTop, w: r.width, h: r.height };
  };
  const measure = () => {
    if (!ref.current) return;
    const on = ref.current.querySelector<HTMLElement>('button[aria-selected="true"], button[aria-pressed="true"]');
    if (!on) { setBox(null); lastOn.current = null; return; }
    const b = rel(on);
    setBox((prev) => (prev && prev.x === b.x && prev.y === b.y && prev.w === b.w && prev.h === b.h ? prev : b));
    if (lastOn.current && lastOn.current !== on) {
      setGlass(true);
    }
    lastOn.current = on;
  };
  // Every render (the parent re-renders when the selection changes) + whenever the row resizes.
  useLayoutEffect(measure);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!glass) return;
    const id = window.setTimeout(() => setGlass(false), 180);
    return () => window.clearTimeout(id);
  }, [glass, box]);

  const nearest = (cx: number, cy: number) => {
    let best: HTMLElement | null = null;
    let dist = Infinity;
    for (const b of buttons()) {
      const r = b.getBoundingClientRect();
      const d = Math.hypot(cx - (r.left + r.right) / 2, (cy - (r.top + r.bottom) / 2) * 2);
      if (d < dist) { dist = d; best = b; }
    }
    return best;
  };
  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    press.current = { x: e.clientX, y: e.clientY, dragging: false };
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = press.current;
    if (!p || !ref.current) return;
    if (!p.dragging) {
      const dx = Math.abs(e.clientX - p.x), dy = Math.abs(e.clientY - p.y);
      if (dy > 8 && dy > dx) { press.current = null; return; } // a vertical swipe = page scroll
      if (dx < 6) return;
      p.dragging = true;
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* still works without capture */ }
    }
    const b = nearest(e.clientX, e.clientY);
    if (!b) return;
    const nb = rel(b);
    const W = ref.current.getBoundingClientRect().width;
    const fx = e.clientX - ref.current.getBoundingClientRect().left - ref.current.clientLeft + ref.current.scrollLeft;
    setLens({ x: Math.max(0, Math.min(W - nb.w, fx - nb.w / 2)), y: nb.y, w: nb.w, h: nb.h });
  };
  const swallow = useRef(false);
  const onUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = press.current;
    press.current = null;
    if (!p?.dragging) return;
    const b = nearest(e.clientX, e.clientY);
    setLens(null);
    if (b && b !== lastOn.current) b.click();
    swallow.current = true;
    window.setTimeout(() => { swallow.current = false; }, 0);
  };

  const shown = lens ?? box;
  return (
    <div
      ref={ref}
      {...rest}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={() => { press.current = null; setLens(null); }}
      onClickCapture={(e) => { if (swallow.current) { e.preventDefault(); e.stopPropagation(); swallow.current = false; } }}
      data-no-ripple={lens ? '' : undefined}
      className={`relative isolate touch-pan-y select-none ${className}`}
    >
      {shown && (
        <span
          aria-hidden
          // The white capsule's own background/shadow fade out while the glass skin shows (background-color animates).
          className={`sz-seg-pill absolute z-[-1] pointer-events-none ${pillClassName} ${glass || lens ? 'is-glass' : ''} ${lens ? 'is-drag' : ''}`}
          style={{ left: shown.x, top: shown.y, width: shown.w, height: shown.h }}
        >
          <span className={`sz-glass-skin absolute inset-0 rounded-[inherit] ${glass || lens ? 'is-on' : ''} ${lens ? '!transition-none' : ''}`} />
        </span>
      )}
      {children}
    </div>
  );
}
