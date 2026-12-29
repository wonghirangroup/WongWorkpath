import type { ProjectPriority } from './types';

// ความเร่งด่วน — three levels (ต่ำ / กลาง / สูง) on top of the existing 1–5 number the server
// stores for projects and tasks (1 = most important). Picking writes สูง = 1, กลาง = 3, ต่ำ = 5;
// older 2 / 4 values still read as สูง / ต่ำ, so nothing needs migrating.

export type PriorityLevel = 'low' | 'medium' | 'high';
export const PRIORITY_LEVELS: { key: PriorityLevel; value: ProjectPriority; label: string; desc: string; bars: number; color: string; tint: string }[] = [
  { key: 'low', value: 5, label: 'ต่ำ', desc: 'ไม่เร่งด่วน ทำในภายหลังได้', bars: 1, color: '#64748B', tint: '#F1F5F9' },
  { key: 'medium', value: 3, label: 'กลาง', desc: 'สำคัญตามแผน ควรดำเนินการ', bars: 2, color: '#0066FF', tint: '#E8F1FF' },
  { key: 'high', value: 1, label: 'สูง', desc: 'เร่งด่วน ต้องดำเนินการก่อน', bars: 3, color: '#EA580C', tint: '#FFEDD5' },
];

export function priorityLevel(value: number | null | undefined) {
  if (!value) return null;
  return PRIORITY_LEVELS.find((l) => l.key === (value <= 2 ? 'high' : value === 3 ? 'medium' : 'low')) ?? null;
}

// Three rising bars, the first `filled` of them coloured.
export function SignalBars({ filled, color, size = 'md' }: { filled: number; color: string; size?: 'sm' | 'md' }) {
  const heights = size === 'sm' ? [5, 8, 11] : [7, 11, 15];
  return (
    <span className="inline-flex items-end gap-0.5 shrink-0" aria-hidden>
      {heights.map((h, i) => (
        <span key={i} className={`${size === 'sm' ? 'w-1' : 'w-1.5'} rounded-sm`} style={{ height: h, backgroundColor: i < filled ? color : '#E2E8F0' }} />
      ))}
    </span>
  );
}

// Read-only pill for showing a project's/task's priority.
export function PriorityBadge({ value, emptyText = 'ยังไม่มี' }: { value: number | null | undefined; emptyText?: string }) {
  const level = priorityLevel(value);
  if (!level) return <span className="text-sm font-normal text-[#6F6F6F]">{emptyText}</span>;
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap" style={{ backgroundColor: level.tint, color: level.key === 'low' ? '#475569' : level.key === 'high' ? '#C2410C' : '#0041B8' }}>
      <SignalBars filled={level.bars} color={level.color} size="sm" /> {level.label}
    </span>
  );
}

interface PriorityPickerProps {
  value: number | null;
  onChange: (value: ProjectPriority | null) => void; // clicking the selected one again clears it
  hint?: string; // kept for callers; no longer shown (mockup: labels only)
  label?: string;
  optional?: boolean;
}

// ความเร่งด่วน (SYNCZAG mockup 2569-11-26): a small ต่ำ / กลาง / สูง segmented control — no explanation lines.
export default function PriorityPicker({ value, onChange, label = 'ความเร่งด่วน', optional }: PriorityPickerProps) {
  const current = priorityLevel(value);
  return (
    <div>
      <span className="block text-[#272220] font-bold text-[11px] mb-1.5">{label}{optional && <span className="font-normal text-[#6F6F6F]"> (ไม่บังคับ)</span>}</span>
      <div role="radiogroup" aria-label={label} className="grid grid-cols-3 gap-1.5 max-w-[320px]">
        {PRIORITY_LEVELS.map((l) => {
          const selected = current?.key === l.key;
          return (
            <button
              key={l.key}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(selected ? null : l.value)}
              className={`h-9 inline-flex items-center justify-center gap-1.5 rounded-[10px] border text-[13px] cursor-pointer transition-colors ${selected ? 'border-brand bg-brand-soft text-brand-ink font-semibold shadow-[inset_0_0_0_1px_var(--color-brand)]' : 'border-line-2 bg-white text-ink-2 hover:bg-soft'}`}
            >
              <SignalBars filled={l.bars} color={l.key === 'low' ? '#94A3B8' : l.color} size="sm" />
              {l.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
