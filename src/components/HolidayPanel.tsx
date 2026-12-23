import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarOff, Check, ChevronLeft, ChevronRight, Download, FileSpreadsheet, Pencil, Plus, Trash2, Upload, X } from 'lucide-react';
import { useConfirm } from '../context/ConfirmContext';
import { ApiError, createHoliday, deleteHoliday, Holiday, importHolidays, updateHoliday } from '../lib/api';
import { reloadHolidays, useHolidaysState } from '../lib/holidays';
import { downloadHolidayTemplate, ImportRow, readHolidayFile } from '../lib/holidayImport';
import SidePanel from './ui/SidePanel';
import Dropdown from './Dropdown';
import ThaiDatePicker from './ThaiDatePicker';
import { BTN, BTN_PRI } from './ui/wp';
import GlassSegment from './ui/GlassSegment';

// วันหยุด (sql/074, ผู้ใช้ 9 ธ.ค. · ปรับ 11 ธ.ค. 2569): by year, in two layers —
//   ทั้งบริษัท  = everyone's days off · edited by หัวหน้า/ผู้แทนฝ่ายทุกคน + ผู้บริหาร (ไม่ใช่แอดมิน)
//   ฝ่าย X     = only that ฝ่าย's people · edited by its หัวหน้า/ผู้แทน (+ ผู้บริหาร)
// Editors can import a list from Excel (.xlsx/.xls/.csv) — preview first, days already listed are skipped.
const MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const MON3 = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const DOW = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
const FIELD = 'h-9 px-3 text-[13px] border border-line-2 rounded-[10px] bg-white placeholder:text-[#767676] focus:outline-none focus:border-brand';
const dateOf = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
const thaiDate = (iso: string) => { const d = dateOf(iso); return `${DOW[d.getDay()].slice(0, 2)}. ${d.getDate()} ${MON3[d.getMonth()]} ${d.getFullYear() + 543}`; };
const seg = (on: boolean) => `h-8 px-3 rounded-lg text-[13px] font-semibold transition-colors truncate ${on ? 'text-brand-ink' : 'text-ink-2 hover:text-ink cursor-pointer'}`;

