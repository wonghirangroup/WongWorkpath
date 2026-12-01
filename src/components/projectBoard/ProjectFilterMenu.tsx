import { createPortal } from 'react-dom';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowUpDown, Filter, Tag, X } from 'lucide-react';
import { CustomProjectStatus } from './types';
import { STATUS_LABEL } from './statusMeta';

export type SortBy = 'newest' | 'oldest' | 'near_deadline' | 'progress' | 'name';

export const SORT_OPTIONS: { value: SortBy; label: string }[] = [
  { value: 'newest', label: 'ใหม่ไปเก่า' },
  { value: 'oldest', label: 'เก่าไปใหม่' },
  { value: 'near_deadline', label: 'ใกล้ครบกำหนด' },
  { value: 'progress', label: 'ความคืบหน้า' },
  { value: 'name', label: 'ชื่อ (ก-ฮ)' },
];

// Statuses that don't get their own tab in the redesign's tab row — reachable from here instead.
export const OTHER_FILTERS: { value: string; label: string }[] = [
  { value: 'near_deadline', label: 'ใกล้ครบกำหนด (≤ 2 วัน)' },
  { value: 'on_hold', label: STATUS_LABEL.on_hold },
  { value: 'cancelled', label: STATUS_LABEL.cancelled },
  { value: 'idea', label: STATUS_LABEL.idea },
];

interface ProjectFilterMenuProps {
  sortBy: SortBy;
  onSortChange: (v: SortBy) => void;
  filter: string;
  onFilterChange: (v: string) => void;
  otherCounts: Record<string, number>;
  // Statuses created earlier stay filterable here; creating/deleting them is no longer offered.
  customStatuses: CustomProjectStatus[];
}

const DEFAULTS = { sortBy: 'newest' as SortBy, filter: 'all' };

const chip = (active: boolean) =>
  `inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-[13px] font-semibold cursor-pointer border transition-colors whitespace-nowrap ${
    active ? 'bg-[#E8F1FF] border-[#0066FF] text-[#0041B8]' : 'bg-white border-slate-200 text-[#272220] hover:bg-slate-50'
  }`;

function Row({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="rounded-xl bg-[#F8FAFC] border border-slate-100 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center gap-2.5">
      <div className="flex items-center gap-2 sm:w-28 shrink-0 sm:border-r sm:border-slate-200 sm:self-stretch">
        <span className="text-[#515151] shrink-0">{icon}</span>
        <span className="text-sm font-bold text-[#272220]">{label}</span>
      </div>
      <div className="flex flex-wrap gap-1.5 min-w-0">{children}</div>
    </div>
  );
}

