import { useMemo } from 'react';
import { Crown, Eye, Pencil, Trash2 } from 'lucide-react';
import { Employee } from '../types';
import { ACCOUNT_TYPE_LABELS } from '../lib/permissions';
import { useAppData } from '../context/AppDataContext';
import EmployeeAvatar from './EmployeeAvatar';
import Tooltip from './Tooltip';

// Account-level badge next to a name — only elevated accounts get one (crown); a regular employee needs no label.
export function AccountBadge({ employee }: { employee: Employee }) {
  if (employee.accountType === 'employee') return null;
  return (
    <span className="shrink-0 inline-flex items-center gap-1 font-semibold px-2 py-0.5 rounded-full leading-none text-[11px] text-brand-ink bg-brand-soft">
      <Crown size={9} className="fill-current" />
      {ACCOUNT_TYPE_LABELS[employee.accountType]}
    </span>
  );
}

interface EmployeeCardProps {
  employee: Employee;
  onView: () => void;
  // Admin page only — appear on hover so the card reads clean at rest.
  onEdit?: () => void;
  onDelete?: () => void;
  marked?: boolean;
  onMark?: () => void;
}

// พนักงาน card (mockup 2569-11-25, "ลดตัวหนังสือ"): avatar · name · role, then what they're on right now
// ("● กำลังทำ: งาน" or "ว่าง") and a workload bar. Email/phone live in the detail popup.
export default function EmployeeCard({ employee: emp, onView, onEdit, onDelete, marked, onMark }: EmployeeCardProps) {
  const { projectTasks } = useAppData();
  const label = emp.nickname || emp.name;
  const off = emp.isActive === false;
  const { open, now } = useMemo(() => {
    const mine = projectTasks.filter((t) => t.status !== 'done' && t.assigneeEmployeeIds.includes(emp.id));
    return { open: mine.length, now: mine.find((t) => t.status === 'in_progress') ?? mine.find((t) => t.status === 'review') };
  }, [projectTasks, emp.id]);
  const loadColor = open >= 4 ? '#E0566F' : open >= 3 ? '#E59A1A' : '#00A99D';
  const iconBtn = 'p-1.5 rounded-lg text-ink-3 hover:text-ink hover:bg-soft cursor-pointer';
  return (
    <div
      data-markable-id={emp.id}
      onClick={() => (onMark ? onMark() : onView())}
      onDoubleClick={onView}
      className={`group relative border border-line shadow-card p-4 rounded-2xl cursor-pointer transition-[box-shadow,transform,border-color] duration-200 hover:-translate-y-0.5 hover:border-brand/40 ${off ? 'bg-soft' : 'bg-white'} ${marked ? 'ring-2 ring-brand/60' : ''}`}
    >
      <div className="flex items-center gap-3">
        {emp.avatar ? <img src={emp.avatar} alt="" className="w-11 h-11 rounded-full object-cover shrink-0" /> : <EmployeeAvatar name={emp.name} sizePx={44} />}
        <div className="min-w-0 flex-1 pr-7">
          <div className="flex items-center gap-1.5 min-w-0">
            <Tooltip content={emp.nickname && emp.nickname !== emp.name ? emp.name : undefined}>
              <h4 className="text-[15px] font-semibold text-ink truncate min-w-0">{label}</h4>
            </Tooltip>
            {off ? <span className="shrink-0 font-semibold px-2 py-0.5 rounded-full leading-none text-[11px] text-ink-2 bg-soft-2">ปิดใช้งาน</span> : <AccountBadge employee={emp} />}
          </div>
          <p className="text-[12.5px] text-ink-3 truncate">{emp.role || '—'}</p>
        </div>
        <div className="absolute top-3 right-3 flex items-center rounded-lg group-hover:bg-white">
          {onEdit && (
            <Tooltip content="แก้ไข">
              <button type="button" onClick={(e) => { e.stopPropagation(); onEdit(); }} aria-label={`แก้ไข ${label}`} className={`${iconBtn} opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity`}><Pencil size={15} /></button>
            </Tooltip>
          )}
          {onDelete && (
            <Tooltip content={off ? 'เปิดใช้งาน / ลบ' : 'นำออกจากระบบ'}>
              <button type="button" onClick={(e) => { e.stopPropagation(); onDelete(); }} aria-label={`ลบ ${label}`} className={`${iconBtn} hover:!text-[#B42318] hover:!bg-[#FDF2F3] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity`}><Trash2 size={15} /></button>
            </Tooltip>
          )}
          <Tooltip content="ดูรายละเอียด">
            <button type="button" onClick={(e) => { e.stopPropagation(); onView(); }} aria-label={`ดูรายละเอียด ${label}`} className={iconBtn}><Eye size={16} /></button>
          </Tooltip>
        </div>
      </div>

      <p className="mt-3 flex items-center gap-1.5 min-w-0 text-[13px]">
        <i className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: now ? '#3D74E0' : '#A3B0C4' }} />
        {now ? <span className="truncate text-ink"><span className="text-ink-3">กำลังทำ:</span> {now.title}</span> : <span className="text-ink-3">ว่าง</span>}
      </p>
      <div className="mt-2 flex items-center gap-2">
        <span className="flex-1 h-[5px] rounded-full bg-soft-2 overflow-hidden"><span className="block h-full rounded-full" style={{ width: `${Math.min(100, open * 20)}%`, backgroundColor: loadColor }} /></span>
        <small className="text-[11.5px] text-ink-3 tabular-nums">งานค้าง {open}</small>
      </div>
    </div>
  );
}
