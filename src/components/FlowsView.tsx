import { useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronRight, Copy, Flag, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useAppData } from '../context/AppDataContext';
import { useEscapeToClose } from '../lib/useEscapeToClose';
import { ApiError } from '../lib/api';
import {
  REVIEWER_MODE_LABEL, ReviewStep, ReviewTemplate, ReviewerMode, createReviewTemplate, deleteReviewTemplate, updateReviewTemplate, useReviewTemplates,
} from '../lib/reviewTemplates';
import PeoplePicker from './ui/PeoplePicker';
import { displayName } from '../lib/people';
import { BTN, BTN_PRI } from './ui/wp';

// รูปแบบการส่งงาน (executive only) — mockup 2569-12-01 (v84), real data since sql/055: one quiet line on how it
// works, then cards grouped by ฝ่าย. Each card draws its route as chips "ผู้ทำ › ผู้ตรวจที่เลือก" (the reviewer
// is picked per task, never automatically). A template only says who reviews — the executive step comes from
// the 🚩 flag on a task, so it's never part of a template. Click a card = the edit window.

const ALL = '';
const MAX_STEPS = 5;
const CHIP = 'inline-flex items-center h-6 px-[9px] pb-px rounded-full border text-[12px] leading-none whitespace-nowrap';
const FIELD = 'w-full h-10 rounded-[10px] border border-line-2 bg-white px-3 text-[13.5px] text-ink placeholder:text-[#767676] focus:outline-none focus:border-brand';
const FLAG = <Flag size={13} className="inline -mt-0.5 mr-1 text-[#E0566F]" aria-hidden />;

function RouteChips({ steps }: { steps: ReviewStep[] }) {
  const reviews = steps.filter((s) => s.role === 'review').length;
  return (
    <span className="flex flex-wrap items-center gap-1">
      <span className={`${CHIP} bg-soft border-soft text-ink-2`}>ผู้ทำ</span>
      {Array.from({ length: reviews }, (_, i) => (
        <span key={i} className="contents">
          <ChevronRight size={12} className="shrink-0 text-ink-3" />
          <span className={`${CHIP} bg-white border-line-2 text-ink`}>ผู้ตรวจที่เลือก</span>
        </span>
      ))}
    </span>
  );
}

type Draft = { id?: string; name: string; department: string; steps: ReviewStep[]; isDefault: boolean; projectCount: number; taskCount: number; reviewerMode: ReviewerMode; reviewerIds: string[]; autoFlag: boolean };
const blank = (): Draft => ({ name: '', department: ALL, steps: [{ label: 'ส่งงาน', role: 'work' }, { label: 'ตรวจงาน', role: 'review' }], isDefault: false, projectCount: 0, taskCount: 0, reviewerMode: 'pick', reviewerIds: [], autoFlag: false });
const fromTemplate = (t: ReviewTemplate): Draft => ({ id: t.id, name: t.name, department: t.department ?? ALL, steps: t.steps.map((s) => ({ ...s })), isDefault: t.isDefault, projectCount: t.projectCount, taskCount: t.taskCount ?? 0, reviewerMode: t.reviewerMode ?? 'pick', reviewerIds: t.reviewerIds ?? [], autoFlag: !!t.autoFlag });

