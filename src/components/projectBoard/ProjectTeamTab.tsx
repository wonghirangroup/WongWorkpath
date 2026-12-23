import { Fragment, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight, Calendar as CalendarIcon, ChevronDown, ChevronRight, Code2, Crown, Mail, Network, PenTool, Phone,
  Target, UserRound, Users2, X, Layers, Briefcase,
} from 'lucide-react';
import { Employee } from '../../types';
import { ProjectRow, ProjectTaskItem } from './types';
import { TASK_STATUS_COLOR, TASK_STATUS_LABEL, resolveTaskDisplayStatus } from './statusMeta';
import { displayName } from '../../lib/people';
import EmployeeAvatar from '../EmployeeAvatar';
import { useEscapeToClose } from '../../lib/useEscapeToClose';

// โครงการ → แท็บ "ทีม": ภาพรวมทีม (one card per person: role, หน้าที่ในโครงการ, ดูโปรไฟล์ /
// มอบหมายงาน), โครงสร้างทีม (owners above, members below) and งานที่รับผิดชอบ (task count per
// person, expandable to the tasks themselves).

const card = 'bg-white rounded-2xl border border-slate-100 shadow-[0px_2px_7px_-1px_rgba(0,0,0,0.08)]';
const ROLE_TINTS = ['#2563EB', '#16A34A', '#7C3AED', '#0E7490', '#DB2777', '#B45309'];
const roleTint = (role: string) => {
  let h = 0;
  for (const ch of role) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return ROLE_TINTS[h % ROLE_TINTS.length];
};
const roleIcon = (role: string) => {
  const r = role.toLowerCase();
  if (/ux|ui|design|ออกแบบ/.test(r)) return PenTool;
  if (/dev|program|engineer|code|โปรแกรม|พัฒนา/.test(r)) return Code2;
  if (/manager|pm|lead|หัวหน้า|ผู้จัดการ/.test(r)) return Briefcase;
  return Layers;
};

function Avatar({ e, size }: { e: Employee; size: number }) {
  return e.avatar
    ? <img src={e.avatar} alt="" className="rounded-full object-cover shrink-0" style={{ width: size, height: size }} />
    : <EmployeeAvatar name={e.name} sizePx={size} />;
}

function ProfileDialog({ person, onClose }: { person: Employee | null; onClose: () => void }) {
  useEscapeToClose(Boolean(person), onClose);
  if (!person) return null;
  const row = (Icon: typeof Mail, value?: string) => (
    <p className="flex items-center gap-2.5 text-sm text-[#272220]"><Icon size={16} className="text-[#6F6F6F] shrink-0" /> <span className="truncate">{value || '—'}</span></p>
  );
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/20 backdrop-blur-sm" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-label={`โปรไฟล์ ${displayName(person)}`} className="relative bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6">
        <button type="button" onClick={onClose} aria-label="ปิด" className="absolute top-4 right-4 text-slate-500 hover:text-slate-800 cursor-pointer"><X size={18} /></button>
        <div className="flex flex-col items-center text-center">
          <Avatar e={person} size={72} />
          <p className="mt-3 text-lg font-bold text-[#272220]">{displayName(person)}</p>
          {person.nickname && person.nickname !== person.name && <p className="text-sm text-[#515151]">{person.name}</p>}
          <p className="text-sm text-[#6F6F6F]">{person.role || '—'}</p>
        </div>
        <div className="mt-5 space-y-2.5 rounded-xl bg-[#F7F8FA] p-4">
          {row(Layers, [person.division, person.department].filter(Boolean).join(' · '))}
          {row(Mail, person.email)}
          {row(Phone, person.phone)}
        </div>
      </div>
    </div>,
    document.body
  );
}

interface ProjectTeamTabProps {
  row: ProjectRow;
  owners: Employee[];
  members: Employee[]; // everyone else on the project (declared members + task assignees), owners excluded
  tasks: ProjectTaskItem[]; // already narrowed by the page's status filter
  onAssign: (employeeId: string) => void;
  onOpenTask: (task: ProjectTaskItem) => void;
  onGoToTasks: () => void;
  action?: import('react').ReactNode; // เพิ่มสมาชิก — top right of the card header (ผู้ใช้ 2569-12-09)
}

