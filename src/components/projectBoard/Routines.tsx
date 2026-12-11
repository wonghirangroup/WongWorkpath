import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { CalendarClock, Pause, Pencil, Play, Plus, Repeat, Trash2, X } from 'lucide-react';
import { useAppData } from '../../context/AppDataContext';
import { useConfirm } from '../../context/ConfirmContext';
import { useEscapeToClose } from '../../lib/useEscapeToClose';
import { ApiError, Routine, RoutineInput, createRoutine, deleteRoutine, fetchRoutines, setRoutineActive, updateRoutine } from '../../lib/api';
import { displayName } from '../../lib/people';
import { formatThaiDateShort } from '../../lib/datetime';
import { useHolidays } from '../../lib/holidays';
import { RoutineRule, describeRoutine, upcomingRounds, addDaysISO } from '../../data/routineRecurrence';
import PeoplePicker from '../ui/PeoplePicker';
import PriorityPicker from './PriorityPicker';
import ThaiDatePicker from '../ThaiDatePicker';
import ThaiTimePicker from '../ThaiTimePicker';
import Dropdown from '../Dropdown';
import { BTN, BTN_PRI, PILL, TONE } from '../ui/wp';

// งานประจำ (ผู้ใช้ 11 ธ.ค. 2569): set it up once — the server makes the task of every round at 08:00 of that day and
// tells the doer (web + LINE). งานเดี่ยว only · for me or anyone else (several people = one task each, every round)
// · a round on Sat/Sun or a วันหยุดบริษัท moves to the next working day. Opened from สร้างใหม่ → งานประจำ, managed
// in จัดการงาน → แท็บ "งานประจำ".

// ── one shared list (the tab + the form refresh it) ──
let list: Routine[] | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
export async function reloadRoutines() { try { list = await fetchRoutines(); } catch { list = list ?? []; } emit(); }
export function useRoutines(): Routine[] | null {
  useEffect(() => { if (list === null) void reloadRoutines(); }, []);
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, () => list, () => list);
}

// ── opening the form from anywhere ──
type Req = { editId?: string } | null;
let req: Req = null;
const reqListeners = new Set<() => void>();
export function openRoutineForm(opts: { editId?: string } = {}) { req = opts; reqListeners.forEach((l) => l()); }
const closeForm = () => { req = null; reqListeners.forEach((l) => l()); };

const todayISO = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
const DAYS: [number, string][] = [[1, 'จ.'], [2, 'อ.'], [3, 'พ.'], [4, 'พฤ.'], [5, 'ศ.'], [6, 'ส.'], [0, 'อา.']];
const LABEL = 'block text-[#272220] font-bold text-[11px] mb-1';
const INPUT = 'w-full p-2.5 text-sm border border-[#E5E5E5] rounded-lg focus:outline-none focus:border-[#0066FF] placeholder:text-[#767676]';
const seg = (on: boolean) => `h-8 rounded-lg text-[13px] font-semibold transition-colors ${on ? 'bg-white text-brand-ink shadow-[0_1px_3px_rgba(11,27,54,.12)]' : 'text-ink-2 hover:text-ink cursor-pointer'}`;
const chip = (on: boolean) => `h-9 min-w-10 px-2.5 rounded-lg text-[13px] font-semibold border transition-colors cursor-pointer ${on ? 'bg-brand-soft border-brand text-brand-ink' : 'bg-white border-line text-ink-2 hover:text-ink'}`;
const OFFSETS = [0, 1, 2, 3, 5, 7];
const DAY_SHORT = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
/** "ศ. 11 ธ.ค. 2569" */
const thaiDay = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return `${DAY_SHORT[new Date(y, m - 1, d).getDay()]} ${formatThaiDateShort(iso)}`; };

export function RoutineHost() {
  const open = useSyncExternalStore((cb) => { reqListeners.add(cb); return () => reqListeners.delete(cb); }, () => req);
  const routines = useRoutines();
  const editing = open?.editId ? routines?.find((r) => r.id === open.editId) : undefined;
  return <RoutineModal open={Boolean(open)} editing={editing} onClose={closeForm} />;
}

