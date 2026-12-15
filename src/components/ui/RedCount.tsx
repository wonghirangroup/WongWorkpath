// The red "งานค้าง" number — same look as the sidebar badge (ผู้ใช้ 2569-12-15). Renders nothing at 0.
export default function RedCount({ n, className = '', label }: { n: number; className?: string; label?: string }) {
  if (n <= 0) return null;
  return (
    <span aria-label={label ?? `ค้าง ${n}`} title={label ?? `ค้าง ${n}`}
      className={`inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-[#E5484D] text-white text-[11px] leading-none font-semibold tabular-nums ${className}`}>
      {n}
    </span>
  );
}