// "ตัวกรองและการจัดเรียง": sort order and the less common status filters (table/card view lives next to the tabs).
// Choices are a draft until "นำไปใช้" — closing (X / Esc / outside click) discards them.
export default function ProjectFilterMenu(props: ProjectFilterMenuProps) {
  const { sortBy, onSortChange, filter, onFilterChange, otherCounts, customStatuses } = props;
  const [isOpen, setIsOpen] = useState(false);
  const [draft, setDraft] = useState({ sortBy, filter });
  const ref = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  // Drawn on top of the page (portal) so the list card's overflow can't clip it — anchored under the button.
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  const otherFilters = [...OTHER_FILTERS, ...customStatuses.map((s) => ({ value: s.id, label: s.label }))];
  const otherActive = otherFilters.some((f) => f.value === filter);
  // Dot = something is hiding or reordering projects.
  const isCustomised = sortBy !== DEFAULTS.sortBy || otherActive;

  const open = () => {
    setDraft({ sortBy, filter });
    const r = ref.current?.getBoundingClientRect();
    if (r) setPos({ top: r.bottom + 8, left: Math.max(16, Math.min(r.left, window.innerWidth - Math.min(704, window.innerWidth - 32) - 16)) });
    setIsOpen(true);
  };

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || popRef.current?.contains(t)) return;
      setIsOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKey);
    const close = () => setIsOpen(false);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('resize', close);
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [isOpen]);

  const apply = () => {
    if (draft.sortBy !== sortBy) onSortChange(draft.sortBy);
    // Only the filters this menu owns: leave a tab filter (กำลังดำเนินการ, …) alone unless one was picked here.
    const draftOther = otherFilters.some((f) => f.value === draft.filter);
    if (draftOther && draft.filter !== filter) onFilterChange(draft.filter);
    else if (!draftOther && otherActive) onFilterChange('all');
    setIsOpen(false);
  };

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => (isOpen ? setIsOpen(false) : open())}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        className={`relative bg-white border hover:bg-slate-50 text-[#272220] text-[13px] font-semibold px-3.5 h-10 rounded-xl flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap transition-colors ${
          isOpen ? 'border-slate-300 shadow-sm' : 'border-slate-200'
        }`}
      >
        <Filter size={16} /> ตัวกรอง
        {isCustomised && <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-[#0066FF] ring-2 ring-[#F6F6F6]" aria-label="มีการตั้งค่าตัวกรอง" />}
      </button>

      {createPortal(<AnimatePresence>
        {isOpen && pos && (
          <motion.div
            ref={popRef}
            style={{ top: pos.top, left: pos.left }}
            role="dialog"
            aria-labelledby="project-filter-title"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16 }}
            className="fixed w-[min(44rem,calc(100vw-2rem))] bg-white border border-line rounded-2xl shadow-[0_18px_40px_-14px_rgba(11,27,54,0.25)] z-40"
          >
            <div className="flex items-center gap-3 px-4 pt-4 pb-3">
              <h2 id="project-filter-title" className="flex-1 min-w-0 text-[15px] font-bold text-ink leading-tight">ตัวกรองและการจัดเรียง</h2>
              <button type="button" onClick={() => setIsOpen(false)} aria-label="ปิด" className="w-8 h-8 rounded-lg flex items-center justify-center text-[#515151] hover:bg-slate-100 cursor-pointer shrink-0">
                <X size={18} />
              </button>
            </div>

            <div className="px-4 space-y-2">
              <Row icon={<ArrowUpDown size={16} />} label="เรียงตาม">
                {SORT_OPTIONS.map((o) => (
                  <button key={o.value} type="button" onClick={() => setDraft((d) => ({ ...d, sortBy: o.value }))} aria-pressed={draft.sortBy === o.value} className={chip(draft.sortBy === o.value)}>
                    {o.label}
                  </button>
                ))}
              </Row>

              <Row icon={<Tag size={16} />} label="สถานะเพิ่มเติม">
                {otherFilters.map((f) => {
                  const active = draft.filter === f.value;
                  return (
                    <button
                      key={f.value}
                      type="button"
                      onClick={() => setDraft((d) => ({ ...d, filter: active ? 'all' : f.value }))}
                      aria-pressed={active}
                      className={chip(active)}
                    >
                      {f.label}
                      <span className={`min-w-5 h-[18px] px-1.5 rounded-full text-[11px] flex items-center justify-center ${active ? 'bg-white text-[#0041B8]' : 'bg-slate-100 text-[#515151]'}`}>
                        {otherCounts[f.value] ?? 0}
                      </span>
                    </button>
                  );
                })}
              </Row>
            </div>

            <div className="flex items-center justify-between gap-3 px-4 py-3 mt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDraft({ ...DEFAULTS })}
                className="text-sm font-semibold text-[#6F6F6F] hover:text-[#272220] hover:underline underline-offset-2 cursor-pointer"
              >
                ล้างตัวกรอง
              </button>
              <button
                type="button"
                onClick={apply}
                className="bg-brand hover:bg-brand-hover text-white text-[13px] font-semibold px-5 h-9 rounded-[10px] cursor-pointer transition-colors"
              >
                นำไปใช้
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>, document.body)}
    </div>
  );
}
