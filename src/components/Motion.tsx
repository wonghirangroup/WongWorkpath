import { useEffect, type ReactNode } from 'react';
import { motion } from 'motion/react';

// The app's motion vocabulary — one place, so every page moves the same way: calm, quick,
// decelerating, never bouncy. AppLayout wraps everything in <MotionConfig reducedMotion="user">,
// so people who ask their OS for less motion get plain fades (no movement) automatically.
//
//   PageEnter — a new page / a project / a task opens: fade in while rising a few px (0.26s).
//   TabFade   — switching tabs or views inside the same page: a short fade (0.18s), barely any move.
//
// Both settle on `transform: none`, so sticky headers and fixed popups inside keep working.

export const EASE_OUT = [0.22, 1, 0.36, 1] as const;

// direction 'back' (a back button passed { state: { dir: 'back' } }) slides in from the left instead.
export function PageEnter({ children, className, direction }: { children: ReactNode; className?: string; direction?: 'back' }) {
  return (
    <motion.div
      className={className}
      initial={direction === 'back' ? { opacity: 0, x: -24 } : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, x: 0, y: 0 }}
      transition={{ duration: direction === 'back' ? 0.28 : 0.26, ease: EASE_OUT }}
    >
      {children}
    </motion.div>
  );
}

// Re-plays whenever `swapKey` changes (the tab / view / folder being shown).
export function TabFade({ swapKey, children, className }: { swapKey: string | number | null | undefined; children: ReactNode; className?: string }) {
  return (
    <motion.div
      key={String(swapKey)}
      className={className}
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: EASE_OUT }}
    >
      {children}
    </motion.div>
  );
}

// Click feedback from the SYNCZAG mockup: a soft ripple spreads from where the pointer pressed a
// button/link/tab. Mounted once (AppLayout, Login); skipped when the OS asks for less motion.
export function useClickRipple() {
  useEffect(() => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || reduce?.matches) return;
      const el = (e.target as Element | null)?.closest?.('button, a[href], [role="button"], [role="tab"], [role="menuitem"]') as HTMLElement | null;
      if (!el || el.closest('[data-no-ripple]') || (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') return;
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) return;
      const cs = getComputedStyle(el);
      const d = Math.hypot(r.width, r.height) * 2;
      const host = document.createElement('span');
      host.className = 'sz-rip';
      Object.assign(host.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, borderRadius: cs.borderRadius, color: cs.color });
      const dot = document.createElement('i');
      Object.assign(dot.style, { width: `${d}px`, height: `${d}px`, left: `${e.clientX - r.left - d / 2}px`, top: `${e.clientY - r.top - d / 2}px` });
      host.appendChild(dot);
      document.body.appendChild(host);
      window.setTimeout(() => host.remove(), 650);
    };
    document.addEventListener('pointerdown', onDown, { passive: true });
    // iOS Safari only applies :active (the press-in in index.css) once a touchstart listener exists.
    const noop = () => {};
    document.addEventListener('touchstart', noop, { passive: true });
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('touchstart', noop); };
  }, []);
}
