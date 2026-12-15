import { Check, Building2 } from 'lucide-react';
import { useCompanies } from '../../lib/companies';

// บริษัท (sql/066) — the small tags shown wherever a project's name is, and the picker in the project forms.

/** Tags for a project's companies (nothing when it has none). */
/** plain = no tinted background, just the icon + name in the company colour, at the surrounding text size (the projects table, my-projects cards — ผู้ใช้ 14 ธ.ค. 2569). */
/** dot = plain, no icon, led by a grey · — sits right after a project name ("test · Smart Jigsaw", ผู้ใช้ 14 ธ.ค. 2569). */
export function CompanyTags({ ids, className = '', plain = false, dot = false }: { ids?: string[]; className?: string; plain?: boolean; dot?: boolean }) {
  if (dot) plain = true;
  const companies = useCompanies();
  const shown = (ids ?? []).map((id) => companies.find((c) => c.id === id)).filter((c): c is NonNullable<typeof c> => !!c);
  if (!shown.length) return null;
  return (
    // ผู้ใช้ 2569-12-15: no box, no tinted background anywhere — the building icon + name in the company's own colour (deepened for contrast).
    <span className={`inline-flex flex-wrap items-center align-middle ${dot ? "gap-1" : "gap-x-3 gap-y-1"} ${className}`}>
      {dot && <span className="text-ink-3 font-normal" aria-hidden>·</span>}
      {shown.map((c) => (
        <span key={c.id} className={`inline-flex items-center gap-1.5 max-w-full ${plain ? 'text-[length:inherit] leading-[inherit]' : 'text-[12px] leading-5'} font-semibold whitespace-nowrap`} title={c.name}
          style={{ color: `color-mix(in srgb, ${c.color} 40%, #0B1B36)` }}>
          {!dot && <Building2 size={13} className="shrink-0" aria-hidden />}
          <span className="truncate">{c.name}</span>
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
