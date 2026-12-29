import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight, Ban, CheckCircle2, Clock, Eye, MapPin, MoreHorizontal, NotebookPen, Pencil, Users2, Video,
} from 'lucide-react';
import { Employee, Meeting } from '../../types';
import { isPastMeeting } from '../../lib/datetime';
import { displayName } from '../../lib/people';
import { isMeetingOrganizer, meetingOrganizerIds, plainAttendeeIds } from '../../lib/meetingOrganizers';
import MeetingDetailModal from './MeetingDetailModal';
import { useAppData } from '../../context/AppDataContext';

// โครงการ → แท็บ "การประชุม": สรุป (วันนี้ / กำลังจะมาถึง / ผ่านไปแล้ว), การประชุมถัดไป, then the
// upcoming and past lists. A meeting with an online link (Zoom / Google Meet / Microsoft Teams /
// anything else) gets a "เข้าร่วม" button that opens that link in a new tab.

const WEEKDAY_SHORT = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const MONTH_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

// Which online service a meeting link points at — just for its label/colour.
export function meetingProvider(link?: string): { label: string; color: string } | null {
  if (!link) return null;
  const l = link.toLowerCase();
  if (l.includes('zoom.')) return { label: 'Zoom', color: '#2D8CFF' };
  if (l.includes('meet.google')) return { label: 'Google Meet', color: '#00897B' };
  if (l.includes('teams.microsoft') || l.includes('teams.live')) return { label: 'Microsoft Teams', color: '#5B5FC7' };
  if (l.includes('webex')) return { label: 'Webex', color: '#0E7A5F' };
  return { label: 'ประชุมออนไลน์', color: '#2563EB' };
}
const isUrl = (s?: string) => !!s && /^https?:\/\//i.test(s.trim());
// Old meetings may carry their online link in `location` (before meetingLink existed).
const joinLinkOf = (m: Meeting) => m.meetingLink || (isUrl(m.location) ? m.location : undefined);

function todayISO() {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function JoinButton({ meeting, size = 'md' }: { meeting: Meeting; size?: 'md' | 'lg' }) {
  const link = joinLinkOf(meeting);
  const provider = meetingProvider(link);
  const cls = size === 'lg'
    ? 'h-11 px-6 rounded-xl text-sm font-bold'
    : 'h-9 px-3 rounded-[10px] text-[13px] font-semibold';
  if (!link) {
    return (
      <span title="การประชุมนี้ไม่มีลิงก์ออนไลน์" className={`${cls} inline-flex items-center gap-1.5 border border-line text-ink-3 opacity-60 cursor-not-allowed whitespace-nowrap`}>
        <Video size={16} /> เข้าร่วม
      </span>
    );
  }
  return (
    <a
      href={link}
      target="_blank"
      rel="noopener noreferrer"
      title={`เข้าร่วมผ่าน ${provider?.label ?? 'ลิงก์ออนไลน์'}`}
      className={`${cls} inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${size === 'lg' ? 'bg-[#0066FF] hover:bg-[#0052d6] text-white' : 'border border-line-2 bg-white text-ink hover:bg-soft'}`}
    >
      <Video size={16} /> เข้าร่วม
    </a>
  );
}

function PlaceLine({ meeting }: { meeting: Meeting }) {
  const provider = meetingProvider(joinLinkOf(meeting));
  const place = meeting.location && !isUrl(meeting.location) ? meeting.location : '';
  if (!provider && !place) return <span className="inline-flex items-center gap-1.5 text-[#6F6F6F]"><MapPin size={14} /> ยังไม่ระบุสถานที่</span>;
  return (
    <span className="inline-flex items-center gap-1.5 min-w-0">
      {provider ? (
        <>
          <span className="w-4 h-4 rounded flex items-center justify-center shrink-0" style={{ backgroundColor: provider.color }}><Video size={10} className="text-white" /></span>
          <span className="truncate">{place ? `${place} · ` : ''}{provider.label}</span>
        </>
      ) : (
        <><MapPin size={14} className="text-[#6F6F6F] shrink-0" /><span className="truncate">{place}</span></>
      )}
    </span>
  );
}

function RowMenu({ meeting, onEdit, onCancel, onView }: { meeting: Meeting; onEdit: () => void; onCancel: () => void; onView: () => void }) {
  const { currentUser } = useAppData();
  const canManage = !!currentUser && (isMeetingOrganizer(meeting, currentUser.id) || currentUser.accountType === 'superadmin');
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!pos) return;
    const close = () => setPos(null);
    document.addEventListener('mousedown', close);
    window.addEventListener('scroll', close, true);
    return () => { document.removeEventListener('mousedown', close); window.removeEventListener('scroll', close, true); };
  }, [pos]);
  const item = 'w-full flex items-center gap-2 px-3.5 py-2 text-sm text-left hover:bg-slate-50 cursor-pointer';
  return (
    <>
      <button
        ref={btn}
        type="button"
        aria-label={`ตัวเลือกของ ${meeting.title}`}
        onClick={() => {
          const r = btn.current?.getBoundingClientRect();
          setPos(pos || !r ? null : { top: r.bottom + 6, right: window.innerWidth - r.right });
        }}
        className="w-9 h-9 rounded-[10px] border border-line-2 flex items-center justify-center text-ink-2 hover:bg-soft cursor-pointer"
      >
        <MoreHorizontal size={17} />
      </button>
      {pos && createPortal(
        <div role="menu" style={pos} onMouseDown={(e) => e.stopPropagation()} className="fixed z-60 w-48 bg-white border border-slate-200 rounded-xl shadow-lg py-1.5">
          <button type="button" role="menuitem" className={`${item} text-[#272220]`} onClick={() => { setPos(null); onView(); }}><Eye size={15} /> ดูรายละเอียด</button>
          {canManage && <button type="button" role="menuitem" className={`${item} text-[#272220]`} onClick={() => { setPos(null); onEdit(); }}><Pencil size={15} /> แก้ไขประชุม</button>}
          {canManage && <button type="button" role="menuitem" className={`${item} text-red-600`} onClick={() => { setPos(null); onCancel(); }}><Ban size={15} /> ยกเลิกประชุม</button>}
        </div>,
        document.body
      )}
    </>
  );
}

