import { useEffect, useMemo, useRef, useState } from 'react';
import mark from '../../assets/synczag-mark.png';
import { BRAND_TAGLINE } from '../brand/Brand';

/* Login scene (SYNCZAG, mockup 2569-11-26): daylight in the logo colours: pale blue/teal ribbon mountains behind a white frosted-glass card,
   an intro that lands the mark, types the name to its right and flies through it, and the mark redrawn
   as halftone dots that swell under the pointer. Everything here is decorative; the form lives in Login.tsx. */

const RIDGES = [
  { base: 330, amp: 120, f: [0.0042, 0.011, 0.027], s: 1.3, top: '#D8E8FF', bot: '#EEF5FF', par: 6 },
  { base: 420, amp: 110, f: [0.0051, 0.013, 0.031], s: 4.1, top: '#BFDAFF', bot: '#E3EFFF', par: 12 },
  { base: 510, amp: 95, f: [0.0046, 0.015, 0.036], s: 2.2, top: '#A8E8E4', bot: '#DDF5F3', par: 20 },
  { base: 600, amp: 80, f: [0.0058, 0.017, 0.04], s: 5.7, top: '#8EC0FF', bot: '#D2E6FF', par: 30 },
  { base: 690, amp: 60, f: [0.0062, 0.019, 0.045], s: 0.6, top: '#5FC9CF', bot: '#BFEDEC', par: 42 },
];
function ridgePath(l: (typeof RIDGES)[number]) {
  let d = 'M-200 800 ';
  for (let x = -200; x <= 1800; x += 16) {
    const n = (1 - Math.abs(Math.sin(x * l.f[0] + l.s))) * 0.75 + (1 - Math.abs(Math.sin(x * l.f[1] + l.s * 2))) * 0.3 + Math.sin(x * l.f[2] + l.s * 3) * 0.06;
    d += `L${x} ${(l.base - n * l.amp).toFixed(1)} `;
  }
  return d + 'L1800 800Z';
}
const EMBERS = Array.from({ length: 12 }, (_, i) => ({ left: 5 + ((i * 37 + 11) % 90), dx: ((i % 5) - 2) * 18, dur: 9 + ((i * 7) % 9), delay: -((i * 1.9) % 14) }));

