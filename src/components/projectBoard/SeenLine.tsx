import { Eye } from 'lucide-react';
import { Employee } from '../../types';
import { displayName } from '../../lib/people';
import EmployeeAvatar from '../EmployeeAvatar';

// "เห็นแล้ว" + avatars under a task update or a meeting note (ผู้ใช้ 22 + 28 ธ.ค.).
export function SeenAvatar({ e, size }: { e: Employee; size: number }) {
  return e.avatar
    ? <img src={e.avatar} alt="" className="rounded-full object-cover ring-2 ring-white" style={{ width: size, height: size }} />
    : <span className="rounded-full ring-2 ring-white inline-block"><EmployeeAvatar name={e.name} sizePx={size} /></span>;
}

/** "เห็นแล้ว" + avatars — task updates and meeting notes (ผู้ใช้ 28 ธ.ค.). */
export function SeenLine({ seenBy, byId, me }: { seenBy: { id: string }[]; byId: Map<string, Employee>; me: string }) {
  const people = seenBy.map((s) => byId.get(s.id)).filter((e): e is Employee => !!e);
  if (!people.length) return <p className="flex items-center gap-1.5 text-[11.5px] text-ink-3"><Eye size={13} /> ยังไม่มีใครเปิดดู</p>;
  const names = people.map((e) => (e.id === me ? 'คุณ' : displayName(e)));
  const text = names.length <= 3 ? names.join(', ') : `${names.slice(0, 2).join(', ')} และอีก ${names.length - 2} คน`;
  return (
    <p className="flex items-center gap-1.5 text-[11.5px] text-ink-3" title={`เห็นแล้ว: ${names.join(', ')}`}>
      <Eye size={13} className="shrink-0" /> เห็นแล้ว
      <span className="flex -space-x-1.5">{people.slice(0, 5).map((e) => <SeenAvatar key={e.id} e={e} size={18} />)}</span>
      <span className="truncate">{text}</span>
    </p>
  );
}

