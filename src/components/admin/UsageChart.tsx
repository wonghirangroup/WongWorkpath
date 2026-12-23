import { useMemo, useState } from 'react';
import type { AuditLog, Employee } from '../../types';
import GlassSegment from '../ui/GlassSegment';

// ภาพรวมระบบ → การใช้งานระบบ 30 วัน (ผู้ใช้ 2569-12-08, ไอเดียจาก dashboard ตัวอย่าง "อัตราการใช้งานรายวัน"):
// one series of thin bars — คนที่ใช้งาน (distinct people with any logged action that day, sign-ins included) or
// กิจกรรม (every logged add/edit/delete). Built from the activity log the page already loads; hover a bar for the day.
type Mode = 'people' | 'actions';
const DAYS = 30;
const TH_MONTH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const label = (iso: string) => `${Number(iso.slice(8, 10))} ${TH_MONTH[Number(iso.slice(5, 7)) - 1]}`;
// Bangkok calendar date, i days ago.
const dayIso = (i: number) => new Date(Date.now() + 7 * 3600_000 - i * 86400_000).toISOString().slice(0, 10);

// One person = one account. Older entries (sign-in/out sent by the page) carry only the name, not the
// account id — so names are matched back to the account (nickname or full name) and old ids of
// accounts that no longer exist fall back to the name. Otherwise the same person counts twice.
export function usageByDay(logs: AuditLog[], employees: Employee[] = []) {
  const ids = new Set(employees.map((e) => e.id));
  const byName = new Map<string, string>();
  for (const e of employees) { if (e.name) byName.set(e.name, e.id); if (e.nickname && !byName.has(e.nickname)) byName.set(e.nickname, e.id); }
  const who = (l: AuditLog) => (l.actorId && ids.has(l.actorId) ? l.actorId : byName.get(l.user) ?? l.actorId ?? l.user);
  const people = new Map<string, Set<string>>();
  const actions = new Map<string, number>();
  for (const l of logs) {
    const d = l.timestamp.slice(0, 10);
    if (!people.has(d)) people.set(d, new Set());
    people.get(d)!.add(who(l));
    if (!/^(LOGIN|LOGOUT)/.test(l.action)) actions.set(d, (actions.get(d) ?? 0) + 1);
  }
  return { people, actions };
}

export default function UsageChart({ logs, employees }: { logs: AuditLog[]; employees: Employee[] }) {
  const [mode, setMode] = useState<Mode>('people');
  const [hover, setHover] = useState<number | null>(null);
  const days = useMemo(() => {
    const { people, actions } = usageByDay(logs, employees);
    return Array.from({ length: DAYS }, (_, k) => {
      const d = dayIso(DAYS - 1 - k);
      return { d, people: people.get(d)?.size ?? 0, actions: actions.get(d) ?? 0 };
    });
  }, [logs, employees]);
  const vals = days.map((x) => x[mode]);
  const max = Math.max(1, ...vals);
  const top = Math.max(4, Math.ceil(max / 4) * 4); // a round axis top, 4 gridlines
  const unit = mode === 'people' ? 'คน' : 'รายการ';
  const total = vals.reduce((a, b) => a + b, 0);
  const avg = mode === 'people' ? (total / DAYS).toFixed(1) : String(total);

  return (
    <div className="px-[18px] pb-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <p className="text-[12.5px] text-ink-3">{mode === 'people' ? <>เฉลี่ย <b className="text-ink tabular-nums">{avg}</b> คน/วัน</> : <>รวม <b className="text-ink tabular-nums">{avg}</b> รายการใน 30 วัน</>}</p>
        <GlassSegment pillClassName="rounded-md bg-white shadow-[0_1px_2px_rgba(16,24,40,.12)]" role="tablist" aria-label="ดูตาม" className="inline-flex rounded-lg bg-soft-2 p-0.5 text-[12.5px]">
          {([['people', 'คนที่ใช้งาน'], ['actions', 'กิจกรรม']] as const).map(([m, t]) => (
            <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)}
              className={`px-3 h-7 rounded-md cursor-pointer ${mode === m ? 'text-brand-ink font-semibold' : 'text-ink-3 hover:text-ink'}`}>{t}</button>
          ))}
        </GlassSegment>
      </div>
      <div className="relative flex gap-2">
        {/* y axis: 0 / half / top — recessive */}
        <div className="flex flex-col justify-between h-36 text-[10.5px] text-ink-3 tabular-nums text-right w-6 shrink-0 -mt-1.5 pb-0">
          <span>{top}</span><span>{top / 2}</span><span>0</span>
        </div>
        <div className="relative flex-1 min-w-0">
          <div className="absolute inset-x-0 top-0 h-36 flex flex-col justify-between pointer-events-none" aria-hidden>
            <i className="border-t border-dashed border-line" /><i className="border-t border-dashed border-line" /><i className="border-t border-line-2" />
          </div>
          <div className="relative h-36 flex items-end gap-[2px]" onMouseLeave={() => setHover(null)}>
            {days.map((x, i) => {
              const v = x[mode];
              return (
                <button key={x.d} type="button" onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}
                  aria-label={`${label(x.d)}: ${v} ${unit}`} className="relative flex-1 h-full flex items-end cursor-default focus:outline-none group">
                  <span className={`block w-full rounded-t-[4px] transition-colors ${hover === i ? 'bg-brand-ink' : 'bg-brand'} ${v === 0 ? 'opacity-0' : ''}`} style={{ height: `${(v / top) * 100}%`, minHeight: v ? 3 : 0 }} />
                </button>
              );
            })}
          </div>
          {hover !== null && (
            <div className="absolute -top-2 z-10 -translate-y-full pointer-events-none rounded-lg bg-ink text-white px-2.5 py-1.5 text-[12px] whitespace-nowrap shadow-lg"
              style={{ left: `${((hover + 0.5) / DAYS) * 100}%`, transform: `translate(${hover > DAYS * 0.75 ? '-100%' : hover < DAYS * 0.25 ? '0' : '-50%'}, -100%)` }}>
              {label(days[hover].d)} · <b className="tabular-nums">{days[hover][mode]}</b> {unit}
            </div>
          )}
          <div className="mt-1.5 flex justify-between text-[10.5px] text-ink-3 tabular-nums">
            <span>{label(days[0].d)}</span><span>{label(days[14].d)}</span><span>วันนี้</span>
          </div>
        </div>
      </div>
    </div>
  );
}
