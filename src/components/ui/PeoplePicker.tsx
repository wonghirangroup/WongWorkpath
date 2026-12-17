import { ReactNode, useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, X } from 'lucide-react';
import { Employee } from '../../types';
import EmployeeAvatar from '../EmployeeAvatar';

// ช่องเลือกคน (mockup 2569-11-30): a short box like any input that shows who is picked as chips (× removes);
// clicking it drops the list over the form instead of pushing it down. The list order never changes while
// picking — a person who can't be chosen stays in place, dimmed, with a small tag (e.g. "คนทำ").
// Used by เพิ่มงาน (ผู้รับผิดชอบ / ผู้ตรวจ) and มอบหมายงาน.
export interface PeoplePickerProps {
  id: string;
  label: ReactNode;
  people: Employee[];
  value: string[];
  onChange: (ids: string[]) => void;
  multiple?: boolean;
  placeholder: string;
  // Shown grey in the box when nothing is picked, e.g. "ฉัน" = the task is yours unless you pick someone.
  emptyChip?: Employee;
  meId?: string;
  disabled?: Record<string, string>; // id → why (shown as a tag)
  tags?: Record<string, string>; // id → small tag, e.g. "หัวหน้าฝ่าย"
  sub?: (e: Employee) => string; // small grey text after the name
  meta?: (e: Employee) => ReactNode; // right side of a row, e.g. open-task count
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  invalid?: boolean;
  headerExtra?: ReactNode;
}

const avatar = (e: Employee, size: number) =>
  e.avatar ? <img src={e.avatar} alt="" className="rounded-full object-cover shrink-0" style={{ width: size, height: size }} /> : <EmployeeAvatar name={e.name} sizePx={size} />;

