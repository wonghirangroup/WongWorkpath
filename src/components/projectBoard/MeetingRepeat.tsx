import { useState } from 'react';
import { X, Bell, Repeat } from 'lucide-react';
import Dropdown from '../Dropdown';
import ThaiDatePicker from '../ThaiDatePicker';
import { formatThaiDateShort } from '../../lib/datetime';
import { MeetingRecurrence, RecurrenceFreq, nthOf, occurrenceDates, reminderLabel, sanitizeRecurrence, MAX_REMINDERS, MAX_SPAN_DAYS } from '../../data/meetingRecurrence';

// นัดประชุมประจำ + แจ้งเตือนล่วงหน้า (ผู้ใช้ขอ 9 ธ.ค. 2569) — the two extra blocks of ScheduleMeetingModal.

export interface RepeatState { freq: 'none' | RecurrenceFreq; days: number[]; monthly: 'date' | 'nth'; until: string }
export const NO_REPEAT: RepeatState = { freq: 'none', days: [], monthly: 'date', until: '' };

export function repeatFromRule(rule: MeetingRecurrence | undefined): RepeatState {
  return rule ? { freq: rule.freq, days: rule.days ?? [], monthly: rule.monthly ?? 'date', until: rule.until } : NO_REPEAT;
}
/** The rule to send (null = no repeat, or not filled in yet). */
export function ruleOf(r: RepeatState, startISO: string): MeetingRecurrence | null {
  if (r.freq === 'none' || !startISO) return null;
  return sanitizeRecurrence({ freq: r.freq, days: r.days, monthly: r.monthly, until: r.until }, startISO);
}

const DAYS: [number, string][] = [[1, 'จ.'], [2, 'อ.'], [3, 'พ.'], [4, 'พฤ.'], [5, 'ศ.'], [6, 'ส.'], [0, 'อา.']];
const DAY_TH = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
const NTH_TH = ['', 'แรก', 'ที่ 2', 'ที่ 3', 'ที่ 4', 'สุดท้าย'];
const LABEL = 'block text-[#272220] font-bold text-[11px] mb-1';
const chip = (on: boolean) => `h-8 px-2.5 rounded-lg text-[12.5px] font-semibold border transition-colors cursor-pointer ${on ? 'bg-brand-soft border-brand text-brand-ink' : 'bg-white border-line text-ink-2 hover:text-ink'}`;