export default function FlowsView() {
  const { orgDivisions, employees } = useAppData();
  const { templates, failed } = useReviewTemplates();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const close = () => { if (!busy) { setDraft(null); setError(''); setConfirmDelete(false); } };
  useEscapeToClose(Boolean(draft), close);

  const list = templates ?? [];
  const groups = [ALL, ...orgDivisions.map((d) => d.name)]
    .map((g) => [g, list.filter((t) => (t.department ?? ALL) === g)] as const).filter(([, l]) => l.length);
  // A template whose ฝ่าย no longer exists still shows up, under its own name.
  const orphans = list.filter((t) => t.department && !orgDivisions.some((d) => d.name === t.department));
  const allGroups = [...groups, ...Array.from(new Set(orphans.map((t) => t.department!))).map((g) => [g, orphans.filter((t) => t.department === g)] as const)];
  const groupLabel = (g: string) => (g === ALL ? 'ใช้ได้ทุกฝ่าย' : g);

  const edit = (d: Partial<Draft>) => setDraft((cur) => (cur ? { ...cur, ...d } : cur));
  const setStep = (i: number, s: Partial<ReviewStep>) => setDraft((cur) => (cur ? { ...cur, steps: cur.steps.map((x, j) => (j === i ? { ...x, ...s } : x)) } : cur));
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await fn(); setDraft(null); setConfirmDelete(false); }
    catch (err) { setError(err instanceof ApiError ? err.message : 'บันทึกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'); }
    finally { setBusy(false); }
  };
  const input = (d: Draft) => ({ name: d.name.trim(), department: d.department || null, steps: d.steps.map((s) => ({ ...s, label: s.label.trim() })), reviewerMode: 'pick' as const, reviewerIds: [], autoFlag: d.autoFlag });
  const save = () => draft && run(() => (draft.id ? updateReviewTemplate(draft.id, input(draft)) : createReviewTemplate(input(draft))));
  const copy = () => draft && run(() => createReviewTemplate({ ...input(draft), name: `${draft.name.trim()} (สำเนา)` }));
  const remove = () => draft?.id && run(() => deleteReviewTemplate(draft.id!));
  const canSave = Boolean(draft && draft.name.trim());
  const deleteBlock = draft?.isDefault ? 'หมวดค่าเริ่มต้นลบไม่ได้' : draft && draft.projectCount > 0 ? `มีโครงการใช้อยู่ ${draft.projectCount} โครงการ` : '';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] text-ink-3">
          <span>บอกว่างานเกี่ยวกับเรื่องอะไร</span><span className="text-line-2">›</span>
          <span>เลือกตอนเพิ่มงาน</span><span className="text-line-2">›</span>
          <span>ใครตรวจ ตั้งที่ ตั้งค่าโครงการ (ปุ่มเฟือง)</span>
        </p>
        <button type="button" className={BTN_PRI} onClick={() => { setError(''); setDraft(blank()); }}><Plus size={15} /> เพิ่มหมวด</button>
      </div>

      {templates === null ? <p className="text-[13px] text-ink-3">กำลังโหลด…</p>
        : failed && !list.length ? <p className="text-[13px] text-[#B42318]">โหลดหมวดงานไม่สำเร็จ กรุณาลองใหม่อีกครั้ง</p>
        : !list.length ? <p className="text-[13px] text-ink-3">ยังไม่มีหมวดงาน</p>
        : allGroups.map(([g, items]) => (
          <section key={g || 'all'}>
            <h3 className="mb-2.5 text-[14px] font-semibold text-ink">{groupLabel(g)} <small className="ml-1 text-[12px] font-medium text-ink-3 tabular-nums">{items.length}</small></h3>
            <div className="grid gap-3 grid-cols-[repeat(auto-fill,minmax(300px,1fr))] max-sm:grid-cols-1">
              {items.map((t) => (
                <button key={t.id} type="button" onClick={() => { setError(''); setDraft(fromTemplate(t)); }}
                  className="group flex flex-col gap-3.5 text-left p-4 bg-white border border-line rounded-[14px] cursor-pointer transition-[border-color,box-shadow,transform] duration-150 hover:border-brand hover:-translate-y-px hover:shadow-[0_6px_18px_-10px_rgba(0,102,255,.45)]">
                  <span className="flex items-center gap-2 min-h-6">
                    <b className="text-[15px] font-semibold text-ink">{t.name}</b>
                    {t.isDefault && <em className="not-italic text-[11px] font-semibold text-brand-ink bg-brand-soft px-2 py-0.5 rounded-full">ค่าเริ่มต้น</em>}
                  </span>
                  {t.autoFlag ? <span className="text-[12.5px] text-[#9E3A4B]">{FLAG}ผู้ตรวจผ่านแล้วส่งต่อผู้บริหารตรวจด้วย</span> : <span className="text-[12.5px] text-ink-3">งานทั่วไป</span>}
                  <span className="mt-auto flex items-center justify-between pt-3 border-t border-line text-[12.5px] text-ink-3">
                    <span>{t.taskCount ? <>ใช้อยู่ <b className="font-semibold text-ink tabular-nums">{t.taskCount}</b> งาน</> : 'ยังไม่มีงานใช้'}</span>
                    <span className="inline-flex items-center gap-1 font-semibold text-ink-2 group-hover:text-brand"><Pencil size={14} /> แก้ไข</span>
                  </span>
                </button>
              ))}
            </div>
          </section>
        ))}

      {createPortal(
        <AnimatePresence>
          {draft && (
            <motion.div className="fixed inset-0 z-50 flex items-center justify-center p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <div className="absolute inset-0 bg-[rgba(15,19,26,.42)]" onClick={close} />
              <motion.div role="dialog" aria-modal="true" aria-label={draft.id ? 'แก้ไขหมวดงาน' : 'เพิ่มหมวดงาน'} initial={{ y: 12, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 8, opacity: 0 }} transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                className="relative w-full max-w-xl max-h-[90vh] flex flex-col bg-white rounded-[18px] shadow-2xl overflow-hidden">
                <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-line">
                  <div className="min-w-0">
                    <h2 className="text-[18px] font-bold text-ink">{draft.id ? 'แก้ไขหมวดงาน' : 'เพิ่มหมวดงาน'}</h2>
                    {draft.id && <p className="text-[12.5px] text-ink-3">{draft.taskCount ? `ใช้อยู่ ${draft.taskCount} งาน · ` : ''}แก้แล้วมีผลกับงานที่เพิ่มใหม่</p>}
                  </div>
                  <button type="button" onClick={close} aria-label="ปิด" className="w-9 h-9 rounded-[10px] flex items-center justify-center text-ink-2 hover:bg-soft cursor-pointer"><X size={19} /></button>
                </div>

                <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="block"><span className="block mb-1.5 text-[12.5px] font-semibold text-ink">ชื่อหมวด</span>
                      <input className={FIELD} value={draft.name} onChange={(e) => edit({ name: e.target.value })} placeholder="เช่น การประชุม, ทดสอบระบบ" maxLength={120} autoFocus={!draft.id} /></label>
                    <label className="block"><span className="block mb-1.5 text-[12.5px] font-semibold text-ink">ฝ่ายที่ใช้</span>
                      <select className={FIELD} value={draft.department} onChange={(e) => edit({ department: e.target.value })}>
                        <option value={ALL}>ใช้ได้ทุกฝ่าย</option>
                        {orgDivisions.map((d) => <option key={d.name} value={d.name}>{d.name}</option>)}
                      </select></label>
                  </div>

                  <label className="flex items-center gap-2 text-[13px] text-ink cursor-pointer">
                    <input type="checkbox" className="w-4 h-4 accent-[#0066FF]" checked={draft.autoFlag} onChange={(e) => edit({ autoFlag: e.target.checked })} />
                    {FLAG}ติดธงสำคัญ · ผู้ตรวจผ่านแล้วส่งต่อผู้บริหาร
                  </label>

                  {error && <p role="alert" className="text-[13px] text-[#B42318] bg-[#FDF2F3] rounded-[10px] px-3.5 py-2.5">{error}</p>}
                  {confirmDelete && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[#FDF2F3] px-3.5 py-2.5 text-[13px] text-[#B42318]">
                      ลบหมวด "{draft.name}" ถาวร? งานที่ใช้หมวดนี้อยู่จะไม่มีหมวด
                      <span className="flex gap-2">
                        <button type="button" className={BTN} onClick={() => setConfirmDelete(false)} disabled={busy}>ยกเลิก</button>
                        <button type="button" onClick={remove} disabled={busy} className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[10px] bg-[#D92D20] hover:bg-[#B42318] text-white text-[13px] font-semibold cursor-pointer disabled:opacity-50">ลบถาวร</button>
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-t border-line">
                  {draft.id ? (
                    <button type="button" title={deleteBlock || undefined} disabled={busy || Boolean(deleteBlock)} onClick={() => setConfirmDelete(true)}
                      className={`${BTN} !text-[#B42318] disabled:!text-ink-3`}><Trash2 size={14} /> ลบหมวด</button>
                  ) : <span />}
                  <span className="flex gap-2">
                    {draft.id && <button type="button" className={BTN} onClick={copy} disabled={busy || !canSave}><Copy size={14} /> ทำสำเนา</button>}
                    <button type="button" className={BTN_PRI} onClick={save} disabled={busy || !canSave}>{busy ? 'กำลังบันทึก…' : 'บันทึก'}</button>
                  </span>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </div>
  );
}