/** Page backdrop. `live` raises the mountains and lights; pointer position comes in as --mx/--my on an ancestor. */
export function LoginBackdrop({ live, px, py }: { live: boolean; px: number; py: number }) {
  const paths = useMemo(() => RIDGES.map(ridgePath), []);
  return (
    <div aria-hidden className={`sz-bd ${live ? 'sz-live' : ''}`}>
      <div className="sz-blob sz-b1" />
      <div className="sz-blob sz-b2" />
      <div className="sz-grid" />
      <svg className="sz-ridges" viewBox="0 0 1600 800" preserveAspectRatio="xMidYMax slice">
        <defs>
          {RIDGES.map((l, k) => (
            <linearGradient key={k} id={`szrg${k}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={l.top} />
              <stop offset=".7" stopColor={l.bot} />
            </linearGradient>
          ))}
        </defs>
        {RIDGES.map((l, k) => (
          <g key={k} style={{ transform: `translate(${(-px * l.par).toFixed(1)}px,${(-py * l.par * 0.4).toFixed(1)}px)` }}>
            <path d={paths[k]} fill={`url(#szrg${k})`} />
            <path d={paths[k]} fill="none" stroke="rgba(255,255,255,.75)" strokeWidth="1.2" />
          </g>
        ))}
      </svg>
      <div className="sz-mist sz-m1" />
      <div className="sz-mist sz-m2" />
      {EMBERS.map((e, i) => (
        <span key={i} className="sz-ember" style={{ left: `${e.left}%`, ['--dx' as string]: `${e.dx}px`, animationDuration: `${e.dur}s`, animationDelay: `${e.delay}s` }} />
      ))}
      <div className="sz-spot" />
      <div className="sz-grain" />
    </div>
  );
}

/** The intro: mark lands → lockup glides left while SYNCZAG types in on its right → hold → fly into the name. */
export function LoginIntro({ onReady, onGone }: { onReady: () => void; onGone: () => void }) {
  const [stage, setStageState] = useState(0); // 1 land · 2 type · 3 hold · 4 fly
  const stageRef = useRef(0);
  const setStage = (n: number) => { stageRef.current = Math.max(stageRef.current, n); setStageState(stageRef.current); };
  const [shift, setShift] = useState<{ px: number; animate: boolean }>({ px: 0, animate: false });
  const lockup = useRef<HTMLDivElement>(null);
  const word = useRef<HTMLDivElement>(null);
  const timers = useRef<number[]>([]);
  const done = useRef(false);

  const clear = () => { timers.current.forEach(clearTimeout); timers.current = []; };
  const reveal = () => {
    const w = word.current; if (!w) return;
    w.style.width = 'auto'; const width = w.getBoundingClientRect().width; w.style.width = '';
    const gap = parseFloat(getComputedStyle(lockup.current!).getPropertyValue('--gap')) || 22;
    setShift({ px: (width + gap) / 2, animate: false });
    setStage(2);
    requestAnimationFrame(() => requestAnimationFrame(() => setShift({ px: 0, animate: true })));
  };
  const fly = () => {
    if (done.current) return; done.current = true; clear();
    if (stageRef.current < 2) reveal();
    setStage(4);
    timers.current.push(window.setTimeout(onReady, 420), window.setTimeout(onGone, 950));
  };
  useEffect(() => {
    const at = (ms: number, fn: () => void) => timers.current.push(window.setTimeout(fn, ms));
    at(60, () => setStage(1));
    at(900, reveal);
    at(1750, () => setStage(3));
    at(2850, fly);
    return clear;
    // Runs once; the sequence owns its own timers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const letters = ['S', 'Y', 'N', 'C', 'Z', 'A', 'G'];
  return (
    <div className={`sz-intro ${stage >= 1 ? 'sz-s1' : ''} ${stage >= 2 ? 'sz-s2' : ''} ${stage >= 3 ? 'sz-s3' : ''} ${stage >= 4 ? 'sz-s4' : ''} sz-run`} onClick={fly} aria-label="กำลังโหลด SYNCZAG" role="status">
      <div ref={lockup} className="sz-lockup" style={{ ['--shift' as string]: `${shift.px}px`, transition: shift.animate ? undefined : 'none' }}>
        <div className="sz-mark">
          <span className="sz-halo" />
          <span className="sz-ripple" />
          <img src={mark} alt="" />
          <span className="sz-sheen" style={{ WebkitMaskImage: `url(${mark})`, maskImage: `url(${mark})` }} />
        </div>
        <div ref={word} className="sz-word" aria-label="SYNCZAG">
          {letters.map((ch, k) => (
            <b key={k} className={k < 4 ? '' : `sz-z sz-z${k - 3}`} style={{ ['--i' as string]: k }}>
              {ch === 'A' ? <span className="sz-lam">V</span> : ch}
            </b>
          ))}
        </div>
      </div>
      <div className="sz-tag">{BRAND_TAGLINE}</div>
      <div className="sz-load"><i /></div>
      <button type="button" className="sz-skip" onClick={(e) => { e.stopPropagation(); fly(); }}>ข้าม</button>
    </div>
  );
}

/** The mark redrawn as halftone dots; dots near the pointer swell and push away. */
export function HalftoneMark({ still }: { still: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const art = box.current, canvas = cv.current; if (!art || !canvas) return;
    const ctx = canvas.getContext('2d'); if (!ctx) return;
    const img = new Image(); img.src = mark;
    type Pt = { x: number; y: number; rad: number; col: string; a: number; d: number };
    let pts: Pt[] = [], W = 0, H = 0, dpr = 1, raf = 0, px = -999, py = -999; const t0 = performance.now();
    const GAP = 9;
    const build = () => {
      const r = art.getBoundingClientRect(); if (!r.width || !img.complete) return;
      dpr = Math.min(devicePixelRatio || 1, 2); W = r.width; H = r.height; canvas.width = W * dpr; canvas.height = H * dpr;
      const S = 200, oc = document.createElement('canvas'); oc.width = oc.height = S;
      const o = oc.getContext('2d'); if (!o) return; o.drawImage(img, 0, 0, S, S);
      const data = o.getImageData(0, 0, S, S).data, size = H * 0.9, ox = W * 0.56 - size / 2, oy = H * 0.5 - size / 2;
      pts = [];
      for (let y = GAP / 2; y < H; y += GAP) for (let x = GAP / 2; x < W; x += GAP) {
        const u = Math.floor(((x - ox) / size) * S), v = Math.floor(((y - oy) / size) * S), xn = x / W, rnd = Math.random();
        if (rnd > xn * 2.4 + 0.05) continue; // the left edge breaks apart
        let rad = 0.7, col = '90,190,230', a = 0.1;
        if (u >= 0 && v >= 0 && u < S && v < S) {
          const p = (v * S + u) * 4;
          if (data[p + 3] / 255 > 0.4) {
            const lum = (data[p] + data[p + 1] + data[p + 2]) / 765;
            rad = 1.7 + lum * 2.6; a = 0.7 + lum * 0.3;
            col = `${Math.min(255, data[p] + 30)},${Math.min(255, data[p + 1] + 30)},${Math.min(255, data[p + 2] + 20)}`;
          }
        }
        pts.push({ x, y, rad, col, a: a * Math.min(1, xn * 1.8), d: (1 - xn) * 0.7 + rnd * 0.25 });
      }
    };
    const frame = (now: number) => {
      const t = (now - t0) / 1000;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
      for (const p of pts) {
        const k = still ? 1 : Math.min(1, Math.max(0, (t - p.d) / 0.5)); if (!k) continue;
        const wave = still ? 1 : 1 + 0.12 * Math.sin(t * 1.6 + p.x * 0.025 + p.y * 0.018);
        const dx = p.x - px, dy = p.y - py, dist = Math.hypot(dx, dy), near = dist < 110 ? 1 - dist / 110 : 0, push = near * 6;
        ctx.globalAlpha = Math.min(1, p.a * k + near * 0.35); ctx.fillStyle = `rgb(${p.col})`;
        ctx.beginPath(); ctx.arc(p.x + (dist ? (dx / dist) * push : 0), p.y + (dist ? (dy / dist) * push : 0), p.rad * wave * k * (1 + near * 1.1), 0, 6.283); ctx.fill();
      }
      ctx.globalAlpha = 1;
      if (!still) raf = requestAnimationFrame(frame);
    };
    const go = () => { build(); cancelAnimationFrame(raf); raf = requestAnimationFrame(frame); };
    if (img.complete) go(); else img.onload = go;
    const move = (e: PointerEvent) => { const r = art.getBoundingClientRect(); px = e.clientX - r.left; py = e.clientY - r.top; if (still) requestAnimationFrame(frame); };
    const leave = () => { px = py = -999; if (still) requestAnimationFrame(frame); };
    const ro = new ResizeObserver(go); ro.observe(art);
    art.addEventListener('pointermove', move); art.addEventListener('pointerleave', leave);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); art.removeEventListener('pointermove', move); art.removeEventListener('pointerleave', leave); };
  }, [still]);
  return (
    <div ref={box} className="sz-art" aria-hidden>
      <canvas ref={cv} />
    </div>
  );
}