export default function ProjectTeamTab({ row, owners, members, tasks, onAssign, onOpenTask, onGoToTasks, action }: ProjectTeamTabProps) {
  const [profile, setProfile] = useState<Employee | null>(null);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const tasksOf = (id: string) => tasks.filter((t) => t.assigneeEmployeeIds.includes(id));
  // หน้าที่ในโครงการ (free text) was dropped 2569-12-08 (ผู้ใช้) — show the person's place in the project instead.
  const dutyOf = (_e: Employee, isOwner: boolean) => (isOwner ? 'ผู้รับผิดชอบหลัก' : 'ผู้รับผิดชอบร่วม');
  const everyone = [...owners.map((e) => ({ e, isOwner: true })), ...members.map((e) => ({ e, isOwner: false }))];

  const personCard = (e: Employee, isOwner: boolean) => {
    const tint = isOwner ? '#0066FF' : roleTint(e.role || 'สมาชิก');
    const Icon = isOwner ? Crown : roleIcon(e.role || '');
    return (
      <div key={e.id} className="rounded-2xl border p-4 flex flex-col gap-3" style={{ borderColor: `${tint}33`, backgroundColor: `${tint}0A` }}>
        <p className="flex items-center gap-2 text-sm font-bold" style={{ color: isOwner ? '#0041B8' : tint }}>
          <Icon size={17} /> {isOwner ? 'ผู้รับผิดชอบหลัก' : e.role || 'สมาชิก'}
        </p>
        <div className="flex items-center gap-3 min-w-0">
          <Avatar e={e} size={48} />
          <div className="min-w-0 flex-1">
            <p className="font-bold text-[#272220] truncate">{displayName(e)}</p>
            <p className="text-xs text-[#515151] truncate">{e.role || '—'}</p>
          </div>
          <span className="hidden sm:block w-px self-stretch bg-slate-200" aria-hidden />
          <p className="hidden sm:flex items-start gap-1.5 w-36 text-xs text-[#272220]">
            <CalendarIcon size={14} className="text-[#6F6F6F] shrink-0 mt-0.5" />
            <span className="line-clamp-2">{dutyOf(e, isOwner)}</span>
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => setProfile(e)} className="h-9 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-[#272220] hover:bg-slate-50 inline-flex items-center justify-center gap-1.5 cursor-pointer">
            <UserRound size={15} /> ดูโปรไฟล์
          </button>
          <button type="button" onClick={() => onAssign(e.id)} className="h-9 rounded-xl bg-[#0066FF] hover:bg-[#0052d6] text-white text-sm font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer">
            <Target size={15} /> มอบหมายงาน
          </button>
        </div>
      </div>
    );
  };

  const treeBox = (e: Employee, isOwner: boolean) => (
    <div key={e.id} className={`rounded-xl border px-3.5 py-2.5 flex items-center gap-2.5 bg-white min-w-0 ${isOwner ? 'border-[#0066FF] bg-[#F5F9FF]' : 'border-slate-200'}`}>
      <Avatar e={e} size={34} />
      <div className="min-w-0">
        {isOwner && <p className="flex items-center gap-1 text-[11px] font-bold text-[#0041B8]"><Crown size={12} /> ผู้รับผิดชอบหลัก</p>}
        <p className="text-sm font-bold text-[#272220] truncate">{displayName(e)}</p>
        <p className="text-[11px] text-[#6F6F6F] truncate">{e.role || '—'}</p>
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <section className={`${card} p-5`}>
        <div className="flex items-center justify-between gap-3 mb-4">
          <h3 className="flex items-center gap-2 text-lg font-bold text-[#272220]"><Users2 size={22} className="text-[#0066FF]" /> ภาพรวมทีม</h3>
          {action}
        </div>
        {everyone.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-200 py-8 text-center text-sm text-[#6F6F6F]">ยังไม่มีสมาชิกในโครงการนี้ — กด "จัดการสมาชิก" ด้านบน</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-3">
            {everyone.map(({ e, isOwner }) => personCard(e, isOwner))}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
        <section className={`${card} p-5`}>
          <h3 className="flex items-center gap-2 text-lg font-bold text-[#272220] mb-4"><Network size={22} className="text-[#0066FF]" /> โครงสร้างทีม</h3>
          {everyone.length === 0 ? (
            <p className="text-sm text-[#6F6F6F]">—</p>
          ) : (
            <div className="flex flex-col items-center">
              <div className="flex flex-wrap justify-center gap-3">
                {owners.length > 0 ? owners.map((e) => treeBox(e, true)) : (
                  <div className="rounded-xl border border-dashed border-[#0066FF] px-4 py-3 text-sm text-[#0041B8]">ยังไม่มีผู้รับผิดชอบหลัก</div>
                )}
              </div>
              {members.length > 0 && (
                <>
                  <span className="w-px h-5 bg-slate-300" aria-hidden />
                  <div className="relative w-full">
                    {/* Horizontal rail across the children, each child hanging off it by a short line. */}
                    {members.length > 1 && <span aria-hidden className="absolute top-0 h-px bg-slate-300" style={{ left: `${50 / members.length}%`, right: `${50 / members.length}%` }} />}
                    <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${members.length}, minmax(0, 1fr))` }}>
                      {members.map((e) => (
                        <div key={e.id} className="flex flex-col items-center min-w-0">
                          <span className="w-px h-4 bg-slate-300" aria-hidden />
                          {treeBox(e, false)}
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </section>

        <section className={`${card} p-5`}>
          <div className="flex items-center justify-between gap-3 mb-3">
            <h3 className="flex items-center gap-2 text-lg font-bold text-[#272220]"><CalendarIcon size={20} className="text-[#0066FF]" /> งานที่รับผิดชอบ</h3>
            <button type="button" onClick={onGoToTasks} className="inline-flex items-center gap-1 text-sm font-medium text-[#6F6F6F] hover:text-[#272220] hover:underline underline-offset-2 cursor-pointer">
              ดูงานทั้งหมด <ArrowRight size={16} />
            </button>
          </div>
          {everyone.length === 0 ? (
            <p className="text-sm text-[#6F6F6F]">—</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-[#515151] border-b border-slate-100">
                  <th className="text-left font-semibold py-2">สมาชิก</th>
                  <th className="max-sm:hidden text-left font-semibold py-2">บทบาท</th>
                  <th className="text-right font-semibold py-2 pr-8 max-sm:pr-0 whitespace-nowrap">จำนวนงาน</th>
                </tr>
              </thead>
              <tbody>
                {everyone.map(({ e, isOwner }) => {
                  const list = tasksOf(e.id);
                  const open = openRow === e.id;
                  const tint = isOwner ? '#0041B8' : roleTint(e.role || 'สมาชิก');
                  return (
                    <Fragment key={e.id}>
                      <tr
                        onClick={() => setOpenRow(open ? null : e.id)}
                        className="border-b border-slate-100 last:border-b-0 cursor-pointer hover:bg-[#FAFAFA]"
                        aria-expanded={open}
                      >
                        <td className="py-2.5">
                          <span className="flex items-center gap-2 min-w-0">
                            <Avatar e={e} size={30} />
                            <span className="font-semibold text-[#272220] truncate">{displayName(e)}</span>
                            {isOwner && <Crown size={14} className="text-[#F59E0B] shrink-0" />}
                          </span>
                        </td>
                        <td className="max-sm:hidden py-2.5">
                          <span className="inline-block max-w-48 max-sm:max-w-24 truncate text-xs font-semibold px-2.5 py-1 rounded-full" style={{ backgroundColor: `${tint}14`, color: tint }}>
                            {dutyOf(e, isOwner)}
                          </span>
                        </td>
                        <td className="py-2.5 text-right">
                          <span className="inline-flex items-center gap-2">
                            <span className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-slate-100 text-[#272220] whitespace-nowrap">{list.length} งาน</span>
                            {open ? <ChevronDown size={16} className="text-[#515151]" /> : <ChevronRight size={16} className="text-[#515151]" />}
                          </span>
                        </td>
                      </tr>
                      {open && (
                        <tr className="bg-[#FAFAFB]">
                          <td colSpan={3} className="px-3 py-2">
                            {list.length === 0 ? (
                              <p className="text-xs text-[#6F6F6F] py-1">ยังไม่มีงาน{tasks.length ? 'ที่ตรงกับตัวกรอง' : ''}</p>
                            ) : (
                              <ul className="space-y-1">
                                {list.map((t) => {
                                  const st = resolveTaskDisplayStatus(t.status, t.startDateISO);
                                  return (
                                    <li key={t.id}>
                                      <button type="button" onClick={() => onOpenTask(t)} data-task-id={t.id} className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left hover:bg-white cursor-pointer">
                                        <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: TASK_STATUS_COLOR[st] }} />
                                        <span className="min-w-0 flex-1 truncate text-sm text-[#272220]">{t.title}</span>
                                        <span className="text-xs text-[#6F6F6F] shrink-0">{TASK_STATUS_LABEL[st]} · ส่ง {t.dueDate ?? '—'}</span>
                                      </button>
                                    </li>
                                  );
                                })}
                              </ul>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
      </div>

      <ProfileDialog person={profile} onClose={() => setProfile(null)} />
    </div>
  );
}
