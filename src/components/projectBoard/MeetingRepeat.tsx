import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { X, Bell } from 'lucide-react';
import Dropdown from '../Dropdown';
import ThaiDatePicker from '../ThaiDatePicker';
import { formatThaiDateShort } from '../../lib/datetime';
import { MeetingRecurrence, occurrenceDates, describeRecurrence, reminderLabel, sanitizeRecurrence, MAX_REMINDERS, MAX_SPAN_DAYS } from '../../data/meetingRecurrence';

// นัดประชุมประจำ + แจ้งเตือนล่วงหน้า (ผู้ใช้ขอ 9 ธ.ค. 2569) — read like a sentence (ผู้ใช้: แบบเดิมงง):
// ทุก [วัน/สัปดาห์/เดือน] → วันไหน (สัปดาห์ = จ.–อา. · เดือน = วันที่ 1–31) → เวลา → ตั้งแต่–ถึง → สรุปเป็นประโยค.

export interface RepeatState { freq: 'none' | MeetingRecurrence['freq']; days: number[]; monthDay: number; until: string }
export const NO_REPEAT: RepeatState = { freq: 'none', days: [], monthDay: 1, until: '' };

export function repeatFromRule(rule: MeetingRecurrence | undefined, dateISO: string): RepeatState {
  if (!rule) return NO_REPEAT;
  return { freq: rule.freq, days: rule.days ?? [], monthDay: rule.monthDay ?? (Number(dateISO.slice(8, 10)) || 1), until: rule.until };
}
/** The rule to send (null = no repeat, or not filled in yet). */
export function ruleOf(r: RepeatState, startISO: string): MeetingRecurrence | null {
  if (r.freq === 'none' || !startISO) return null;
  return sanitizeRecurrence({ freq: r.freq, days: r.days, monthly: 'date', monthDay: r.monthDay, until: r.until }, startISO);
}

