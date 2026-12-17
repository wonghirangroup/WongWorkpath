import { AlertTriangle, CalendarDays, Eye, Folder, Layers, UserRound } from 'lucide-react';
import { Employee } from '../../types';
import { ProjectRow } from './types';
import { STATUS_DOT, STATUS_LABEL, STATUS_PILL, STATUS_ICON } from './statusMeta';
import { isProjectOverdue } from './ProjectOverview';
import { displayName } from '../../lib/people';
import EmployeeAvatar from '../EmployeeAvatar';
import { CompanyTags } from '../ui/CompanyTags';
import RedCount from '../ui/RedCount';
import { usePendingTasks } from '../../lib/usePendingWork';
import Tooltip from '../Tooltip';

const OVERDUE_RING = '#F97316';

// Progress ring — reads at a glance across a grid. Fill follows the status color (orange when late);
// at 0% only the light track shows.
function ProgressRing({ progress, color }: { progress: number | null; color: string }) {
  const size = 72;
  const stroke = 7;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = progress === null ? 0 : Math.max(0, Math.min(100, progress));
  const offset = circumference * (1 - clamped / 100);

  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={radius} stroke="#EEF0F3" strokeWidth={stroke} fill="none" />
        {clamped > 0 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            stroke={clamped === 100 ? '#0F9D58' : color}
            strokeWidth={stroke}
            fill="none"
            strokeDasharray={circumference}
            strokeDashoffset={offset}
            strokeLinecap="round"
            className="sz-ring"
            style={{ transition: 'stroke-dashoffset 0.4s ease', '--c': circumference } as React.CSSProperties}
          />
        )}
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">
        <span className={`font-bold tabular-nums ${progress === null ? 'text-xs text-[#6F6F6F]' : 'text-sm text-[#272220]'}`}>
          {progress === null ? '—' : `${clamped}%`}
        </span>
      </div>
    </div>
  );
}

function Field({ icon: Icon, label, value, valueClassName = 'text-[#272220]' }: { icon: typeof CalendarDays; label: string; value: string; valueClassName?: string }) {
  return (
    <div className="grid grid-cols-[16px_4.5rem_8px_minmax(0,1fr)] items-center gap-x-1.5 text-xs">
      <Icon size={14} className="text-[#6F6F6F]" />
      <span className="text-[#515151] whitespace-nowrap">{label}</span>
      <span className="text-[#6F6F6F]">:</span>
      <span className={`font-medium truncate ${valueClassName}`}>{value}</span>
    </div>
  );
}

interface ProjectCardProps {
  row: ProjectRow;
  employees: Employee[];
  // Tasks of this project: finished / all — shown as "ขั้นตอน".
  steps: { done: number; total: number };
  onViewDetail: () => void;
}

export default function ProjectCard({ row, employees, steps, onViewDetail }: ProjectCardProps) {
  const pendingN = usePendingTasks().byProject.get(row.id) ?? 0; // red งานค้าง (ผู้ใช้ 2569-12-15)
  const overdue = isProjectOverdue(row);
  const pill = STATUS_PILL[row.status];
  const StatusIcon = STATUS_ICON[row.status];

  const byId = (id: string) => employees.find((e) => e.id === id);
  const owners = row.ownerEmployeeIds.map(byId).filter((e): e is Employee => Boolean(e));
  // Team = owners first, then members (no duplicates) — the avatar stack at the bottom.
  const teamIds = [...new Set([...row.ownerEmployeeIds, ...(row.memberEmployeeIds ?? [])])];
  const team = teamIds.map(byId).filter((e): e is Employee => Boolean(e));
  const shown = team.slice(0, 2);
  const extra = team.length - shown.length;
  const ownerLabel = owners.length === 0 ? 'ยังไม่มี' : `คุณ${displayName(owners[0])}${owners.length > 1 ? ` +${owners.length - 1}` : ''}`;

  // Whole-card click opens the project; the "ดูรายละเอียด" button stays the keyboard path in.
  return (
    <div
      onClick={onViewDetail}
      className="relative bg-white rounded-2xl border border-slate-100 shadow-[0px_2px_7px_-1px_rgba(0,0,0,0.08)] px-4 pt-4 pb-3.5 flex flex-col gap-3 hover:-translate-y-0.5 hover:shadow-[0px_10px_22px_-10px_rgba(0,0,0,0.22)] transition-[translate,box-shadow] duration-200 cursor-pointer"
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-[11px] text-[#515151]">
            <Folder size={14} className="text-[#0066FF] shrink-0" />
            <span className="truncate">{row.code}</span>
          </p>
          <CompanyTags ids={row.companyIds} className="mt-1.5" />
          <h3 className="flex items-center gap-1.5 text-[17px] font-bold text-[#272220] mt-1 leading-tight"><span className="truncate">{row.title}</span><RedCount n={pendingN} label={`งานค้างของคุณ ${pendingN} งาน`} className="shrink-0" /></h3>
        </div>
        {overdue ? (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap shrink-0 bg-[#FEE2E2] text-[#DC2626]">
            <AlertTriangle size={11} strokeWidth={2.2} />
            เกินกำหนด
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap shrink-0" style={{ backgroundColor: pill.bg, color: pill.text }}>
            <StatusIcon size={11} strokeWidth={2} />
            {STATUS_LABEL[row.status]}
          </span>
        )}
      </div>

      <div className="flex items-center gap-4 border-t border-slate-100 pt-3">
        <ProgressRing progress={row.progress} color={overdue ? OVERDUE_RING : STATUS_DOT[row.status]} />
        <div className="flex-1 min-w-0 space-y-2">
          <Field icon={CalendarDays} label="กำหนดเสร็จ" value={row.endDate ?? 'ยังไม่กำหนด'} valueClassName={overdue ? 'text-[#DC2626]' : 'text-[#272220]'} />
          <Field icon={UserRound} label="ผู้รับผิดชอบ" value={ownerLabel} />
          <Field
            icon={Layers}
            label="งานเสร็จ"
            value={(row.taskTotalCount ?? steps.total) === 0 ? 'ยังไม่มีงาน' : `${row.taskDoneCount ?? steps.done} / ${row.taskTotalCount ?? steps.total} งาน`}
          />
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
        {team.length > 0 ? (
          <Tooltip content={team.map((e) => displayName(e)).join(', ')}>
            <span className="flex items-center -space-x-1.5">
              {shown.map((e) => (
                <span key={e.id} className="rounded-full ring-2 ring-white">
                  {e.avatar ? <img src={e.avatar} alt="" className="w-7 h-7 rounded-full object-cover" /> : <EmployeeAvatar name={e.name} sizePx={28} />}
                </span>
              ))}
              {extra > 0 && (
                <span className="w-7 h-7 rounded-full bg-slate-100 text-[#515151] text-[11px] font-bold flex items-center justify-center ring-2 ring-white">+{extra}</span>
              )}
            </span>
          </Tooltip>
        ) : (
          <span className="text-xs text-[#6F6F6F]">ยังไม่มีผู้รับผิดชอบ</span>
        )}
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onViewDetail(); }}
          className="inline-flex items-center gap-1.5 h-8 border border-slate-200 text-xs font-medium text-[#6F6F6F] hover:text-[#272220] hover:border-slate-300 hover:bg-slate-50 rounded-lg px-3 cursor-pointer transition-colors shrink-0"
        >
          <Eye size={14} />
          ดูรายละเอียด
        </button>
      </div>
    </div>
  );
}