function RoutineModal({ open, editing, onClose }: { open: boolean; editing?: Routine; onClose: () => void }) {
  const { employees, currentUser, reloadProjectTasks } = useAppData();
  const { holidays } = useHolidays();
  const me = currentUser?.id ?? '';
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [assignees, setAssignees] = useState<string[]>([]);
  const [reviewers, setReviewers] = useState<string[]>([]);
  const [priority, setPriority] = useState<number | null>(null);
  const [isPrivate, setIsPrivate] = useState(false);
  const [freq, setFreq] = useState<RoutineRule['freq']>('weekly');
  const [days, setDays] = useState<number[]>([1]);
  const [monthDay, setMonthDay] = useState(1);
  const [offset, setOffset] = useState(0);
  const [dueTime, setDueTime] = useState('17:00');
  const [start, setStart] = useState(todayISO());
  const [end, setEnd] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEscapeToClose(open, onClose);

  useEffect(() => {
    if (!open) return;
    const e = editing;
    setTitle(e?.title ?? ''); setDescription(e?.description ?? '');
    setAssignees(e?.assigneeIds ?? (me ? [me] : [])); setReviewers(e?.reviewerIds ?? []);
    setPriority(e?.priority ?? null); setIsPrivate(e?.visibility === 'private');
    setFreq(e?.rule.freq ?? 'weekly'); setDays(e?.rule.days ?? [new Date().getDay() || 1]); setMonthDay(e?.rule.monthDay ?? 1);
    setOffset(e?.dueOffsetDays ?? 0); setDueTime(e ? e.dueTime ?? '' : '17:00');
    setStart(e?.startDate ?? todayISO()); setEnd(e?.endDate ?? '');
    setError(''); setBusy(false);
  }, [open, editing]); // eslint-disable-line react-hooks/exhaustive-deps

  const rule: RoutineRule | null = freq === 'daily' ? { freq } : freq === 'weekly' ? (days.length ? { freq, days } : null) : { freq, monthDay };
  const holidaySet = useMemo(() => new Set(holidays.map((h) => h.date)), [holidays]);
  const next = rule && start ? upcomingRounds(rule, start < todayISO() ? todayISO() : start, end || null, 3, offset, holidaySet) : [];
  const people = employees.filter((e) => e.accountType !== 'admin' && e.accountType !== 'superadmin');
  const forOthers = assignees.some((id) => id !== me);

  const save = async () => {
    setError('');
    if (!title.trim()) return setError('กรุณาใส่ชื่องาน');
    if (!assignees.length) return setError('กรุณาเลือกคนทำ');
    if (!rule) return setError('กรุณาเลือกวันในสัปดาห์อย่างน้อย 1 วัน');
    if (end && end < start) return setError('วันสิ้นสุดต้องไม่อยู่ก่อนวันเริ่ม');
    const body: RoutineInput = {
      title: title.trim(), description: description.trim(), assigneeIds: assignees, reviewerIds: reviewers.filter((r) => !assignees.includes(r)),
      priority, templateId: null, visibility: isPrivate ? 'private' : 'public', rule, dueOffsetDays: offset, dueTime: dueTime || null,
      startDate: start, endDate: end || null,
    };
    setBusy(true);
    try {
      const saved = editing ? await updateRoutine(editing.id, body) : await createRoutine(body);
      await reloadRoutines();
      if (saved.made) await reloadProjectTasks();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'บันทึกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally { setBusy(false); }
  };

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-50 flex items-center justify-center p-4 max-sm:p-0 max-sm:items-end" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <div className="absolute inset-0 bg-[rgba(15,19,26,.42)]" onClick={onClose} />
          <motion.div role="dialog" aria-modal="true" aria-label={editing ? 'แก้งานประจำ' : 'ตั้งงานประจำ'}
            initial={{ y: 12, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 8, opacity: 0 }} transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            className="relative w-full max-w-3xl max-h-[92vh] flex flex-col bg-white rounded-[18px] max-sm:rounded-b-none shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-line">
              <h2 className="inline-flex items-center gap-2 text-[19px] font-bold text-ink"><Repeat size={19} className="text-brand-ink" /> {editing ? 'แก้งานประจำ' : 'ตั้งงานประจำ'}</h2>
              <button type="button" onClick={onClose} aria-label="ปิด" className="w-9 h-9 rounded-[10px] flex items-center justify-center text-ink-2 hover:bg-soft cursor-pointer"><X size={19} /></button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3.5">
              {/* Left: what */}
              <div className="space-y-3.5">
                <div>
                  <label htmlFor="rt-title" className={LABEL}>ชื่องาน <span className="text-[#0066FF]">*</span></label>
                  <input id="rt-title" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="เช่น ส่งรายงานยอดขายประจำสัปดาห์" className={INPUT} />
                </div>
                <div>
                  <label htmlFor="rt-desc" className={LABEL}>รายละเอียด <span className="font-normal text-[#6F6F6F]">(ไม่บังคับ)</span></label>
                  <textarea id="rt-desc" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="สิ่งที่ต้องทำทุกรอบ" className={INPUT} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <PeoplePicker id="rt-who" label={<span className={LABEL}>คนทำ <span className="text-[#0066FF]">*</span></span>} people={people} value={assignees} onChange={setAssignees} multiple meId={me} placeholder="เลือกคนทำ" />
                  <PeoplePicker id="rt-rev" label={<span className={LABEL}>ผู้ตรวจ <span className="font-normal text-[#6F6F6F]">· ไม่บังคับ</span></span>} people={people.filter((p) => !assignees.includes(p.id))} value={reviewers} onChange={setReviewers} multiple meId={me} placeholder="ไม่มีผู้ตรวจ" />
                </div>
                {assignees.length > 1 && <p className="-mt-2 text-[11.5px] text-[#6F6F6F]">เลือกหลายคน = ทุกรอบสร้างงานให้คนละ 1 งาน</p>}
                <PriorityPicker value={priority} onChange={setPriority} optional />
                <div>
                  <span className={LABEL}>ใครเห็นงานนี้</span>
                  <div className="grid grid-cols-2 gap-1 p-1 rounded-[11px] bg-soft border border-line">
                    <button type="button" onClick={() => setIsPrivate(false)} className={seg(!isPrivate)}>สาธารณะ</button>
                    <button type="button" onClick={() => setIsPrivate(true)} className={seg(isPrivate)}>ส่วนตัว</button>
                  </div>
                </div>
              </div>

              {/* Right: when */}
              <div className="space-y-3.5">
                <div>
                  <span className={LABEL}>ส่งงานทุก</span>
                  <div className="grid grid-cols-3 gap-1 p-1 rounded-[11px] bg-soft border border-line">
                    {([['daily', 'วัน (จ.–ศ.)'], ['weekly', 'สัปดาห์'], ['monthly', 'เดือน']] as const).map(([k, l]) => (
                      <button key={k} type="button" onClick={() => setFreq(k)} className={seg(freq === k)}>{l}</button>
                    ))}
                  </div>
                </div>
                {freq === 'weekly' && (
                  <div>
                    <span className="block text-[#6F6F6F] text-[11px] mb-1">วันไหนบ้าง</span>
                    <div className="flex flex-wrap gap-1.5">
                      {DAYS.map(([d, l]) => (
                        <button key={d} type="button" aria-pressed={days.includes(d)} onClick={() => setDays((x) => (x.includes(d) ? x.filter((y) => y !== d) : [...x, d]))} className={chip(days.includes(d))}>{l}</button>
                      ))}
                    </div>
                  </div>
                )}
                {freq === 'monthly' && (
                  <div className="w-52">
                    <span className="block text-[#6F6F6F] text-[11px] mb-1">ทุกวันที่</span>
                    <Dropdown<string> value={String(monthDay)} onChange={(v) => setMonthDay(Number(v))}
                      options={[...Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: `วันที่ ${i + 1}` })), { value: '0', label: 'วันสุดท้ายของเดือน' }]} />
                  </div>
                )}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <span className={LABEL}>ส่งก่อนเวลา</span>
                    <ThaiTimePicker value={dueTime} onChange={setDueTime} clearable placeholder="ไม่ระบุเวลา" ariaLabel="ส่งก่อนเวลา" />
                  </div>
                  <div>
                    <span className={LABEL}>ได้รับงานเมื่อไหร่</span>
                    <Dropdown<string> value={String(offset)} onChange={(v) => setOffset(Number(v))}
                      options={OFFSETS.map((o) => ({ value: String(o), label: o === 0 ? 'เช้าวันที่ต้องส่ง' : `ก่อนวันส่ง ${o} วัน` }))} />
                  </div>
                  <div>
                    <span className={LABEL}>เริ่ม</span>
                    <ThaiDatePicker value={start} onChange={(v) => setStart(v || todayISO())} min={editing ? undefined : todayISO()} />
                  </div>
                  <div>
                    <span className={LABEL}>ถึง</span>
                    <ThaiDatePicker value={end} onChange={setEnd} min={start} placeholder="ไม่มีวันสิ้นสุด" />
                  </div>
                </div>

                {rule && (
                  <div className="rounded-xl bg-soft border border-line px-3.5 py-3 text-[13px] text-ink">
                    <p className="font-semibold">{forOthers ? assignees.map((id) => { const e = employees.find((x) => x.id === id); return e ? displayName(e) : ''; }).filter(Boolean).join(', ') : 'คุณ'}ต้องส่งงาน{describeRoutine(rule)}{dueTime ? ` ก่อน ${dueTime} น.` : ''}</p>
                    <p className="text-[12.5px] text-ink-2">งานจะเข้ามาให้{offset > 0 ? `ล่วงหน้า ${offset} วัน` : 'เช้าวันที่ต้องส่ง'} ตอน 08:00 น. · ตรงวันหยุดเลื่อนไปวันทำงานถัดไป</p>
                    {next[0]
                      ? <p className="mt-1 text-[12.5px] text-ink-2">ส่งครั้งแรก: <b className="font-semibold text-ink">{thaiDay(next[0].dueDate)}</b></p>
                      : <p className="mt-1 text-[12.5px] text-[#B42318]">ไม่มีวันส่งในช่วงวันที่เลือก</p>}
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-t border-line">
              <p className="text-[12.5px] text-[#B42318] min-w-0">{error}</p>
              <span className="flex gap-2 shrink-0">
                <button type="button" onClick={onClose} className={BTN}>ยกเลิก</button>
                <button type="button" disabled={busy} onClick={save} className={BTN_PRI}><Repeat size={15} /> {busy ? 'กำลังบันทึก…' : editing ? 'บันทึก' : 'ตั้งงานประจำ'}</button>
              </span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}

/** จัดการงาน → แท็บ "งานประจำ": what I set up + what I was given, with รอบถัดไป · pause · edit · delete. */
export function RoutineList() {
  const routines = useRoutines();
  const { employees, currentUser } = useAppData();
  const { holidays } = useHolidays();
  const confirm = useConfirm();
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const me = currentUser?.id ?? '';
  const holidaySet = useMemo(() => new Set(holidays.map((h) => h.date)), [holidays]);
  const names = (ids: string[]) => ids.map((id) => employees.find((e) => e.id === id)).filter(Boolean).map((e) => (e!.id === me ? 'ฉัน' : displayName(e!))).join(', ');

  const nextOf = (r: Routine) => {
    const from = [todayISO(), r.startDate, r.lastRound ? addDaysISO(r.lastRound, 1) : ''].sort().pop()!;
    return upcomingRounds(r.rule, from, r.endDate, 1, r.dueOffsetDays, holidaySet)[0];
  };
  const act = async (r: Routine, fn: () => Promise<unknown>) => {
    setBusyId(r.id); setError('');
    try { await fn(); await reloadRoutines(); } catch (err) { setError(err instanceof ApiError ? err.message : 'ทำรายการไม่สำเร็จ'); } finally { setBusyId(''); }
  };
  const remove = async (r: Routine) => {
    if (!(await confirm({ title: `ลบงานประจำ "${r.title}"?`, message: 'จะไม่สร้างงานรอบใหม่อีก · งานที่สร้างไปแล้วยังอยู่ครบ', confirmLabel: 'ลบงานประจำ', tone: 'danger' }))) return;
    await act(r, () => deleteRoutine(r.id));
  };
  const pause = async (r: Routine) => {
    if (r.active && !(await confirm({ title: `หยุด "${r.title}" ชั่วคราว?`, message: 'จะไม่สร้างงานรอบใหม่จนกว่าจะกดทำต่อ · รอบที่ข้ามไประหว่างหยุดจะไม่ถูกสร้างย้อนหลัง', confirmLabel: 'หยุดชั่วคราว' }))) return;
    await act(r, () => setRoutineActive(r.id, !r.active));
  };

  return (
    <section className="bg-white rounded-2xl border border-line shadow-card overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-[18px] py-3.5 border-b border-line">
        <h2 className="inline-flex items-center gap-2 whitespace-nowrap text-[15px] font-bold text-ink"><Repeat size={16} className="text-ink-3" /> งานประจำ <span className="text-[12.5px] font-normal text-ink-3 tabular-nums">{routines?.length ?? ''}</span></h2>
        <button type="button" onClick={() => openRoutineForm()} className={`${BTN_PRI} whitespace-nowrap`}><Plus size={15} /> ตั้งงานประจำ</button>
      </div>
      {error && <p className="px-[18px] pt-3 text-[12.5px] text-[#B42318]">{error}</p>}
      {routines === null ? (
        <p className="px-6 py-12 text-center text-[13px] text-ink-3">กำลังโหลด…</p>
      ) : routines.length === 0 ? (
        <p className="px-6 py-12 text-center text-[13px] text-ink-3">ยังไม่มีงานประจำ · ตั้งครั้งเดียว ระบบสร้างงานให้ทุกรอบพร้อมแจ้งเตือน</p>
      ) : (
        <ul className="divide-y divide-line">
          {routines.map((r) => {
            const mine = r.createdBy === me;
            const next = r.active ? nextOf(r) : undefined;
            const ended = r.active && !next;
            const st = !r.active ? { l: 'หยุดชั่วคราว', ...TONE.draft } : ended ? { l: 'ครบแล้ว', ...TONE.done } : { l: 'ทำงานอยู่', ...TONE.work };
            return (
              <li key={r.id} className="flex items-start gap-3 px-[18px] py-3.5 max-sm:flex-col max-sm:gap-2">
                <span className="mt-0.5 w-9 h-9 rounded-xl bg-brand-soft flex items-center justify-center shrink-0 max-sm:hidden"><Repeat size={17} className="text-brand-ink" /></span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2 min-w-0">
                    <b className="text-[14px] font-semibold text-ink truncate">{r.title}</b>
                    <span className={PILL} style={{ backgroundColor: st.bg, color: st.fg }}>{st.l}</span>
                  </span>
                  <small className="block text-[12.5px] text-ink-2">ส่งงาน{describeRoutine(r.rule)}{r.dueTime ? ` ก่อน ${r.dueTime} น.` : ''}</small>
                  <small className="block text-[12px] text-ink-3">คนทำ {names(r.assigneeIds) || '—'}{r.reviewerIds.length ? ` · ผู้ตรวจ ${names(r.reviewerIds)}` : ''}{!mine ? ` · ตั้งโดย ${names([r.createdBy])}` : ''}</small>
                  {next && <small className="block text-[12px] text-ink-3">ส่งครั้งถัดไป {formatThaiDateShort(next.dueDate)}{r.endDate ? ` · ถึง ${formatThaiDateShort(r.endDate)}` : ''}</small>}
                </span>
                {mine && (
                  <span className="flex items-center gap-1.5 shrink-0">
                    <button type="button" disabled={busyId === r.id} onClick={() => pause(r)} className={BTN} aria-label={r.active ? 'หยุดชั่วคราว' : 'ทำต่อ'}>
                      {r.active ? <Pause size={14} /> : <Play size={14} />}<span className="max-sm:hidden">{r.active ? 'หยุด' : 'ทำต่อ'}</span>
                    </button>
                    <button type="button" onClick={() => openRoutineForm({ editId: r.id })} className={BTN} aria-label="แก้ไข"><Pencil size={14} /><span className="max-sm:hidden">แก้ไข</span></button>
                    <button type="button" disabled={busyId === r.id} onClick={() => remove(r)} className={`${BTN} text-[#B42318]`} aria-label="ลบ"><Trash2 size={14} /></button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