const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00`); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export function RepeatPicker({ value, onChange, startISO, maxISO, disabled }: { value: RepeatState; onChange: (v: RepeatState) => void; startISO: string; maxISO?: string | null; disabled?: boolean }) {
  const start = startISO ? new Date(`${startISO}T00:00:00`) : null;
  const rule = ruleOf(value, startISO);
  const dates = rule ? occurrenceDates(startISO, rule) : [];
  const limit = startISO ? addDays(startISO, MAX_SPAN_DAYS) : undefined;
  const max = maxISO && limit ? (maxISO < limit ? maxISO : limit) : maxISO || limit;
  const set = (p: Partial<RepeatState>) => onChange({ ...value, ...p });
  return (
    <div>
      <span className={LABEL}><Repeat size={12} className="inline -mt-0.5 mr-1 text-ink-3" />ทำซ้ำ</span>
      <div className="grid grid-cols-2 gap-3">
        <Dropdown<RepeatState['freq']>
          value={value.freq}
          disabled={disabled}
          onChange={(freq) => set({ freq, days: freq === 'weekly' && start ? [start.getDay()] : value.days })}
          options={[
            { value: 'none', label: 'ไม่ทำซ้ำ' },
            { value: 'weekdays', label: 'ทุกวันทำงาน (จ.–ศ.)' },
            { value: 'weekly', label: 'ทุกสัปดาห์' },
            { value: 'monthly', label: 'ทุกเดือน' },
          ]}
        />
        {value.freq !== 'none' && (
          <ThaiDatePicker value={value.until} onChange={(until) => set({ until })} min={startISO ? addDays(startISO, 1) : undefined} max={max} placeholder="ถึงวันที่" hasError={!!value.until && !rule} />
        )}
      </div>
      {value.freq === 'weekly' && (
        <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="วันในสัปดาห์">
          {DAYS.map(([d, l]) => {
            const on = value.days.includes(d);
            return (
              <button key={d} type="button" disabled={disabled} aria-pressed={on} className={chip(on)}
                onClick={() => set({ days: on ? value.days.filter((x) => x !== d) : [...value.days, d] })}>{l}</button>
            );
          })}
        </div>
      )}
      {value.freq === 'monthly' && start && (
        <div className="mt-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label="ทุกเดือน">
          <button type="button" role="radio" aria-checked={value.monthly === 'date'} disabled={disabled} className={chip(value.monthly === 'date')} onClick={() => set({ monthly: 'date' })}>
            ทุกวันที่ {start.getDate()}
          </button>
          <button type="button" role="radio" aria-checked={value.monthly === 'nth'} disabled={disabled} className={chip(value.monthly === 'nth')} onClick={() => set({ monthly: 'nth' })}>
            ทุกวัน{DAY_TH[start.getDay()]}{NTH_TH[nthOf(startISO)]}ของเดือน
          </button>
        </div>
      )}
      {value.freq !== 'none' && (
        <p className="mt-1.5 text-[12px] text-ink-3">
          {!startISO ? 'เลือกวันที่ประชุมก่อน'
            : !value.until ? 'เลือกวันสิ้นสุด'
            : rule ? `รวม ${dates.length} ครั้ง · ครั้งสุดท้าย ${formatThaiDateShort(dates[dates.length - 1])}`
            : 'วันสิ้นสุดต้องอยู่หลังวันที่ประชุม'}
          {value.freq === 'monthly' && value.monthly === 'date' && start && start.getDate() > 28 ? ' · เดือนที่ไม่มีวันนี้จะข้ามไป' : ''}
        </p>
      )}
    </div>
  );
}

const PRESETS = [15, 60, 1440];

export function ReminderPicker({ value, onChange }: { value: number[]; onChange: (v: number[]) => void }) {
  const [custom, setCustom] = useState(false);
  const [days, setDays] = useState('');
  const [hours, setHours] = useState('');
  const sorted = [...value].sort((a, b) => b - a);
  const add = (min: number) => { if (min > 0 && !value.includes(min) && value.length < MAX_REMINDERS) onChange([...value, min]); };
  const customMin = (Number(days) || 0) * 1440 + (Number(hours) || 0) * 60;
  const full = value.length >= MAX_REMINDERS;
  return (
    <div>
      <span className={LABEL}><Bell size={12} className="inline -mt-0.5 mr-1 text-ink-3" />แจ้งเตือนล่วงหน้า</span>
      <div className="flex flex-wrap items-center gap-1.5">
        {sorted.map((m) => (
          <span key={m} className="inline-flex items-center gap-1 h-8 pl-2.5 pr-1.5 rounded-lg bg-brand-soft border border-brand text-brand-ink text-[12.5px] font-semibold">
            ก่อน {reminderLabel(m)}
            <button type="button" aria-label={`ลบ ก่อน ${reminderLabel(m)}`} onClick={() => onChange(value.filter((x) => x !== m))} className="p-0.5 rounded hover:bg-white/70 cursor-pointer"><X size={13} /></button>
          </span>
        ))}
        {!full && PRESETS.filter((m) => !value.includes(m)).map((m) => (
          <button key={m} type="button" onClick={() => add(m)} className={chip(false)}>+ {reminderLabel(m)}</button>
        ))}
        {!full && !custom && <button type="button" onClick={() => setCustom(true)} className={chip(false)}>+ กำหนดเอง</button>}
      </div>
      {custom && !full && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-ink-2">
          ก่อน
          <input type="number" min={0} max={30} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} aria-label="จำนวนวัน" className="w-16 h-8 px-2 border border-line rounded-lg focus:outline-none focus:border-brand" /> วัน
          <input type="number" min={0} max={23} inputMode="numeric" value={hours} onChange={(e) => setHours(e.target.value)} aria-label="จำนวนชั่วโมง" className="w-16 h-8 px-2 border border-line rounded-lg focus:outline-none focus:border-brand" /> ชม.
          <button type="button" disabled={customMin <= 0} onClick={() => { add(customMin); setDays(''); setHours(''); setCustom(false); }}
            className={`h-8 px-3 rounded-lg text-[12.5px] font-semibold ${customMin > 0 ? 'bg-brand text-white cursor-pointer' : 'bg-soft text-ink-3 cursor-not-allowed'}`}>เพิ่ม</button>
          <button type="button" onClick={() => setCustom(false)} className="h-8 px-2 text-[12.5px] text-ink-3 hover:text-ink cursor-pointer">ยกเลิก</button>
        </div>
      )}
      <p className="mt-1.5 text-[12px] text-ink-3">{value.length ? 'แจ้งคุณและผู้เข้าร่วมทุกคน ทางเว็บและ LINE' : 'ไม่แจ้งเตือนล่วงหน้า'}</p>
    </div>
  );
}
