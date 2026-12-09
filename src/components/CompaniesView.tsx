import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Check, ChevronDown, ChevronRight, Folder, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useAppData } from '../context/AppDataContext';
import { useConfirm } from '../context/ConfirmContext';
import { ApiError, Company, createCompany, deleteCompany, updateCompany } from '../lib/api';
import { reloadCompanies, useCompanies } from '../lib/companies';
import { displayName } from '../lib/people';
import { STATUS_LABEL, STATUS_PILL } from './projectBoard/statusMeta';
import { BTN, BTN_PRI, CARD, CARD_TITLE } from './ui/wp';
import type { ProjectRow } from './projectBoard/types';

// เมนู "บริษัท" (ผู้ใช้ 9 ธ.ค. 2569): one list of the group's companies — click a company and its projects slide down
// under it (ผู้ใช้: แบบสองฝั่งดูงง). Executives + admins add / rename / delete companies here.
const COLORS = ['#0066FF', '#00A99D', '#7C3AED', '#E0A21B', '#E0566F', '#2563EB', '#15803D', '#475569'];
const NONE = '__none__';

function ColorDots({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <span role="radiogroup" aria-label="สีแท็ก" className="flex items-center gap-1">
      {COLORS.map((c) => (
        <button key={c} type="button" role="radio" aria-checked={value === c} aria-label={c} onClick={() => onChange(c)}
          className={`w-5 h-5 rounded-full cursor-pointer ${value === c ? 'ring-2 ring-offset-1 ring-ink' : ''}`} style={{ backgroundColor: c }} />
      ))}
    </span>
  );
}

