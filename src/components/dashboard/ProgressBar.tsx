// Horizontal progress bar + right-aligned percentage — the dashboard's replacement for the old
// MiniProgressRing, so a column of projects reads as comparable lengths at a glance instead of a
// stack of small rings that each have to be read individually.
export default function ProgressBar({ progress, color }: { progress: number; color: string }) {
  const clamped = Math.max(0, Math.min(100, Math.round(progress)));
  return (
    <div className="flex items-center gap-2.5 min-w-0">
      <div
        className="flex-1 h-2 rounded-full bg-[#EDEEEF] overflow-hidden"
        role="progressbar"
        aria-valuenow={clamped}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div className="sz-grow h-full rounded-full transition-[width] duration-500" style={{ width: `${clamped}%`, backgroundColor: color }} />
      </div>
      <span className="w-9 shrink-0 text-right text-xs font-semibold text-[#272220] tabular-nums">{clamped}%</span>
    </div>
  );
}