export default function PeoplePicker({ id, label, people: allPeople, value, onChange, multiple, placeholder, emptyChip, meId, disabled = {}, tags = {}, sub, meta, open: openProp, onOpenChange, invalid, headerExtra }: PeoplePickerProps) {
  // Switched-off accounts (ปิดใช้งาน) and Super Admin accounts can't be picked for work; anyone already chosen stays visible.
  const people = allPeople.filter((p) => (p.isActive !== false && p.accountType !== 'superadmin') || value.includes(p.id));
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const setOpen = (v: boolean) => { setOpenState(v); onOpenChange?.(v); };
  const [q, setQ] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) { setQ(''); return; }
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    popRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const nameOf = (e: Employee) => (e.id === meId ? 'ฉัน' : e.nickname || e.name);
  const picked = value.map((v) => people.find((p) => p.id === v)).filter((p): p is Employee => Boolean(p));
  const pick = (pid: string) => {
    if (multiple) onChange(value.includes(pid) ? value.filter((x) => x !== pid) : [...value, pid]);
    else { onChange(value[0] === pid ? [] : [pid]); setOpen(false); }
  };
  const shown = q.trim() ? people.filter((p) => `${p.name} ${p.nickname ?? ''} ${sub?.(p) ?? ''}`.includes(q.trim())) : people;

  return (
    <div ref={ref} className="relative min-w-0">
      {(label || headerExtra) && (
        <div className="flex items-center justify-between gap-2 min-h-7 mb-1">
          <label htmlFor={id} className="text-[12.5px] font-semibold text-ink">{label}</label>
          {headerExtra}
        </div>
      )}
      <div
        id={id}
        role="button"
        tabIndex={0}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(!open); } }}
        className={`relative flex flex-wrap items-center gap-1.5 min-h-[42px] py-1.5 pl-2 pr-9 rounded-[10px] border bg-white cursor-pointer transition-[border-color,box-shadow] ${open ? 'border-brand shadow-[0_0_0_3px_var(--color-brand-soft)]' : invalid ? 'border-[#E0566F]' : 'border-line-2 hover:border-brand'}`}
      >
        {picked.length ? picked.map((e) => (
          <span key={e.id} className="inline-flex items-center gap-1.5 h-7 pl-0.5 pr-1.5 rounded-full bg-brand-soft text-brand-ink text-[13px] font-semibold max-w-full">
            {avatar(e, 22)}<span className="truncate">{nameOf(e)}</span>
            <button type="button" aria-label={`เอา ${nameOf(e)} ออก`} onClick={(ev) => { ev.stopPropagation(); onChange(value.filter((x) => x !== e.id)); }}
              className="w-[18px] h-[18px] rounded-full flex items-center justify-center hover:bg-black/10 cursor-pointer"><X size={12} /></button>
          </span>
        )) : emptyChip ? (
          <span className="inline-flex items-center gap-1.5 h-7 pl-0.5 pr-2.5 rounded-full bg-soft text-ink-3 text-[13px]">{avatar(emptyChip, 22)}ฉัน</span>
        ) : (
          <span className="pl-1 text-[13px] text-[#767676]">{placeholder}</span>
        )}
        <ChevronDown size={15} className={`absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-3 transition-transform ${open ? 'rotate-180' : ''}`} />
      </div>

      {open && (
        <div ref={popRef} role="listbox" aria-multiselectable={multiple || undefined}
          className="absolute z-30 left-0 right-0 top-full mt-1.5 rounded-xl border border-line bg-white p-1.5 shadow-[0_12px_32px_rgba(11,27,54,.16)]">
          {people.length > 8 && (
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหาชื่อ"
              className="w-full h-[34px] mb-1 rounded-lg border border-line-2 px-2.5 text-[13px] placeholder:text-[#767676] focus:outline-none focus:border-brand" />
          )}
          {shown.map((e) => {
            const on = value.includes(e.id);
            const why = disabled[e.id];
            return (
              <button key={e.id} type="button" role="option" aria-selected={on} disabled={Boolean(why)} onClick={() => pick(e.id)} title={e.name}
                className={`w-full flex items-center gap-2.5 h-10 px-2.5 rounded-lg text-left text-[13px] transition-colors ${why ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer hover:bg-soft'} ${on ? 'bg-brand-soft text-brand-ink font-semibold' : 'text-ink'}`}>
                <span className={`w-4 h-4 shrink-0 border-[1.5px] flex items-center justify-center ${multiple ? 'rounded-[5px]' : 'rounded-full'} ${on ? 'border-brand ' + (multiple ? 'bg-brand text-white' : 'bg-white') : 'border-line-2 bg-white'}`}>
                  {on && (multiple ? <Check size={11} strokeWidth={3} /> : <i className="w-2 h-2 rounded-full bg-brand" />)}
                </span>
                {avatar(e, 24)}
                <span className="flex-1 min-w-0 truncate">{nameOf(e)}{sub && <small className="ml-1.5 font-normal text-ink-3">{sub(e)}</small>}</span>
                {(why || tags[e.id]) && <small className="shrink-0 text-[11.5px] font-normal text-ink-3">{why || tags[e.id]}</small>}
                {meta?.(e)}
              </button>
            );
          })}
          {shown.length === 0 && <p className="px-2.5 py-3 text-[13px] text-ink-3">ไม่พบชื่อนี้</p>}
          {multiple && (
            <button type="button" onClick={() => setOpen(false)} className="block w-full h-9 mt-1 border-t border-line text-[13px] font-semibold text-brand-ink cursor-pointer hover:bg-soft rounded-b-lg">เสร็จ</button>
          )}
        </div>
      )}
    </div>
  );
}

// งานค้าง count with a tiny load bar (green / amber / red), for the right side of a row.
export function LoadMeta({ n }: { n: number }) {
  return (
    <span className="shrink-0 flex items-center gap-2">
      <span className="w-12 h-[5px] rounded-full bg-soft-2 overflow-hidden"><span className="block h-full rounded-full" style={{ width: `${Math.min(100, n * 20)}%`, backgroundColor: n >= 4 ? '#E0566F' : n >= 3 ? '#E59A1A' : '#00A99D' }} /></span>
      <small className="w-[58px] text-right text-[11.5px] font-normal text-ink-3 tabular-nums">งานค้าง {n}</small>
    </span>
  );
}
