import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowRight, Building2, Check, ChevronLeft, ChevronRight, Code2, Megaphone, Package, Pencil,
  ShoppingCart, Users, X, type LucideIcon,
} from 'lucide-react';
import { useAppData } from '../../context/AppDataContext';
import { useEscapeToClose } from '../../lib/useEscapeToClose';
import { BrandMark, Wordmark } from '../brand/Brand';
import { ReviewTemplate, templatesForDivision, useReviewTemplates } from '../../lib/reviewTemplates';

// A project picks one แม่แบบการส่งงาน from the database (2569-12-01): the ones for every ฝ่าย + its own ฝ่าย's.
export type TemplateSelection = ReviewTemplate;
export const selectionTitle = (t: TemplateSelection) => t.name;
export const selectionSteps = (t: TemplateSelection) => t.steps.map((s) => s.label);

// Step chips joined by arrows: ส่งงาน → หัวหน้าทีมตรวจ → ผู้บริหารอนุมัติ
export function StepFlow({ steps, accent }: { steps: string[]; accent: string }) {
  return (
    <ol className="flex flex-wrap items-center gap-x-1 gap-y-1.5">
      {steps.map((s, i) => (
        <li key={s} className="flex items-center gap-1">
          <span className="inline-flex items-center gap-1.5 text-xs text-[#272220] bg-white border border-slate-200 rounded-full pl-1 pr-2.5 py-0.5">
            <span className="w-4.5 h-4.5 rounded-full text-[10px] font-bold text-white flex items-center justify-center" style={{ backgroundColor: accent }}>
              {i + 1}
            </span>
            {s}
          </span>
          {i < steps.length - 1 && <ArrowRight size={12} className="text-slate-500 shrink-0" aria-hidden />}
        </li>
      ))}
    </ol>
  );
}

// An icon per ฝ่าย, picked from its name (the org chart is admin-editable, so no fixed list).
export function divisionIcon(name: string): LucideIcon {
  if (/บริหาร|สนับสนุน|บุคคล/.test(name)) return Users;
  if (/จัดซื้อ|สินค้า|คลัง/.test(name)) return Package;
  if (/ขาย|ปฏิบัติการ/.test(name)) return ShoppingCart;
  if (/การตลาด|ออนไลน์/.test(name)) return Megaphone;
  if (/พัฒนา|ไอที|IT|เทคโนโลยี/i.test(name)) return Code2;
  return Building2;
}

// ── Shared shell for "สร้างโครงการใหม่" (SYNCZAG mockup 2569-11-26): 3 steps — รูปแบบการส่งงาน →
// ข้อมูลโครงการ → ตรวจสอบ. The ฝ่าย comes from the creator (no step for it); only someone without a ฝ่าย
// in the system gets a "เลือกแผนก" page first, which isn't counted as a step. Internally the pages keep
// their old numbers (1 ฝ่าย · 2 รูปแบบ · 3 ข้อมูล · 4 ตรวจสอบ) and the stepper shows them as 1–3.
// รูปแบบการส่งงาน left the wizard (ผู้ใช้ 2569-12-09) — it's picked per task in เพิ่มงาน now. Pages 3–4 show as 1–2.
export const WIZARD_STEPS = ['ข้อมูลโครงการ', 'ตรวจสอบ'];
export const WIZARD_PANEL = 'relative bg-white rounded-[20px] shadow-[0_24px_60px_-20px_rgba(16,24,40,.35)] w-full max-w-4xl mx-4 max-h-[94vh] overflow-hidden flex flex-col';