interface ProjectMeetingsTabProps {
  meetings: Meeting[]; // this project's, sorted oldest → newest
  employees: Employee[];
  projectTitle: string;
  tasks?: { id: string; title: string }[]; // to group meetings by the task they're about
  onEdit: (m: Meeting) => void;
  onCancel: (m: Meeting) => void;
  onCreate: () => void;
  action?: import('react').ReactNode; // นัดประชุม — top right of the first card (ผู้ใช้ 2569-12-09)
  initialMeetingId?: string | null;
  onConsumedInitialMeeting?: () => void;
}

// การประชุม tab (mockup 2569-11-24): upcoming meetings grouped by the task they're about (then "ประชุมทั้งโครงการ"),
// past ones below. No summary tiles or banner — the list is the summary.
export default function ProjectMeetingsTab({ meetings, employees, projectTitle, tasks = [], onEdit, onCancel, action, initialMeetingId, onConsumedInitialMeeting }: ProjectMeetingsTabProps) {
  const [viewing, setViewing] = useState<Meeting | null>(null);
  const [showAllPast, setShowAllPast] = useState(false);
  useEffect(() => {
    if (!initialMeetingId) return;
    const target = meetings.find((m) => m.id === initialMeetingId);
    if (!target) return;
    setViewing(target);
    onConsumedInitialMeeting?.();
  }, [initialMeetingId, meetings, onConsumedInitialMeeting]);
  const byId = new Map(employees.map((e) => [e.id, e]));
  const today = todayISO();
  const taskTitle = (id?: string | null) => (id ? tasks.find((t) => t.id === id)?.title : undefined);

  const live = meetings.filter((m) => m.status !== 'cancelled');
  const upcoming = live.filter((m) => !isPastMeeting(m));
  const past = [...meetings.filter((m) => m.status === 'cancelled' || isPastMeeting(m))].reverse();
  const WHOLE = 'ประชุมทั้งโครงการ';
  const groups: { title: string; list: Meeting[] }[] = [];
  upcoming.forEach((m) => {
    const title = taskTitle(m.taskId) ?? WHOLE;
    const g = groups.find((x) => x.title === title);
    if (g) g.list.push(m); else groups.push({ title, list: [m] });
  });
  groups.sort((x, y) => Number(x.title === WHOLE) - Number(y.title === WHOLE));

  const people = (m: Meeting) => m.attendeeIds.map((id) => byId.get(id)).filter((e): e is Employee => !!e);
  const timeText = (m: Meeting) => `${m.startTime}${m.endTime ? `–${m.endTime}` : ''}`;
  const dateBlock = (m: Meeting, on: boolean) => {
    const d = new Date(`${m.date}T00:00:00`);
    return (
      <span className={`w-12 shrink-0 rounded-xl flex flex-col items-center justify-center py-1 leading-tight ${on ? 'bg-brand-soft text-brand-ink' : 'bg-soft text-ink-3'}`}>
        <span className="text-[11px]">{WEEKDAY_SHORT[d.getDay()]}</span>
        <span className="text-[17px] font-bold tabular-nums">{d.getDate()}</span>
        <span className="text-[11px]">{MONTH_SHORT[d.getMonth()]}</span>
      </span>
    );
  };
  const meta = (m: Meeting) => (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12.5px] text-ink-3 min-w-0">
      <span className="inline-flex items-center gap-1 tabular-nums"><Clock size={13} /> {timeText(m)}{m.date === today ? ' · วันนี้' : ''}</span>
      <span className="inline-flex items-center gap-1"><Users2 size={13} /> {people(m).length} คน</span>
      <PlaceLine meeting={m} />
    </span>
  );
  const hasNotes = (m: Meeting) => Boolean(m.notes || m.notesLinks?.length || m.notesFileIds?.length || m.notesUpdatedAt);
  const notePreview = (m: Meeting) => {
    if (!hasNotes(m)) return null;
    const raw = (m.notes ?? '').replace(/\s+/g, ' ').trim();
    const attachCount = (m.notesLinks?.length ?? 0) + (m.notesFileIds?.length ?? 0);
    const author = m.notesUpdatedBy ? byId.get(m.notesUpdatedBy) : undefined;
    const snippet = raw || (attachCount > 0 ? `มีไฟล์/ลิงก์แนบ ${attachCount} รายการ` : 'มีบันทึกการประชุม');
    return (
      <span className="mt-1 flex items-center gap-1.5 text-[12px] text-ink-2 min-w-0">
        <NotebookPen size={12} className="text-brand shrink-0" />
        <span className="truncate">{snippet}</span>
        {attachCount > 0 && raw && <span className="shrink-0 text-[11px] text-ink-3">· แนบ {attachCount}</span>}
        {author && <span className="shrink-0 text-[11.5px] text-ink-3">· โดย {displayName(author)}</span>}
      </span>
    );
  };
  const box = 'bg-white rounded-2xl border border-line shadow-card overflow-hidden';
  const head = 'flex items-center justify-between gap-3 px-[18px] pt-4 pb-2';

  return (
    <div className="space-y-4">
      <section className={box}>
        <div className={`${head} flex items-center justify-between gap-3`}>
          <h3 className="text-[15px] font-bold text-ink">กำลังจะมาถึง <span className="text-[12.5px] font-normal text-ink-3 tabular-nums">{upcoming.length}</span></h3>
          {action}
        </div>
        {upcoming.length === 0 ? (
          <p className="px-[18px] pb-5 text-[13px] text-ink-3">ยังไม่มีนัดประชุม</p>
        ) : groups.map((g) => (
          <div key={g.title} className="border-t border-line first:border-t-0">
            <p className="px-[18px] pt-3 pb-1 text-[12px] font-semibold text-ink-3 truncate">{g.title}</p>
            <ul className="divide-y divide-line">
              {g.list.map((m) => (
                <li key={m.id} className="flex items-center gap-3 px-[18px] py-2.5">
                  {dateBlock(m, true)}
                  <button type="button" onClick={() => setViewing(m)} className="min-w-0 flex-1 text-left cursor-pointer group">
                    <span className="block text-[14px] font-semibold text-ink truncate group-hover:text-brand-ink">{m.title}</span>
                    {meta(m)}
                    {notePreview(m)}
                  </button>
                  <JoinButton meeting={m} />
                  <RowMenu meeting={m} onEdit={() => onEdit(m)} onCancel={() => onCancel(m)} onView={() => setViewing(m)} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      {past.length > 0 && (
        <section className={box}>
          <div className={head}>
            <h3 className="text-[15px] font-bold text-ink">ผ่านมาแล้ว <span className="text-[12.5px] font-normal text-ink-3 tabular-nums">{past.length}</span></h3>
            {past.length > 5 && (
              <button type="button" onClick={() => setShowAllPast((v) => !v)} className="inline-flex items-center gap-1 text-[12.5px] text-ink-3 hover:text-ink cursor-pointer">
                {showAllPast ? 'แสดงน้อยลง' : 'ทั้งหมด'} <ArrowRight size={14} className={showAllPast ? '-rotate-90' : ''} />
              </button>
            )}
          </div>
          <ul className="divide-y divide-line border-t border-line">
            {(showAllPast ? past : past.slice(0, 5)).map((m) => {
              const cancelled = m.status === 'cancelled';
              const noted = !cancelled && hasNotes(m);
              return (
                <li key={m.id}>
                  <button type="button" onClick={() => setViewing(m)} className="w-full flex items-center gap-3 px-[18px] py-3 text-left hover:bg-soft cursor-pointer transition-colors">
                    {dateBlock(m, false)}
                    <span className="min-w-0 flex-1">
                      <span className={`block text-[14px] font-medium truncate ${cancelled ? 'line-through text-ink-3' : 'text-ink'}`}>{m.title}</span>
                      {meta(m)}
                      {noted && notePreview(m)}
                    </span>
                    {cancelled ? (
                      <span className="shrink-0 text-[11.5px] font-semibold px-2 py-0.5 rounded-full bg-[#FBEFF1] text-[#9E3A4B]">ยกเลิก</span>
                    ) : noted ? (
                      <span className="shrink-0 inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-brand/25 bg-brand-soft/60 text-[12px] font-semibold text-brand-ink">
                        <NotebookPen size={13} /> ดูบันทึก
                      </span>
                    ) : (
                      <span className="shrink-0 inline-flex items-center gap-1.5 text-[12px] text-ink-3">
                        <CheckCircle2 size={15} className="text-[#00A99D]" />
                        <span className="hidden sm:inline">จดบันทึก</span>
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <MeetingDetailModal
        meeting={viewing}
        employees={employees}
        projectTitle={projectTitle}
        taskTitle={taskTitle(viewing?.taskId)}
        onClose={() => setViewing(null)}
        onEdit={(m) => { setViewing(null); onEdit(m); }}
        onCancel={(m) => { setViewing(null); onCancel(m); }}
      />
    </div>
  );
}
