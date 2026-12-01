import { AlertTriangle, CheckCircle2, Clock, Folder, Layers, Loader, PauseCircle, type LucideIcon } from 'lucide-react';
import { ProjectRow } from './types';
import { STATUS_DESCRIPTION, STATUS_LABEL } from './statusMeta';
import Tooltip from '../Tooltip';

// The six numbers the redesign puts up front. "เกินกำหนด" is derived (end date passed, still open),
// not a stored status — same rule as the dashboard's "เสี่ยงล่าช้า".
export type OverviewKey = 'all' | 'in_progress' | 'pending_review' | 'completed' | 'overdue' | 'draft';

export function isProjectOverdue(p: ProjectRow): boolean {
  return p.daysUntilDue !== undefined && p.daysUntilDue < 0 && p.status !== 'completed' && p.status !== 'cancelled';
}

export function matchesOverview(p: ProjectRow, key: OverviewKey): boolean {
  if (key === 'all') return true;
  if (key === 'overdue') return isProjectOverdue(p);
  return p.status === key;
}

export const OVERVIEW_ITEMS: { key: OverviewKey; label: string; icon: LucideIcon; color: string; tint: string; hint?: string }[] = [
  { key: 'all', label: 'โครงการทั้งหมด', icon: Folder, color: '#0041B8', tint: '#E8F1FF' },
  { key: 'in_progress', label: STATUS_LABEL.in_progress, icon: Loader, color: '#1D4ED8', tint: '#EFF6FF', hint: STATUS_DESCRIPTION.in_progress },
  { key: 'pending_review', label: STATUS_LABEL.pending_review, icon: Clock, color: '#B45309', tint: '#FFF7E6', hint: STATUS_DESCRIPTION.pending_review },
  { key: 'completed', label: STATUS_LABEL.completed, icon: CheckCircle2, color: '#15803D', tint: '#F0FDF4', hint: STATUS_DESCRIPTION.completed },
  { key: 'overdue', label: 'เกินกำหนด', icon: AlertTriangle, color: '#DC2626', tint: '#FEF2F2', hint: 'เลยวันสิ้นสุดแล้ว แต่ยังไม่เสร็จสิ้น/ยกเลิก' },
  { key: 'draft', label: STATUS_LABEL.draft, icon: PauseCircle, color: '#475569', tint: '#F1F5F9', hint: STATUS_DESCRIPTION.draft },
];

// Count summary only — not clickable. Filtering is done with the status tabs right below it, so
// there's exactly one place that changes what the table shows. Hovering a tile still explains
// what the status means.
export default function ProjectOverview({ counts }: { counts: Record<OverviewKey, number> }) {
  return (
    <section className="bg-white rounded-2xl border border-slate-100 shadow-[0px_2px_7px_-1px_rgba(0,0,0,0.1)] p-5">
      <h2 className="flex items-center gap-2 text-lg font-bold text-[#272220] mb-4">
        <Layers size={22} className="text-[#0066FF]" />
        ภาพรวมโครงการ
      </h2>
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
        {OVERVIEW_ITEMS.map(({ key, label, icon: Icon, color, tint, hint }) => (
          <Tooltip key={key} content={hint}>
            <div className="flex items-center gap-3 p-3.5 rounded-2xl" style={{ backgroundColor: tint }}>
              <span className="w-11 h-11 rounded-full bg-white/80 flex items-center justify-center shrink-0" style={{ color }}>
                <Icon size={24} aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="block text-sm text-[#272220] truncate">{label}</span>
                <span className="block text-2xl font-bold text-[#272220] tabular-nums leading-tight">{counts[key]}</span>
              </span>
            </div>
          </Tooltip>
        ))}
      </div>
    </section>
  );
}
