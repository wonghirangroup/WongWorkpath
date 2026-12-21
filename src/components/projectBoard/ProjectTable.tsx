import { isProjectDelegate } from '../../lib/ownership';
import { ChevronRight, SlidersHorizontal, Trash2 } from 'lucide-react';
import { useState } from 'react';
import ProjectSettingsModal from './ProjectSettingsModal';
import { useAppData } from '../../context/AppDataContext';
import { Employee } from '../../types';
import { ProjectRow } from './types';
import { STATUS_DOT, STATUS_LABEL, STATUS_PILL } from './statusMeta';
import Tooltip from '../Tooltip';
import PeopleCell from './PeopleCell';
import { isProjectOverdue } from './ProjectOverview';
import { CompanyTags } from '../ui/CompanyTags';
import RedCount from '../ui/RedCount';
import { usePendingTasks } from '../../lib/usePendingWork';
import TemplateBadge from './TemplateBadge';

interface ProjectTableProps {
  rows: ProjectRow[];
  employees: Employee[];
  onViewDetail: (row: ProjectRow) => void;
  // Only admin/superadmin/executive accounts can delete a project — canDelete gates whether the
  // delete icon renders at all (a plain employee sees no icon there, not just a disabled one).
  canDelete: boolean;
  onDelete: (row: ProjectRow) => void;
}

/** plain = no pill background, just the dot + coloured word (the desktop projects table, ผู้ใช้ 14 ธ.ค. 2569). */
export function StatusPill({ status, late, plain = false }: { status: string; late?: boolean; plain?: boolean }) {
  const pill = late ? { bg: '#FBEFF1', text: '#9E3A4B' } : STATUS_PILL[status];
  return (
    <span className={`inline-flex items-center gap-1.5 ${plain ? '' : 'px-2.5 py-0.5 '}rounded-full text-[12px] font-medium whitespace-nowrap`} style={{ backgroundColor: plain ? undefined : pill.bg, color: pill.text }}>
      <i className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: late ? '#E0566F' : STATUS_DOT[status] }} />
      {late ? 'เลยกำหนด' : STATUS_LABEL[status]}
    </span>
  );
}