const DAYS: [number, string][] = [[1, 'จ.'], [2, 'อ.'], [3, 'พ.'], [4, 'พฤ.'], [5, 'ศ.'], [6, 'ส.'], [0, 'อา.']];
const LABEL = 'block text-[#272220] font-bold text-[11px] mb-1';
const SUB = 'block text-[#6F6F6F] text-[11px] mb-1';
const INPUT = 'w-full p-2.5 text-sm border rounded-lg focus:outline-none focus:border-[#0066FF]';
const chip = (on: boolean) => `h-9 min-w-10 px-2.5 rounded-lg text-[13px] font-semibold border transition-colors cursor-pointer ${on ? 'bg-brand-soft border-brand text-brand-ink' : 'bg-white border-line text-ink-2 hover:text-ink'}`;
const seg = (on: boolean) => `h-8 rounded-lg text-[13px] font-semibold transition-colors ${on ? 'bg-white text-brand-ink shadow-[0_1px_3px_rgba(11,27,54,.12)]' : 'text-ink-2 hover:text-ink cursor-pointer'}`;
const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00`); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** ครั้งเดียว | ประชุมประจำ */
export function OnceOrRepeat({ repeating, onChange }: { repeating: boolean; onChange: (repeating: boolean) => void }) {
  return (
    <div role="radiogroup" aria-label="ประชุมครั้งเดียวหรือประจำ" className="grid grid-cols-2 gap-1 p-1 mb-2.5 rounded-[11px] bg-soft border border-line">
      <button type="button" role="radio" aria-checked={!repeating} onClick={() => onChange(false)} className={seg(!repeating)}>ครั้งเดียว</button>
      <button type="button" role="radio" aria-checked={repeating} onClick={() => onChange(true)} className={seg(repeating)}>ประชุมประจำ</button>
    </div>
  );
}

interface RepeatPickerProps {
  value: RepeatState; onChange: (v: RepeatState) => void;
  startISO: string; onStartChange: (iso: string) => void;
  startTime: string; endTime: string; onStartTime: (t: string) => void; onEndTime: (t: string) => void;
  timeError?: boolean; minISO?: string | null; maxISO?: string | null;
}

export function RepeatPicker({ value, onChange, startISO, onStartChange, startTime, endTime, onStartTime, onEndTime, timeError, minISO, maxISO }: RepeatPickerProps) {
  const set = (p: Partial<RepeatState>) => onChange({ ...value, ...p });
  const rule = ruleOf(value, startISO);
  const dates = rule ? occurrenceDates(startISO, rule) : [];
  const limit = startISO ? addDays(startISO, MAX_SPAN_DAYS) : undefined;
  const untilMax = maxISO && limit ? (maxISO < limit ? maxISO : limit) : maxISO || limit;
  const time = startTime ? `เวลา ${startTime}${endTime ? `–${endTime}` : ''} น.` : '';

  let summary: string;
  if (value.freq === 'weekly' && !value.days.length) summary = 'เลือกวันในสัปดาห์';
  else if (!startISO || !value.until) summary = 'เลือกวันที่เริ่มและวันที่สิ้นสุด';
  else if (!rule) summary = 'วันที่สิ้นสุดต้องอยู่หลังวันที่เริ่ม';
  else if (!dates.length) summary = 'ช่วงวันที่นี้ไม่มีวันประชุม';
  else summary = `ประชุม${describeRecurrence(rule, startISO)} ${time} · ครั้งแรก ${formatThaiDateShort(dates[0])} ครั้งสุดท้าย ${formatThaiDateShort(dates[dates.length - 1])} · รวม ${dates.length} ครั้ง`;
  const ready = !!rule && dates.length > 0 && startTime !== '';

  return (
    <div className="space-y-3">
      <div>
        <span className={SUB}>ประชุมทุก</span>
        <div role="radiogroup" aria-label="ประชุมทุก" className="grid grid-cols-3 gap-1 p-1 rounded-[11px] bg-soft border border-line">
          {([['weekdays', 'วัน (จ.–ศ.)'], ['weekly', 'สัปดาห์'], ['monthly', 'เดือน']] as const).map(([f, l]) => (
            <button key={f} type="button" role="radio" aria-checked={value.freq === f} className={seg(value.freq === f)}
              onClick={() => set({ freq: f })}>{l}</button>
          ))}
        </div>
      </div>

      {value.freq === 'weekly' && (
        <div>
          <span className={SUB}>วันไหนบ้าง (เลือกได้หลายวัน)</span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="วันในสัปดาห์">
            {DAYS.map(([d, l]) => {
              const on = value.days.includes(d);
              return <button key={d} type="button" aria-pressed={on} className={chip(on)} onClick={() => set({ days: on ? value.days.filter((x) => x !== d) : [...value.days, d] })}>{l}</button>;
            })}
          </div>
        </div>
      )}
      {value.freq === 'monthly' && (
        <div className="w-40">
          <span className={SUB}>ทุกวันที่</span>
          <Dropdown<string>
            value={String(value.monthDay)}
            onChange={(v) => set({ monthDay: Number(v) })}
            options={Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: `วันที่ ${i + 1}` }))}
          />
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={SUB}>เวลาเริ่ม</label>
          <input type="time" value={startTime} onChange={(e) => onStartTime(e.target.value)} className={`${INPUT} border-[#E5E5E5]`} />
        </div>
        <div>
          <label className={SUB}>เวลาสิ้นสุด</label>
          <input type="time" value={endTime} onChange={(e) => onEndTime(e.target.value)} className={`${INPUT} ${timeError ? 'border-red-400' : 'border-[#E5E5E5]'}`} />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <span className={SUB}>ตั้งแต่วันที่</span>
          <ThaiDatePicker value={startISO} onChange={onStartChange} min={minISO || undefined} max={maxISO || undefined} />
        </div>
        <div>
          <span className={SUB}>ถึงวันที่</span>
          <ThaiDatePicker value={value.until} onChange={(until) => set({ until })} min={startISO ? addDays(startISO, 1) : undefined} max={untilMax} hasError={!!value.until && !!startISO && !rule} />
        </div>
      </div>

      <p className={`rounded-lg px-3 py-2 text-[13px] ${ready ? 'bg-brand-soft text-brand-ink' : 'bg-soft text-ink-3'}`} aria-live="polite">
        {summary}
        {value.freq === 'monthly' && value.monthDay > 28 && ready ? ' · เดือนที่ไม่มีวันนี้จะข้ามไป' : ''}
      </p>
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
      {/* กำหนดเอง: a small box that slides down under the chips — inputs and its two buttons on one row
          (ผู้ใช้: ยกเลิก ไม่เอาลงไปอยู่บรรทัดล่าง). On a very narrow phone the buttons wrap together, right-aligned. */}
      <AnimatePresence initial={false}>
        {custom && !full && (
          <motion.div key="custom" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.18, ease: 'easeOut' }} className="overflow-hidden">
            <div className="mt-2 p-2 rounded-xl border border-line bg-soft/60 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[13px] text-ink-2">
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                ก่อน
                <input type="number" min={0} max={30} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} aria-label="จำนวนวัน" autoFocus className="w-12 h-8 px-2 bg-white border border-line rounded-lg focus:outline-none focus:border-brand" /> วัน
                <input type="number" min={0} max={23} inputMode="numeric" value={hours} onChange={(e) => setHours(e.target.value)} aria-label="จำนวนชั่วโมง" className="w-12 h-8 px-2 bg-white border border-line rounded-lg focus:outline-none focus:border-brand" /> ชม.
              </span>
              <span className="ml-auto inline-flex items-center gap-1.5">
                <button type="button" disabled={customMin <= 0} onClick={() => { add(customMin); setDays(''); setHours(''); setCustom(false); }}
                  className={`h-8 px-3 rounded-lg text-[12.5px] font-semibold ${customMin > 0 ? 'bg-brand text-white cursor-pointer' : 'bg-white border border-line text-ink-3 cursor-not-allowed'}`}>เพิ่ม</button>
                <button type="button" onClick={() => { setCustom(false); setDays(''); setHours(''); }}
                  className="h-8 px-3 rounded-lg border border-[#FCA5A5] bg-white text-[12.5px] font-semibold text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer">ยกเลิก</button>
              </span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <p className="mt-1.5 text-[12px] text-ink-3">{value.length ? 'แจ้งคุณและผู้เข้าร่วมทุกคน ทางเว็บและ LINE' : 'ไม่แจ้งเตือนล่วงหน้า'}</p>
    </div>
  );
}