export default function HolidayPanel({ open, onClose, startYear, onShowInCalendar }: { open: boolean; onClose: () => void; startYear?: number; onShowInCalendar?: (isoDate: string) => void }) {
  const { holidays, divisions, myDivisionId, canEditCompany, editableDivisionIds } = useHolidaysState();
  const confirm = useConfirm();
  const [year, setYear] = useState(() => startYear ?? new Date().getFullYear());
  // Open on the year the calendar is showing (ผู้ใช้ 11 ธ.ค. 2569: ใส่ปี 2569 แต่ดูปฏิทิน ม.ค. 2570 แล้วงงว่าทำไมไม่ขึ้น).
  useEffect(() => { if (open && startYear) setYear(startYear); }, [open, startYear]);

  // Which ฝ่าย the "ฝ่าย" view can show: company editors pick any · others see their own + the ones they lead.
  const divisionChoices = useMemo(() => {
    const ids = canEditCompany ? divisions.map((d) => d.id) : [...new Set([myDivisionId, ...editableDivisionIds].filter((x): x is string => !!x))];
    return ids.map((id) => divisions.find((d) => d.id === id)).filter((d): d is { id: string; name: string } => !!d);
  }, [divisions, canEditCompany, myDivisionId, editableDivisionIds]);
  const [scope, setScope] = useState<'company' | 'division'>('company');
  const [divisionId, setDivisionId] = useState('');
  useEffect(() => {
    if (!open) return;
    setDivisionId((cur) => cur || editableDivisionIds[0] || myDivisionId || divisionChoices[0]?.id || '');
  }, [open, editableDivisionIds, myDivisionId, divisionChoices]);

  const target = scope === 'company' ? null : divisionId || null;
  const targetName = scope === 'company' ? 'ทั้งบริษัท' : `ฝ่าย${divisions.find((d) => d.id === divisionId)?.name.replace(/^ฝ่าย/, '') ?? ''}`;
  const canEdit = scope === 'company' ? canEditCompany : !!target && (canEditCompany || editableDivisionIds.includes(target));

  const [date, setDate] = useState('');
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<Holiday | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [preview, setPreview] = useState<{ rows: (ImportRow & { on: boolean; exists: boolean })[]; file: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => { setEditing(null); setPreview(null); setError(''); setNotice(''); }, [scope, divisionId]);

  const list = holidays.filter((h) => (target ? h.divisionId === target : !h.divisionId));
  const inYear = list.filter((h) => h.date.startsWith(`${year}-`));
  const byMonth = MONTHS.map((label, i) => ({ label, items: inYear.filter((h) => Number(h.date.slice(5, 7)) === i + 1) })).filter((g) => g.items.length);
  const weekdayCount = inYear.filter((h) => { const d = dateOf(h.date).getDay(); return d !== 0 && d !== 6; }).length;
  const companyInYear = target ? holidays.filter((h) => !h.divisionId && h.date.startsWith(`${year}-`)).length : 0;

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError(''); setNotice('');
    try { await fn(); await reloadHolidays(); return true; }
    catch (err) { setError(err instanceof ApiError ? err.message : 'บันทึกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'); return false; }
    finally { setBusy(false); }
  };
  const add = async () => {
    if (!date || !name.trim()) return;
    if (await run(() => createHoliday({ date, name: name.trim(), divisionId: target }))) { setYear(Number(date.slice(0, 4))); setDate(''); setName(''); }
  };
  const save = async () => {
    if (!editing || !editing.date || !editing.name.trim()) return;
    if (await run(() => updateHoliday(editing.id, { date: editing.date, name: editing.name.trim() }))) setEditing(null);
  };
  const remove = async (h: Holiday) => {
    if (!(await confirm({ title: `ลบวันหยุด "${h.name}"?`, message: 'วันนี้จะไม่แสดงเป็นวันหยุดในปฏิทินอีก', confirmLabel: 'ลบ', tone: 'danger' }))) return;
    await run(() => deleteHoliday(h.id));
  };

  const pickFile = async (file: File | undefined) => {
    if (!file) return;
    setError(''); setNotice(''); setBusy(true);
    try {
      const rows = await readHolidayFile(file, year);
      if (!rows.length) { setError('ไม่พบวันที่ในไฟล์นี้ · ไฟล์ต้องมีคอลัมน์วันที่ และคอลัมน์ชื่อวันหยุด (ดูไฟล์ตัวอย่าง)'); return; }
      const have = new Set(list.map((h) => h.date));
      setPreview({ file: file.name, rows: rows.map((r) => ({ ...r, exists: have.has(r.date), on: !have.has(r.date) })) });
    } catch {
      setError('เปิดไฟล์ไม่ได้ · ใช้ไฟล์ .xlsx .xls หรือ .csv และตรวจว่าต่ออินเทอร์เน็ตอยู่');
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };
  const chosen = preview?.rows.filter((r) => r.on) ?? [];
  const doImport = async () => {
    if (!chosen.length) return;
    let result = { added: 0, skipped: 0 };
    if (await run(async () => { result = await importHolidays(target, chosen.map(({ date: d, name: n }) => ({ date: d, name: n }))); })) {
      setPreview(null);
      setYear(Number(chosen[0].date.slice(0, 4)));
      setNotice(`นำเข้าแล้ว ${result.added} วัน${result.skipped ? ` · ข้าม ${result.skipped} วันที่มีอยู่แล้ว` : ''}`);
    }
  };

  return (
    <SidePanel open={open} onClose={onClose} labelledBy="holiday-title" className="relative h-full w-full sm:w-[540px] bg-white shadow-2xl flex flex-col sm:rounded-l-3xl overflow-hidden">
      <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3 border-b border-line">
        <div className="flex items-center gap-3 min-w-0">
          <span className="w-10 h-10 shrink-0 rounded-xl bg-[#FEF2F2] text-[#B42318] flex items-center justify-center"><CalendarOff size={20} /></span>
          <div className="min-w-0">
            <h2 id="holiday-title" className="text-[18px] font-bold text-ink">วันหยุด</h2>
            <p className="text-[12.5px] text-ink-3 truncate">หัวหน้าฝ่ายเป็นคนตั้ง · ทุกคนเห็นในปฏิทิน</p>
          </div>
        </div>
        <button type="button" onClick={onClose} aria-label="ปิด" className="w-9 h-9 rounded-[10px] flex items-center justify-center text-ink-2 hover:bg-soft cursor-pointer"><X size={19} /></button>
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
        {/* ทั้งบริษัท | ฝ่าย */}
        {divisionChoices.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <GlassSegment role="tablist" aria-label="วันหยุดของ" className="inline-flex gap-1 p-1 rounded-[11px] bg-soft border border-line max-w-full">
              <button type="button" role="tab" aria-selected={scope === 'company'} onClick={() => setScope('company')} className={seg(scope === 'company')}>ทั้งบริษัท</button>
              <button type="button" role="tab" aria-selected={scope === 'division'} onClick={() => setScope('division')} className={seg(scope === 'division')}>
                {divisionChoices.length === 1 ? `ฝ่าย${divisionChoices[0].name.replace(/^ฝ่าย/, '')}` : 'รายฝ่าย'}
              </button>
            </GlassSegment>
            {scope === 'division' && divisionChoices.length > 1 && (
              <div className="w-56 max-sm:flex-1">
                <Dropdown<string> value={divisionId} onChange={setDivisionId} options={divisionChoices.map((d) => ({ value: d.id, label: d.name }))} />
              </div>
            )}
          </div>
        )}

        {/* Year + summary */}
        <div className="flex items-center justify-between gap-3 rounded-[14px] border border-line bg-soft/60 px-3 py-2.5">
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => setYear((y) => y - 1)} aria-label="ปีก่อน" className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-2 hover:bg-white cursor-pointer"><ChevronLeft size={17} /></button>
            <b className="min-w-[72px] text-center text-[15px] font-semibold text-ink tabular-nums">พ.ศ. {year + 543}</b>
            <button type="button" onClick={() => setYear((y) => y + 1)} aria-label="ปีถัดไป" className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-2 hover:bg-white cursor-pointer"><ChevronRight size={17} /></button>
          </div>
          <span className="text-[12.5px] text-ink-2 tabular-nums text-right">{inYear.length} วัน · ตรงวันทำงาน {weekdayCount} วัน</span>
        </div>
        {target && <p className="-mt-2 text-[12.5px] text-ink-3">คนใน{targetName}หยุดวันเหล่านี้ เพิ่มจากวันหยุดทั้งบริษัท ({companyInYear} วัน)</p>}

        {canEdit && !preview && (
          <form onSubmit={(e) => { e.preventDefault(); add(); }} className="space-y-2 rounded-[14px] border border-line p-3.5">
            <b className="flex items-center gap-1.5 text-[13.5px] font-semibold text-ink"><Plus size={15} className="text-brand" /> สร้างวันหยุด{targetName}</b>
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-44 max-sm:w-full"><ThaiDatePicker value={date} onChange={setDate} placeholder="เลือกวันที่" /></div>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="ชื่อวันหยุด เช่น วันสงกรานต์" aria-label="ชื่อวันหยุด" maxLength={160} className={`${FIELD} flex-1 min-w-[160px]`} />
              <button type="submit" className={BTN_PRI} disabled={busy || !date || !name.trim()}><Plus size={15} /> สร้างวันหยุด</button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => pickFile(e.target.files?.[0])} />
              <button type="button" onClick={() => fileRef.current?.click()} disabled={busy} className={`${BTN} h-8 text-[12.5px]`}><FileSpreadsheet size={15} /> นำเข้าจาก Excel</button>
              <button type="button" onClick={() => downloadHolidayTemplate(Math.max(year, new Date().getFullYear() + (new Date().getMonth() >= 9 ? 1 : 0)))} className="inline-flex items-center gap-1 text-[12.5px] text-ink-3 hover:text-ink cursor-pointer"><Download size={14} /> ไฟล์ตัวอย่าง</button>
            </div>
          </form>
        )}
        {error && <p role="alert" className="text-[13px] text-[#B42318] bg-[#FDF2F3] rounded-[10px] px-3.5 py-2.5">{error}</p>}
        {notice && <p role="status" className="text-[13px] text-[#0F7A55] bg-[#ECFDF5] rounded-[10px] px-3.5 py-2.5">{notice}</p>}

        {/* Import preview */}
        {preview && (
          <section className="rounded-[14px] border border-brand/40 overflow-hidden">
            <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 bg-brand-soft/50 border-b border-line">
              <div className="min-w-0">
                <b className="block text-[13.5px] font-semibold text-ink truncate">นำเข้าเป็นวันหยุด{targetName}</b>
                <small className="block text-[12px] text-ink-3 truncate">{preview.file} · พบ {preview.rows.length} วัน{preview.rows.some((r) => r.exists) ? ` · มีอยู่แล้ว ${preview.rows.filter((r) => r.exists).length} วัน (ไม่นำเข้า)` : ''}</small>
              </div>
              <button type="button" onClick={() => setPreview(null)} aria-label="ยกเลิกการนำเข้า" className="w-8 h-8 shrink-0 rounded-lg flex items-center justify-center text-ink-3 hover:bg-white cursor-pointer"><X size={16} /></button>
            </div>
            {(() => {
              const today = new Date().toISOString().slice(0, 10);
              const past = preview.rows.filter((r) => r.date < today).length;
              const allThere = preview.rows.every((r) => r.exists);
              if (allThere) return (
                <div role="status" className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-soft border-b border-line text-[12.5px] text-ink-2">
                  <span>ทุกวันในไฟล์นี้มีในระบบแล้ว ไม่ต้องนำเข้าซ้ำ</span>
                  {onShowInCalendar && <button type="button" onClick={() => onShowInCalendar(preview.rows[0].date)} className="h-7 px-2.5 rounded-lg border border-line-2 bg-white text-[12.5px] font-semibold text-ink hover:bg-soft cursor-pointer">ดูในปฏิทิน</button>}
                </div>
              );
              if (!past) return null;
              const shift = (n: number) => setPreview((p) => {
                if (!p) return p;
                const have = new Set(list.map((h) => h.date));
                return { ...p, rows: p.rows.map((r) => { const d = `${Number(r.date.slice(0, 4)) + n}${r.date.slice(4)}`; return { ...r, date: d, exists: have.has(d), on: !have.has(d) }; }) };
              });
              const y = Number(preview.rows.find((r) => r.date < today)!.date.slice(0, 4));
              return (
                <div role="alert" className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-[#FEF6EC] border-b border-line text-[12.5px] text-[#8A4B0F]">
                  <span>{past} วันในไฟล์ผ่านไปแล้ว (ปี {y + 543}) จะไม่เห็นในปฏิทินเดือนนี้</span>
                  <button type="button" onClick={() => shift(1)} className="h-7 px-2.5 rounded-lg border border-[#E8C9A0] bg-white text-[12.5px] font-semibold text-[#8A4B0F] hover:bg-[#FFF8EE] cursor-pointer">เปลี่ยนเป็นปี {y + 544}</button>
                </div>
              );
            })()}
            <ul className="divide-y divide-line">
              {preview.rows.map((r, i) => (
                <li key={r.date}>
                  <label className={`flex items-center gap-3 px-3.5 py-2 ${r.exists ? 'opacity-60' : 'cursor-pointer hover:bg-soft/60'}`}>
                    <input type="checkbox" checked={r.on} disabled={r.exists} className="w-4 h-4 accent-[#0066FF]"
                      onChange={(e) => setPreview((p) => p && { ...p, rows: p.rows.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)) })} />
                    <span className="w-[118px] shrink-0 text-[12.5px] text-ink-2 tabular-nums">{thaiDate(r.date)}</span>
                    <span className="flex-1 min-w-0 truncate text-[13px] text-ink">{r.name}</span>
                    {r.exists && <small className="shrink-0 text-[11.5px] text-ink-3">มีอยู่แล้ว</small>}
                  </label>
                </li>
              ))}
            </ul>
            <div className="flex items-center justify-end gap-2 px-3.5 py-2.5 border-t border-line">
              <button type="button" onClick={() => setPreview(null)} className={`${BTN} h-9`}>ยกเลิก</button>
              <button type="button" onClick={doImport} disabled={busy || !chosen.length} className={`${BTN_PRI} h-9`}><Upload size={15} /> นำเข้า {chosen.length} วัน</button>
            </div>
          </section>
        )}

        {!preview && (byMonth.length === 0 ? (
          <div className="rounded-[14px] border border-dashed border-line-2 py-10 text-center">
            <CalendarOff size={26} className="mx-auto text-ink-3" />
            <p className="mt-2 text-[13px] text-ink-2">ยังไม่มีวันหยุด{targetName}ในปี {year + 543}</p>
            {canEdit && <p className="text-[12.5px] text-ink-3">กด "สร้างวันหยุด" ด้านบน หรือนำเข้าจาก Excel</p>}
          </div>
        ) : byMonth.map((g) => (
          <section key={g.label}>
            <h3 className="mb-1.5 text-[12.5px] font-semibold text-ink-3">{g.label}</h3>
            <ul className="rounded-[14px] border border-line divide-y divide-line">
              {g.items.map((h) => {
                const d = dateOf(h.date);
                const weekend = d.getDay() === 0 || d.getDay() === 6;
                return (
                  <li key={h.id} className="flex items-center gap-3 px-3 py-2.5">
                    {editing?.id === h.id ? (
                      <>
                        <div className="w-40 shrink-0"><ThaiDatePicker value={editing.date} onChange={(v) => setEditing({ ...editing, date: v })} compact /></div>
                        <input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} aria-label="ชื่อวันหยุด" maxLength={160} autoFocus
                          onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEditing(null); }} className={`${FIELD} flex-1 min-w-0`} />
                        <button type="button" onClick={() => setEditing(null)} aria-label="ยกเลิก" className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-3 hover:bg-soft cursor-pointer"><X size={15} /></button>
                        <button type="button" onClick={save} disabled={busy} aria-label="บันทึก" className="w-8 h-8 rounded-lg flex items-center justify-center text-brand hover:bg-brand-soft cursor-pointer"><Check size={16} /></button>
                      </>
                    ) : (
                      <>
                        <span className="w-11 shrink-0 rounded-[10px] bg-[#FEF2F2] text-center py-1">
                          <b className="block text-[16px] leading-tight font-semibold text-[#B42318] tabular-nums">{d.getDate()}</b>
                          <small className="block text-[10.5px] text-[#B42318]">{MON3[d.getMonth()]}</small>
                        </span>
                        <span className="min-w-0 flex-1">
                          <b className="block truncate text-[13.5px] font-semibold text-ink">{h.name}</b>
                          <small className="block text-[12px] text-ink-3">วัน{DOW[d.getDay()]}{weekend ? ' · ตรงวันหยุดสุดสัปดาห์' : ''}</small>
                        </span>
                        {onShowInCalendar && <button type="button" onClick={() => onShowInCalendar(h.date)} className="h-8 px-2.5 rounded-lg text-[12.5px] text-ink-3 hover:text-ink hover:bg-soft cursor-pointer whitespace-nowrap">ดูในปฏิทิน</button>}
                        {canEdit && <>
                          <button type="button" onClick={() => setEditing(h)} aria-label={`แก้ ${h.name}`} className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-3 hover:text-ink hover:bg-soft cursor-pointer"><Pencil size={15} /></button>
                          <button type="button" onClick={() => remove(h)} aria-label={`ลบ ${h.name}`} className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-3 hover:text-[#B42318] hover:bg-[#FDF2F3] cursor-pointer"><Trash2 size={15} /></button>
                        </>}
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        )))}
      </div>
    </SidePanel>
  );
}
