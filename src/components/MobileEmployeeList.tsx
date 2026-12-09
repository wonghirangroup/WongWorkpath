import { ChevronRight } from 'lucide-react';
import { Employee } from '../types';
import { getAvatarColor } from '../lib/avatarColor';

// Phones (ผู้ใช้ 2569-12-09): the รายชื่อ table scrolled sideways — on a small screen each person is one
// row (photo · name · nickname/position) with "ดูรายละเอียด"; everything else lives in the profile.
export default function MobileEmployeeList({ employees, onView }: { employees: Employee[]; onView: (e: Employee) => void }) {
  return (
    <ul className="md:hidden bg-white rounded-2xl border border-slate-100 shadow-[0px_2px_7px_-1px_rgba(0,0,0,0.1)] divide-y divide-[#EDEEEF]">
      {employees.map((emp) => (
        <li key={emp.id} className="flex items-center gap-3 px-3.5 py-3">
          {emp.avatar ? (
            <img src={emp.avatar} alt="" className="w-9 h-9 rounded-full object-cover shrink-0 bg-slate-50 border border-slate-100" />
          ) : (
            <div className="w-9 h-9 rounded-full flex items-center justify-center text-white font-bold text-xs shrink-0" style={{ backgroundColor: getAvatarColor(emp.name) }}>
              {emp.name.trim().charAt(0).toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-[13.5px] font-bold text-ink truncate">{emp.name}</p>
            <p className="text-[12px] text-[#6F6F6F] truncate">{[emp.nickname, emp.role].filter(Boolean).join(' · ') || '—'}</p>
          </div>
          <button type="button" onClick={() => onView(emp)}
            className="shrink-0 inline-flex items-center gap-0.5 h-8 pl-2.5 pr-1.5 rounded-lg border border-line-2 bg-white text-[12px] font-semibold text-ink-2 hover:text-ink hover:bg-soft cursor-pointer">
            ดูรายละเอียด <ChevronRight size={14} />
          </button>
        </li>
      ))}
    </ul>
  );
}
