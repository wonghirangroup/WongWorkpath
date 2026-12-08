import { Check } from 'lucide-react';
import { useCompanies } from '../../lib/companies';

// บริษัท (sql/066) — the small tags shown wherever a project's name is, and the picker in the project forms.

/** Tags for a project's companies (nothing when it has none). */
export function CompanyTags({ ids, className = '' }: { ids?: string[]; className?: string }) {
  const companies = useCompanies();
  const shown = (ids ?? []).map((id) => companies.find((c) => c.id === id)).filter((c): c is NonNullable<typeof c> => !!c);
  if (!shown.length) return null;
  return (
    <span className={`inline-flex flex-wrap items-center gap-1 align-middle ${className}`}>
      {shown.map((c) => (
        <span key={c.id} className="inline-flex items-center gap-1 h-5 px-1.5 rounded-md border border-line bg-white text-[11px] font-semibold text-ink-2 whitespace-nowrap">
          <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: c.color }} aria-hidden />
          {c.name}
        </span>
      ))}
    </span>
  );
}

/** Choose any number of companies — every company is a chip you tick on or off. */
export function CompanyPicker({ value, onChange, id }: { value: string[]; onChange: (ids: string[]) => void; id?: string }) {
  const companies = useCompanies();
  if (!companies.length) return <p id={id} className="text-[12.5px] text-[#6F6F6F] py-2">ยังไม่มีรายชื่อบริษัท · แอดมินหรือผู้บริหารเพิ่มได้ที่ โครงสร้างองค์กร</p>;
  const toggle = (cid: string) => onChange(value.includes(cid) ? value.filter((x) => x !== cid) : [...value, cid]);
  return (
    <div id={id} role="group" className="flex flex-wrap gap-1.5">
      {companies.map((c) => {
        const on = value.includes(c.id);
        return (
          <button key={c.id} type="button" aria-pressed={on} onClick={() => toggle(c.id)}
            className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-[10px] border text-[13px] cursor-pointer transition-colors ${on ? 'border-brand bg-brand-soft text-brand-ink font-semibold' : 'border-line-2 bg-white text-ink-2 hover:bg-soft'}`}>
            {on ? <Check size={14} /> : <span className="w-2 h-2 rounded-full" style={{ backgroundColor: c.color }} aria-hidden />}
            {c.name}
          </button>
        );
      })}
    </div>
  );
}