// SYNCZAG mockup (2569-11-26): the whole row opens the project — no "ดูรายละเอียด" column.
// Rendered bare: ProjectBoard wraps it in the same card as the tabs and toolbar.
export default function ProjectTable({ rows, employees, onViewDetail, canDelete, onDelete }: ProjectTableProps) {
  const pending = usePendingTasks().byProject; // red งานค้าง per project (ผู้ใช้ 2569-12-15)
  // ตั้งค่าโครงการ (ผู้บริหาร) — the gear beside the delete button.
  const { currentUser } = useAppData();
  const isExec = currentUser?.accountType === 'executive';
  // ผู้แทนผู้บริหาร (sql/068) gets the settings gear on their projects too — read-only unless they hold 'edit'.
  // ตั้งค่าโครงการ: executives, the project's ผู้แทน, and its main owners (ผู้ตรวจงาน only).
  const canSettings = (r: ProjectRow) => isExec || isProjectDelegate(r, currentUser?.id) || (!!currentUser?.id && r.ownerEmployeeIds.includes(currentUser.id));
  // The person who created a project may delete it too while still its ผู้รับผิดชอบหลัก (ผู้ใช้ 21 ธ.ค. 2569), besides admin / ผู้บริหาร.
  const canDel = (r: ProjectRow) => canDelete || (!!currentUser?.id && r.createdByEmployeeId === currentUser.id && (r.ownerEmployeeIds.length === 0 || r.ownerEmployeeIds.includes(currentUser.id)));
  const actionCol = rows.some(canDel) || rows.some(canSettings);
  const [settingsFor, setSettingsFor] = useState<ProjectRow | null>(null);
  return (
    <>
      {settingsFor && <ProjectSettingsModal project={rows.find((r) => r.id === settingsFor.id) ?? settingsFor} onClose={() => setSettingsFor(null)} />}
      {/* Phone: code + name + status as tappable rows. */}
      <ul className="md:hidden divide-y divide-line">
        {rows.map((row) => (
          <li key={row.id}>
            <button type="button" onClick={() => onViewDetail(row)} className="w-full text-left px-4 py-3 flex items-center gap-3 active:bg-soft cursor-pointer">
              <span className="min-w-0 flex-1">
                <span className="block text-[11px] text-ink-3 tabular-nums">{row.code}</span>
                <span className="flex items-center gap-1.5 min-w-0"><span className="text-sm font-semibold text-ink truncate">{row.title}</span><RedCount n={pending.get(row.id) ?? 0} label={`งานค้างของคุณ ${pending.get(row.id)} งาน`} className="shrink-0" /></span>
                <span className="mt-1 flex flex-wrap items-center gap-1"><StatusPill status={row.status} late={isProjectOverdue(row)} /><CompanyTags ids={row.companyIds} /></span>
              </span>
              <ChevronRight size={16} className="text-ink-3 shrink-0" />
            </button>
          </li>
        ))}
      </ul>
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full table-fixed text-sm border-collapse min-w-[980px]">
          <colgroup>
            <col className="w-[10%]" />
            <col className="w-[17%]" />
            <col className="w-[16%]" />
            <col className="w-[10%]" />
            <col className="w-[13%]" />
            <col className="w-[11%]" />
            <col className="w-[11%]" />
            <col className="w-[9%]" />
            {actionCol && <col className={isExec || !canDelete ? "w-[84px]" : "w-[4%]"} />}
          </colgroup>
          <thead>
            <tr className="text-left text-[12px] font-medium text-ink-3 bg-soft border-y border-line whitespace-nowrap">
              <th className="pl-5 pr-3 py-2.5 font-medium">รหัส</th>
              <th className="px-3 py-2.5 font-medium text-center">ชื่อโครงการ</th>
              <th className="px-3 py-2.5 font-medium text-center">บริษัท</th>
              <th className="px-3 py-2.5 font-medium text-center">รูปแบบงาน</th>
              <th className="px-3 py-2.5 font-medium">ผู้รับผิดชอบ</th>
              <th className="px-3 py-2.5 font-medium text-center">สถานะ</th>
              <th className="px-3 py-2.5 font-medium text-center">ความคืบหน้า</th>
              <th className="px-3 py-2.5 font-medium text-center">กำหนดส่ง</th>
              {actionCol && <th aria-label="จัดการ" />}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const overdue = isProjectOverdue(row);
              const owners = row.ownerEmployeeIds.map((id) => employees.find((e) => e.id === id)).filter((e): e is Employee => Boolean(e));
              return (
                <tr
                  key={row.id}
                  onClick={() => onViewDetail(row)}
                  onKeyDown={(e) => { if (e.key === 'Enter') onViewDetail(row); }}
                  tabIndex={0}
                  className="group border-b border-line last:border-b-0 hover:bg-soft cursor-pointer transition-colors focus-visible:outline-none focus-visible:bg-soft"
                >
                  <td className="pl-5 pr-3 py-3.5 text-[12px] text-ink-3 whitespace-nowrap tabular-nums">{row.code}</td>
                  <td className="px-3 py-3.5 text-center">
                    <Tooltip content={row.description || undefined}>
                      <span className="inline-flex items-center justify-center gap-1.5 max-w-full"><span className="truncate text-[13px] font-semibold text-ink group-hover:text-brand-ink">{row.title}</span><RedCount n={pending.get(row.id) ?? 0} label={`งานค้างของคุณ ${pending.get(row.id)} งาน`} className="shrink-0" /></span>
                    </Tooltip>
                    {row.department && <span className="block text-[12px] text-ink-3 truncate">{row.department}</span>}
                  </td>
                  {/* บริษัท: own column, label centred (ผู้ใช้ 14 ธ.ค. 2569) */}
                  <td className="px-3 py-3.5 text-center">
                    {row.companyIds?.length ? <CompanyTags ids={row.companyIds} plain className="justify-center max-w-full" /> : <span className="text-ink-3">—</span>}
                  </td>
                  <td className="px-3 py-3.5 text-center"><TemplateBadge projectId={row.id} /></td>
                  <td className="px-3 py-3.5 whitespace-nowrap"><PeopleCell people={owners} size={28} /></td>
                  <td className="px-3 py-3.5 text-center"><StatusPill status={row.status} late={overdue} plain /></td>
                  <td className="px-3 py-3.5 text-center">
                    {row.progress === null || row.taskTotalCount === 0 ? (
                      <span className="text-ink-3" title="ยังไม่มีงาน">—</span>
                    ) : (
                      <div
                        className="inline-flex items-center justify-center gap-2"
                        title={row.taskTotalCount !== undefined ? `เสร็จแล้ว ${row.taskDoneCount ?? 0} จาก ${row.taskTotalCount} งาน` : undefined}
                      >
                        <div className="w-16 h-1.5 rounded-full bg-soft-2 overflow-hidden shrink-0" aria-hidden>
                          <div
                            className="h-full rounded-full transition-[width] duration-500"
                            style={{
                              width: `${row.progress}%`,
                              backgroundColor: row.progress === 100 ? '#0F9D58' : overdue ? '#E0566F' : '#0041B8',
                            }}
                          />
                        </div>
                        <span className={`text-[12px] font-semibold tabular-nums min-w-[30px] text-left ${row.progress === 100 ? 'text-[#0F9D58]' : overdue ? 'text-[#B42318]' : 'text-ink'}`}>
                          {row.progress}%
                        </span>
                      </div>
                    )}
                  </td>
                  <td className={`px-3 py-3.5 whitespace-nowrap text-center text-[12.5px] ${overdue ? 'font-semibold text-[#B42318]' : 'text-ink-2'}`}>{row.endDate ?? 'ยังไม่กำหนด'}</td>
                  {actionCol && (
                    <td className="pr-3 py-3.5 text-center whitespace-nowrap">
                      {canSettings(row) && (
                        <Tooltip content="ตั้งค่าโครงการ">
                          <button type="button" onClick={(e) => { e.stopPropagation(); setSettingsFor(row); }} aria-label={`ตั้งค่าโครงการ ${row.title}`}
                            className={`w-8 h-8 rounded-lg inline-flex items-center justify-center text-ink-3 hover:text-ink hover:bg-soft cursor-pointer transition`}>
                            {/* Always shown, not on hover (ผู้ใช้ 2569-12-09) — nobody found it behind a hover. */}
                            <SlidersHorizontal size={15} />
                          </button>
                        </Tooltip>
                      )}
                      {canDel(row) && <Tooltip content="ลบโครงการ">
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); onDelete(row); }}
                          aria-label={`ลบโครงการ ${row.title}`}
                          className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-ink-3 hover:text-red-600 hover:bg-red-50 cursor-pointer transition"
                        >
                          <Trash2 size={15} />
                        </button>
                      </Tooltip>}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
