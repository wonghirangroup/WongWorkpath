import { useState } from 'react';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { ApiError, Company, createCompany, deleteCompany, updateCompany } from '../../lib/api';
import { reloadCompanies, useCompanies } from '../../lib/companies';
import { useAppData } from '../../context/AppDataContext';
import { useConfirm } from '../../context/ConfirmContext';
import { BTN, BTN_PRI, CARD, CARD_H, CARD_TITLE } from '../ui/wp';

// โครงสร้างองค์กร → บริษัท (sql/066): the list projects are tagged with. Admin / superadmin / ผู้บริหาร.
const COLORS = ['#0066FF', '#00A99D', '#7C3AED', '#E0A21B', '#E0566F', '#2563EB', '#15803D', '#475569'];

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

// On the บริษัท page (ผู้ใช้ 9 ธ.ค.) a row is also picked to list its projects beside it.
export default function CompaniesPanel({ selectedId, onSelect, className = 'max-w-3xl' }: { selectedId?: string; onSelect?: (id: string) => void; className?: string } = {}) {
  const companies = useCompanies();
  const { projects } = useAppData();
  const confirm = useConfirm();
  const [name, setName] = useState('');
  const [color, setColor] = useState(COLORS[0]);
  const [editing, setEditing] = useState<Company | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const used = (id: string) => projects.filter((p) => p.companyIds?.includes(id)).length;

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
    const n = used(c.id);
    if (!(await confirm({ title: `ลบบริษัท "${c.name}"?`, message: n ? `แท็กนี้จะถูกเอาออกจาก ${n} โครงการ` : 'ยังไม่มีโครงการใช้', confirmLabel: 'ลบ', tone: 'danger' }))) return;
    await run(() => deleteCompany(c.id));
  };

  return (
    <section className={`${CARD} ${className}`}>
      <div className={CARD_H}><h2 className={CARD_TITLE}>บริษัท</h2><span className="text-[12.5px] text-ink-3">{companies.length} บริษัท</span></div>
      <div className="p-4 sm:p-5 space-y-4">
        <p className="text-[12.5px] text-[#6F6F6F]">ใช้ติดแท็กโครงการ 1 โครงการเลือกได้หลายบริษัท</p>
        <form onSubmit={(e) => { e.preventDefault(); add(); }} className="flex flex-wrap items-center gap-2">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="ชื่อบริษัท" aria-label="ชื่อบริษัทใหม่" maxLength={120}
            className="flex-1 min-w-[180px] h-10 px-3 text-[13.5px] border border-line-2 rounded-[10px] placeholder:text-[#767676] focus:outline-none focus:border-brand" />
          <ColorDots value={color} onChange={setColor} />
          <button type="submit" className={BTN_PRI} disabled={busy || !name.trim()}><Plus size={15} /> เพิ่มบริษัท</button>
        </form>
        {error && <p role="alert" className="text-[13px] text-[#B42318] bg-[#FDF2F3] rounded-[10px] px-3.5 py-2.5">{error}</p>}
        {companies.length === 0 ? (
          <p className="text-[13px] text-ink-3 py-4 text-center">ยังไม่มีบริษัท</p>
        ) : (
          <ul className="divide-y divide-line border border-line rounded-[12px]">
            {companies.map((c) => (
              <li key={c.id} className={`flex flex-wrap items-center gap-3 px-3.5 py-2.5 ${onSelect && selectedId === c.id ? 'bg-brand-soft' : ''}`}>
                {editing?.id === c.id ? (
                  <>
                    <input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} aria-label="ชื่อบริษัท" maxLength={120} autoFocus
                      onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEditing(null); }}
                      className="flex-1 min-w-[160px] h-9 px-3 text-[13.5px] border border-line-2 rounded-[10px] focus:outline-none focus:border-brand" />
                    <ColorDots value={editing.color} onChange={(col) => setEditing({ ...editing, color: col })} />
                    <button type="button" className={BTN} onClick={() => setEditing(null)} aria-label="ยกเลิก"><X size={15} /></button>
                    <button type="button" className={BTN_PRI} onClick={save} disabled={busy || !editing.name.trim()}><Check size={15} /> บันทึก</button>
                  </>
                ) : (
                  <>
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: c.color }} aria-hidden />
                    {onSelect
                      ? <button type="button" onClick={() => onSelect(c.id)} aria-pressed={selectedId === c.id} className="flex-1 min-w-0 truncate text-left text-[13.5px] font-semibold text-ink hover:text-brand cursor-pointer">{c.name}</button>
                      : <span className="flex-1 min-w-0 truncate text-[13.5px] font-semibold text-ink">{c.name}</span>}
                    <span className="text-[12px] text-ink-3 tabular-nums">{used(c.id) ? `${used(c.id)} โครงการ` : 'ยังไม่มีโครงการ'}</span>
                    <button type="button" onClick={() => setEditing(c)} aria-label={`แก้ ${c.name}`} className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-3 hover:text-ink hover:bg-soft cursor-pointer"><Pencil size={15} /></button>
                    <button type="button" onClick={() => remove(c)} aria-label={`ลบ ${c.name}`} className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-3 hover:text-[#B42318] hover:bg-[#FDF2F3] cursor-pointer"><Trash2 size={15} /></button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