export function WizardStepper({ current }: { current: 1 | 2 | 3 | 4 }) {
  const cur = Math.max(1, current - 2);
  return (
    <ol className="flex items-center gap-2 sm:gap-3" aria-label="ขั้นตอนสร้างโครงการ">
      {WIZARD_STEPS.map((label, i) => {
        const n = i + 1;
        const done = n < cur;
        const active = n === cur;
        return (
          <li key={label} className={`flex items-center gap-2 sm:gap-3 min-w-0 ${i > 0 ? 'flex-1' : ''}`} aria-current={active ? 'step' : undefined}>
            {i > 0 && <span aria-hidden className={`flex-1 min-w-3 h-0.5 rounded ${n <= cur ? 'bg-brand' : 'bg-line'}`} />}
            <span className="flex items-center gap-2 shrink-0">
              <span className={`w-7 h-7 rounded-full flex items-center justify-center text-[13px] font-semibold shrink-0 ${done ? 'bg-brand-soft text-brand-ink' : active ? 'bg-brand text-white shadow-[0_0_0_4px_rgba(0,102,255,.14)]' : 'bg-soft-2 text-ink-3'}`}>
                {done ? <Check size={14} strokeWidth={3} /> : n}
              </span>
              <span className={`hidden sm:inline text-[13px] font-semibold whitespace-nowrap ${active ? 'text-ink' : done ? 'text-brand-ink' : 'text-ink-3'}`}>{label}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

// subtitle is kept in the signature for the callers but no longer shown (mockup: titles only).
export function WizardHeader({ step, onClose, extra }: { step: 1 | 2 | 3 | 4; title?: string; subtitle?: string; onClose: () => void; extra?: ReactNode }) {
  return (
    <div className="px-5 sm:px-6 pt-4 pb-4 border-b border-line shrink-0">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0 flex items-center gap-3">
          <h2 className="text-[19px] font-bold text-ink leading-tight">สร้างโครงการใหม่</h2>
          {extra}
        </div>
        <button type="button" onClick={onClose} aria-label="ปิด" className="w-9 h-9 rounded-[10px] flex items-center justify-center text-ink-2 hover:bg-soft cursor-pointer shrink-0"><X size={19} /></button>
      </div>
      <div className="mt-4"><WizardStepper current={step} /></div>
    </div>
  );
}

export function StepHeading({ title, icon: Icon }: { n?: number; title: string; subtitle?: string; icon?: LucideIcon }) {
  return (
    <h3 className="flex items-center gap-2 mb-3 text-[15px] font-semibold text-ink">
      {Icon && <Icon size={17} className="text-ink-3" />}{title}
    </h3>
  );
}

interface TemplatePickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  // null = no template (the list couldn't load) → a general project.
  onPick: (selection: TemplateSelection | null, division: string) => void;
  userDivision?: string;
}

const CHIP = 'inline-flex items-center h-6 px-[9px] pb-px rounded-full border text-[12px] leading-none whitespace-nowrap';

// Step 1 (only for someone without a ฝ่าย) picks the ฝ่าย; step 2 picks a template as a card — the same
// card as the รูปแบบการส่งงาน page: name · "ผู้ทำ › ผู้ตรวจที่เลือก" chips. The default one is picked first.
// Steps 3–4 are CreateProjectModal. State survives going back from step 3.
export default function TemplatePickerModal({ isOpen, onClose, onPick, userDivision }: TemplatePickerModalProps) {
  const { orgDivisions } = useAppData();
  const { templates, failed } = useReviewTemplates();
  const divisions = orgDivisions.map((d) => d.name);
  const [step, setStep] = useState<1 | 2>(1);
  const [division, setDivision] = useState<string>('');
  const [pickedId, setPickedId] = useState<string | null>(null);
  useEscapeToClose(isOpen, onClose);
  const ownDivision = Boolean(userDivision && divisions.includes(userDivision));
  useEffect(() => {
    if (division) return;
    if (ownDivision) { setDivision(userDivision!); setStep(2); } else setDivision(divisions[0] ?? '');
  }, [divisions.join('|'), userDivision]); // eslint-disable-line react-hooks/exhaustive-deps

  const options = templatesForDivision(templates ?? [], division);
  const picked = options.find((t) => t.id === pickedId) ?? options[0] ?? null;
  const canNext = step === 1 ? Boolean(division) : templates !== null;

  const next = () => {
    if (!canNext) return;
    if (step === 1) { setStep(2); return; }
    onPick(picked, division);
  };

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <motion.div key="template-picker" className="fixed inset-0 z-50 flex items-center justify-center">
          <motion.div className="absolute inset-0 bg-black/25 backdrop-blur-sm" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} />
          <motion.div
            initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 320, damping: 28 }}
            role="dialog" aria-modal="true" aria-label="สร้างโครงการใหม่" className={WIZARD_PANEL}
          >
            <WizardHeader step={step} onClose={onClose} />

            <div className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-6 py-5">
              {step === 1 ? (
                <>
                  <StepHeading title="โครงการนี้เป็นของฝ่ายไหน" />
                  <div role="radiogroup" aria-label="แผนก" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                    {orgDivisions.map((d) => {
                      const Icon = divisionIcon(d.name);
                      const active = d.name === division;
                      return (
                        <button key={d.name} type="button" role="radio" aria-checked={active}
                          onClick={() => { if (d.name !== division) setPickedId(null); setDivision(d.name); }}
                          onDoubleClick={() => { if (d.name !== division) setPickedId(null); setDivision(d.name); setStep(2); }}
                          className={`text-left rounded-2xl border p-4 flex items-center gap-3.5 cursor-pointer transition-colors ${active ? 'border-brand bg-brand-soft shadow-[0_0_0_1px_var(--color-brand)]' : 'border-line bg-white hover:border-line-2'}`}>
                          <Icon size={30} strokeWidth={1.6} className="shrink-0 text-ink" />
                          <span className="w-px self-stretch bg-line" aria-hidden />
                          <span className="min-w-0 flex-1"><span className="block text-[15px] font-bold text-ink leading-snug">{d.name}</span></span>
                          <span className={`w-5 h-5 rounded-full border-2 shrink-0 flex items-center justify-center ${active ? 'border-brand' : 'border-line-2'}`}>
                            {active && <span className="w-2.5 h-2.5 rounded-full bg-brand" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  {divisions.length === 0 && <p className="text-sm text-ink-3">ยังไม่มีโครงสร้างองค์กรในระบบ</p>}
                </>
              ) : (
                <>
                  <p className="mb-4 text-[13px] text-ink-3">
                    แผนก: <b className="font-semibold text-ink">{division}</b>{ownDivision ? ' (ตามผู้สร้าง)' : ''}
                    {!ownDivision && <button type="button" onClick={() => setStep(1)} className="ml-2 inline-flex items-center gap-1 text-[12.5px] font-semibold text-ink-3 hover:text-ink underline underline-offset-2 cursor-pointer"><Pencil size={12} /> เปลี่ยน</button>}
                  </p>
                  <StepHeading title="เลือกรูปแบบการส่งงาน" />
                  {templates === null ? <p className="text-[13px] text-ink-3">กำลังโหลดแม่แบบ…</p>
                    : options.length === 0 ? (
                      <p className="rounded-xl border border-dashed border-line-2 px-4 py-6 text-center text-[13px] text-ink-3">{failed ? 'โหลดแม่แบบไม่สำเร็จ · สร้างเป็นโครงการทั่วไปได้' : 'ยังไม่มีแม่แบบ · สร้างเป็นโครงการทั่วไปได้'}</p>
                    ) : (
                    <div role="radiogroup" aria-label="รูปแบบการส่งงาน" className="grid gap-3 grid-cols-[repeat(auto-fill,minmax(260px,1fr))] max-sm:grid-cols-1">
                      {options.map((t) => {
                        const active = picked?.id === t.id;
                        const reviews = t.steps.filter((x) => x.role === 'review').length;
                        return (
                          <button key={t.id} type="button" role="radio" aria-checked={active} onClick={() => setPickedId(t.id)} onDoubleClick={() => onPick(t, division)}
                            className={`flex flex-col gap-3 text-left p-4 rounded-[14px] border cursor-pointer transition-colors ${active ? 'border-brand bg-brand-soft shadow-[0_0_0_1px_var(--color-brand)]' : 'border-line bg-white hover:border-line-2'}`}>
                            <span className="flex items-center gap-2">
                              <b className="min-w-0 flex-1 text-[15px] font-semibold text-ink">{t.name}</b>
                              {t.isDefault && <em className="not-italic text-[11px] font-semibold text-brand-ink bg-white px-2 py-0.5 rounded-full">ค่าเริ่มต้น</em>}
                              <span className={`w-5 h-5 rounded-full border-2 shrink-0 flex items-center justify-center ${active ? 'border-brand' : 'border-line-2'}`}>
                                {active && <span className="w-2.5 h-2.5 rounded-full bg-brand" />}
                              </span>
                            </span>
                            <span className="flex flex-wrap items-center gap-1">
                              <span className={`${CHIP} bg-soft border-soft text-ink-2`}>ผู้ทำ</span>
                              {Array.from({ length: reviews }, (_, i) => (
                                <span key={i} className="contents"><ChevronRight size={12} className="shrink-0 text-ink-3" /><span className={`${CHIP} bg-white border-line-2 text-ink`}>ผู้ตรวจที่เลือก</span></span>
                              ))}
                            </span>
                            <small className="text-[12px] text-ink-3">{t.department ?? 'ใช้ได้ทุกฝ่าย'}</small>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="flex items-center justify-between gap-3 px-5 sm:px-6 py-3.5 border-t border-line shrink-0">
              {step === 2 && !ownDivision ? (
                <button type="button" onClick={() => setStep(1)} className="h-10 px-4 rounded-[10px] border border-line-2 bg-white text-[13.5px] font-semibold text-ink hover:bg-soft inline-flex items-center gap-1.5 cursor-pointer">
                  <ChevronLeft size={18} /> ย้อนกลับ
                </button>
              ) : (
                <button type="button" onClick={onClose} className="h-10 px-4 rounded-[10px] border border-line-2 bg-white text-[13.5px] font-semibold text-ink hover:bg-soft cursor-pointer">ยกเลิก</button>
              )}
              <button type="button" onClick={next} disabled={!canNext}
                className="h-10 px-5 rounded-[10px] bg-brand hover:bg-brand-hover text-white text-[13.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed">
                {step === 2 && !picked ? 'สร้างเป็นโครงการทั่วไป' : 'ถัดไป'} <ChevronRight size={18} />
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