export default function CompaniesView() {
  const companies = useCompanies();
  const { projects, projectTasks, employees, currentUser, setTaskSelectedProjectId } = useAppData();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const reduce = useReducedMotion();
  const [openId, setOpenId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [color, setColor] = useState(COLORS[0]);
  const [editing, setEditing] = useState<Company | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Admin / Super Admin have no project screens — they see the list but can't open a project.
  const canOpen = currentUser?.accountType === 'executive';

  const live = projects.filter((p) => p.status !== 'cancelled');
  const projectsOf = (id: string) => live
    .filter((p) => (id === NONE ? !(p.companyIds?.length) : p.companyIds?.includes(id)))
    .sort((a, b) => a.title.localeCompare(b.title, 'th'));
  const progressOf = (id: string) => {
    const ts = projectTasks.filter((t) => t.projectId === id && !t.parentTaskId);
    return ts.length ? Math.round((ts.filter((t) => t.status === 'done').length / ts.length) * 100) : null;
  };
  const owners = (ids: string[]) => ids.map((id) => employees.find((e) => e.id === id)).filter(Boolean).map((e) => displayName(e!)).join(', ') || '—';

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await fn(); await reloadCompanies(); return true; }
    catch (err) { setError(err instanceof ApiError ? err.message : 'บันทึกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'); return false; }
    finally { setBusy(false); }
  };
  const add = async () => {
    if (!name.trim()) return;
    if (await run(() => createCompany({ name: name.trim(), color }))) { setName(''); setColor(COLORS[(companies.length + 1) % COLORS.length]); }
  };
  const save = async () => {
    if (!editing?.name.trim()) return;
    if (await run(() => updateCompany(editing.id, { name: editing.name.trim(), color: editing.color }))) setEditing(null);
  };
  const remove = async (c: Company) => {
    const n = projectsOf(c.id).length;
    if (!(await confirm({ title: `ลบบริษัท "${c.name}"?`, message: n ? `แท็กนี้จะถูกเอาออกจาก ${n} โครงการ (โครงการไม่ถูกลบ)` : 'ยังไม่มีโครงการใช้บริษัทนี้', confirmLabel: 'ลบบริษัท', tone: 'danger' }))) return;
    await run(() => deleteCompany(c.id));
  };

  const projectList = (list: ProjectRow[]) => list.length === 0 ? (
    <p className="px-4 py-4 text-[12.5px] text-ink-3">ยังไม่มีโครงการ · ติดแท็กบริษัทได้ตอนสร้างหรือแก้ไขโครงการ</p>
  ) : (
    <ul className="divide-y divide-line">
      {list.map((p) => {
        const pct = progressOf(p.id);
        const pill = STATUS_PILL[p.status];
        const body = (
          <>
            <span className="w-8 h-8 shrink-0 rounded-lg bg-white border border-line text-ink-3 flex items-center justify-center"><Folder size={15} /></span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2 min-w-0">
                <b className="truncate text-[13.5px] font-semibold text-ink">{p.title}</b>
                <span className="shrink-0 rounded-full px-2 py-px text-[11.5px] font-medium" style={{ backgroundColor: pill?.bg, color: pill?.text }}>{STATUS_LABEL[p.status]}</span>
              </span>
              <span className="block text-[12px] text-ink-3 truncate">{p.code} · ผู้รับผิดชอบหลัก {owners(p.ownerEmployeeIds ?? [])}</span>
            </span>
            <span className="shrink-0 text-[12.5px] text-ink-2 tabular-nums">{pct === null ? 'ยังไม่มีงาน' : `เสร็จ ${pct}%`}</span>
            {canOpen && <ChevronRight size={16} className="shrink-0 text-ink-3" />}
          </>
        );
        return (
          <li key={p.id}>
            {canOpen
              ? <button type="button" onClick={() => { setTaskSelectedProjectId(p.id); navigate('/tasks'); }} className="w-full flex items-center gap-3 px-4 py-2.5 text-left hover:bg-white cursor-pointer">{body}</button>
              : <div className="flex items-center gap-3 px-4 py-2.5">{body}</div>}
          </li>
        );
      })}
    </ul>
  );

  const untagged = projectsOf(NONE);
  const rows: { id: string; company?: Company }[] = [...companies.map((c) => ({ id: c.id, company: c })), ...(untagged.length ? [{ id: NONE }] : [])];

  const tagged = live.filter((p) => (p.companyIds?.length ?? 0) > 0);
  const stats = [
    { label: 'บริษัทในเครือ', n: companies.length, unit: 'บริษัท', dot: '#0066FF' },
    { label: 'โครงการที่ติดแท็กบริษัท', n: tagged.length, unit: 'โครงการ', dot: '#00A99D' },
    { label: 'กำลังดำเนินการ', n: tagged.filter((p) => p.status === 'in_progress').length, unit: 'โครงการ', dot: '#2563EB' },
    { label: 'ยังไม่ระบุบริษัท', n: untagged.length, unit: 'โครงการ', dot: '#94A3B8' },
  ];
  // Average of the projects' "งานเสร็จ %" — projects without tasks don't count.
  const avgOf = (list: ProjectRow[]) => {
    const v = list.map((p) => progressOf(p.id)).filter((x): x is number => x !== null);
    return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null;
  };

  return (
    <div className="space-y-4">
      {/* Summary — display only (CLAUDE.md §9.2) */}
      <section className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        {stats.map((x) => (
          <div key={x.label} className={`${CARD} px-4 py-3.5`}>
            <span className="flex items-center gap-2 text-[12.5px] text-ink-2"><i className="w-2 h-2 rounded-full" style={{ backgroundColor: x.dot }} />{x.label}</span>
            <span className="mt-1 flex items-baseline gap-1.5"><b className="text-[28px] font-semibold text-ink tabular-nums">{x.n}</b><small className="text-[12.5px] text-ink-3">{x.unit}</small></span>
          </div>
        ))}
      </section>

      <section className={`${CARD} overflow-hidden`}>
        <div className="flex flex-wrap items-center justify-between gap-3 px-[18px] pt-4 pb-3.5 border-b border-line">
          <h2 className={CARD_TITLE}>บริษัทในเครือ <small className="ml-1 text-[12.5px] font-medium text-ink-3 tabular-nums">{companies.length}</small></h2>
          <form onSubmit={(e) => { e.preventDefault(); add(); }} className="flex flex-wrap items-center gap-2.5 max-sm:w-full">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="ชื่อบริษัทใหม่" aria-label="ชื่อบริษัทใหม่" maxLength={120}
              className="w-64 max-sm:w-full h-9 px-3 text-[13px] border border-line-2 rounded-[10px] placeholder:text-[#767676] focus:outline-none focus:border-brand" />
            <ColorDots value={color} onChange={setColor} />
            <button type="submit" className={BTN_PRI} disabled={busy || !name.trim()}><Plus size={15} /> เพิ่มบริษัท</button>
          </form>
        </div>
        {error && <p role="alert" className="mx-[18px] mt-3 text-[13px] text-[#B42318] bg-[#FDF2F3] rounded-[10px] px-3.5 py-2.5">{error}</p>}
        <div className="hidden md:grid grid-cols-[minmax(0,1fr)_200px_110px_76px] gap-4 px-[18px] pl-[62px] py-2 bg-soft/70 border-b border-line text-[12px] font-medium text-ink-3">
          <span>บริษัท</span><span>ความคืบหน้าเฉลี่ย</span><span className="text-right">โครงการ</span><span />
        </div>
        {rows.length === 0 ? (
          <p className="px-5 py-10 text-center text-[13px] text-ink-3">ยังไม่มีบริษัท</p>
        ) : (
          <ul className="divide-y divide-line">
            {rows.map(({ id, company: c }) => {
              const list = projectsOf(id);
              const open = openId === id;
              const avg = avgOf(list);
              const running = list.filter((p) => p.status === 'in_progress').length;
              const done = list.filter((p) => p.status === 'completed').length;
              return (
                <li key={id}>
                  {c && editing?.id === c.id ? (
                    <div className="flex flex-wrap items-center gap-2.5 px-[18px] py-3">
                      <input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} aria-label="ชื่อบริษัท" maxLength={120} autoFocus
                        onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEditing(null); }}
                        className="flex-1 min-w-[160px] h-9 px-3 text-[13.5px] border border-line-2 rounded-[10px] focus:outline-none focus:border-brand" />
                      <ColorDots value={editing.color} onChange={(col) => setEditing({ ...editing, color: col })} />
                      <button type="button" className={BTN} onClick={() => setEditing(null)} aria-label="ยกเลิก"><X size={15} /></button>
                      <button type="button" className={BTN_PRI} onClick={save} disabled={busy || !editing.name.trim()}><Check size={15} /> บันทึก</button>
                    </div>
                  ) : (
                    <div className={`flex md:grid md:grid-cols-[minmax(0,1fr)_200px_110px_76px] items-center gap-4 pr-[18px] transition-colors ${open ? 'bg-brand-soft/50' : 'hover:bg-soft/60'}`}>
                      <button type="button" onClick={() => setOpenId(open ? null : id)} aria-expanded={open}
                        className="min-w-0 flex-1 flex items-center gap-3 pl-[18px] py-3.5 text-left cursor-pointer">
                        <ChevronDown size={17} className={`shrink-0 text-ink-3 transition-transform ${open ? '' : '-rotate-90'}`} />
                        <span className="w-9 h-9 shrink-0 rounded-[10px] flex items-center justify-center text-white text-[14px] font-semibold" style={{ backgroundColor: c?.color ?? '#CBD5E1' }} aria-hidden>{c ? c.name.trim().charAt(0) : '?'}</span>
                        <span className="min-w-0">
                          <b className={`block truncate text-[14px] font-semibold ${c ? 'text-ink' : 'text-ink-2'}`}>{c ? c.name : 'ยังไม่ระบุบริษัท'}</b>
                          <small className="block truncate text-[12px] text-ink-3">{list.length ? `กำลังดำเนินการ ${running} · เสร็จสิ้น ${done}` : 'ยังไม่มีโครงการ'}</small>
                        </span>
                      </button>
                      <span className="max-md:hidden flex items-center gap-2.5">
                        <span className="flex-1 h-1.5 rounded-full bg-soft-2 overflow-hidden"><span className="block h-full rounded-full bg-brand" style={{ width: `${avg ?? 0}%` }} /></span>
                        <span className="w-10 text-right text-[12.5px] text-ink-2 tabular-nums">{avg === null ? '—' : `${avg}%`}</span>
                      </span>
                      <span className="shrink-0 text-right text-[13px] text-ink tabular-nums"><b className="font-semibold">{list.length}</b> <span className="text-ink-3 text-[12px] max-sm:hidden">โครงการ</span></span>
                      <span className="shrink-0 flex items-center justify-end gap-0.5">
                        {c && <>
                          <button type="button" onClick={() => setEditing(c)} aria-label={`แก้ ${c.name}`} className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-3 hover:text-ink hover:bg-soft-2 cursor-pointer"><Pencil size={15} /></button>
                          <button type="button" onClick={() => remove(c)} aria-label={`ลบ ${c.name}`} className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-3 hover:text-[#B42318] hover:bg-[#FDF2F3] cursor-pointer"><Trash2 size={15} /></button>
                        </>}
                      </span>
                    </div>
                  )}
                  <AnimatePresence initial={false}>
                    {open && (
                      <motion.div key="body" initial={reduce ? false : { height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={reduce ? undefined : { height: 0, opacity: 0 }}
                        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }} className="overflow-hidden bg-soft/60 border-t border-line md:pl-[44px]">
                        {projectList(list)}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
