import { useEffect, useMemo, useState } from 'react';
import { FileText, Folder, Lock, RotateCcw, Search, Trash2, X } from 'lucide-react';
import { useAppData } from '../context/AppDataContext';
import { CancelledTask, fetchCancelledTasks } from '../lib/api';
import { formatThaiDateTimeShort } from '../lib/datetime';
import { displayName } from '../lib/people';

// ถังขยะ (ผู้ใช้ 2569-12-09, like Google Drive): ONE page in the side menu (/trash) instead of a button on every page.
//  · shows only what you can restore: what you deleted, tasks in projects you own, งานเดี่ยว you created —
//    executives / superadmin see everything (same rule as the server's restore action)
//  · each item stays TRASH_DAYS days, then leaves the trash (the server stops listing / restoring it — nothing
//    is erased from the table)
//  · filter by where it came from (a project / งานเดี่ยว / งานส่วนตัว) + search by name
export const TRASH_DAYS = 30;
const DAY_MS = 86_400_000;

const daysLeft = (cancelledAt?: string) => {
  if (!cancelledAt) return TRASH_DAYS;
  const at = new Date(cancelledAt.replace(' ', 'T') + '+07:00').getTime();
  return Math.max(0, Math.ceil((at + TRASH_DAYS * DAY_MS - Date.now()) / DAY_MS));
};

export default function TrashView() {
  const { projects, employees, currentUser, handleTaskAction } = useAppData();
  const [items, setItems] = useState<CancelledTask[] | null>(null);
  const [where, setWhere] = useState('all'); // all · standalone · private · a project id
  const [q, setQ] = useState('');
  const [restoring, setRestoring] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    let live = true;
    fetchCancelledTasks().then((d) => { if (live) setItems(d); }).catch(() => { if (live) setItems([]); });
    return () => { live = false; };
  }, []);
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const employeeById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const me = currentUser?.id ?? '';

  // Like Google Drive: your trash holds only what YOU deleted (ผู้ใช้ 2569-12-09 — ผู้บริหาร/เจ้าของโครงการ
  // ไม่เห็นงานที่คนอื่นลบ). Tasks of a closed project can't come back, so they're left out too.
  const canRestore = (t: CancelledTask) => {
    if (!t.cancelledBy || t.cancelledBy !== me) return false;
    const p = t.projectId ? projectById.get(t.projectId) : undefined;
    return !(p && ['completed', 'cancelled'].includes(p.status));
  };
  const mine = (items ?? []).filter(canRestore);
  const isPrivate = (t: CancelledTask) => (t as { visibility?: string }).visibility === 'private';
  const sources = [...new Set(mine.map((t) => t.projectId).filter(Boolean))]
    .map((id) => ({ id, title: projectById.get(id)?.title ?? 'โครงการ' }))
    .sort((a, b) => a.title.localeCompare(b.title, 'th'));
  const term = q.trim().toLowerCase();
  const shown = mine.filter((t) => (where === 'all' ? true : where === 'standalone' ? !t.projectId && !isPrivate(t) : where === 'private' ? isPrivate(t) : t.projectId === where)
    && (!term || t.title.toLowerCase().includes(term) || (projectById.get(t.projectId)?.title ?? '').toLowerCase().includes(term)));

  const restore = async (t: CancelledTask) => {
    setRestoring(t.id); setMsg(null);
    try {
      await handleTaskAction(t.id, 'restore');
      setItems((d) => d?.filter((x) => x.id !== t.id) ?? null);
      setMsg({ ok: true, text: `กู้คืน "${t.title}" แล้ว` });
    } catch (err) { setMsg({ ok: false, text: err instanceof Error ? err.message : 'กู้คืนไม่สำเร็จ' }); }
    finally { setRestoring(''); }
  };

  const selectCls = 'h-9 pl-3 pr-8 rounded-[10px] border border-line-2 bg-white text-[13px] text-ink focus:outline-none focus:border-ink-3 cursor-pointer';
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {/* Phones (ผู้ใช้ 9 ธ.ค.): the source dropdown and the search share one row. */}
        <div className="flex items-center gap-2 max-sm:w-full">
        <select aria-label="มาจาก" value={where} onChange={(e) => setWhere(e.target.value)} className={`${selectCls} max-sm:w-[38%] max-sm:shrink-0 sm:max-w-64`}>
          <option value="all">ทุกที่</option>
          <option value="standalone">งานเดี่ยว</option>
          <option value="private">งานส่วนตัว</option>
          {sources.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
        </select>
        <div className="relative max-sm:flex-1 max-sm:min-w-0 sm:w-72">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-3 pointer-events-none" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหางานหรือโครงการ" aria-label="ค้นหาในถังขยะ"
            className="w-full h-9 pl-9 pr-8 bg-white border border-line-2 rounded-[10px] text-[13px] placeholder:text-[#767676] focus:outline-none focus:border-ink-3" />
          {q && <button type="button" onClick={() => setQ('')} aria-label="ล้างคำค้นหา" className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-3 hover:text-ink cursor-pointer"><X size={14} /></button>}
        </div>
        </div>
        <p className="text-[12.5px] text-ink-3 sm:ml-auto">งานในถังขยะจะหายไปเองเมื่อครบ {TRASH_DAYS} วัน</p>
      </div>

      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`rounded-[10px] px-3.5 py-2.5 text-[13px] font-semibold ${msg.ok ? 'bg-[#E7F6EC] text-[#15803D]' : 'bg-[#FDF2F3] text-[#B42318]'}`}>{msg.text}</p>}

      <section className="bg-white rounded-2xl border border-line shadow-card overflow-hidden">
        {items === null ? <p className="px-5 py-14 text-center text-sm text-ink-3">กำลังโหลด…</p>
          : shown.length === 0 ? (
            <div className="px-5 py-14 flex flex-col items-center gap-2 text-center">
              <span className="w-12 h-12 rounded-2xl bg-soft grid place-items-center text-ink-3"><Trash2 size={22} /></span>
              <p className="text-[14px] font-semibold text-ink">{mine.length === 0 ? 'ถังขยะว่าง' : 'ไม่พบงานที่ตรงกับตัวกรอง'}</p>
              {mine.length === 0 && <p className="text-[12.5px] text-ink-3">งานที่ลบแล้วจะมาอยู่ที่นี่ {TRASH_DAYS} วัน กู้คืนได้ตลอดช่วงนั้น</p>}
            </div>
          ) : (
            <ul className="divide-y divide-line">
              {shown.map((t) => {
                const by = t.cancelledBy ? employeeById.get(t.cancelledBy) : undefined;
                const p = t.projectId ? projectById.get(t.projectId) : undefined;
                const left = daysLeft(t.cancelledAt);
                const Icon = p ? Folder : isPrivate(t) ? Lock : FileText;
                return (
                  <li key={t.id} className="flex items-start sm:items-center gap-3 px-4 sm:px-5 py-3.5">
                    <span className="w-9 h-9 rounded-xl bg-soft grid place-items-center text-ink-3 shrink-0"><Icon size={17} /></span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[14px] font-semibold text-ink break-words">{t.title}</p>
                      <p className="text-[12.5px] text-ink-3">
                        {p ? p.title : isPrivate(t) ? 'งานส่วนตัว' : 'งานเดี่ยว'} · ลบโดย {by ? displayName(by) : '—'}{t.cancelledAt ? ` · ${formatThaiDateTimeShort(t.cancelledAt)}` : ''}
                      </p>
                      {t.cancelledReason && <p className="mt-0.5 text-[12.5px] text-ink-2 break-words">เหตุผล: {t.cancelledReason}</p>}
                    </div>
                    <div className="flex max-sm:flex-col items-end sm:items-center gap-2 shrink-0">
                      <span className={`text-[12px] tabular-nums whitespace-nowrap ${left <= 3 ? 'text-[#B42318] font-semibold' : 'text-ink-3'}`}>{left === 0 ? 'หายวันนี้' : `เหลือ ${left} วัน`}</span>
                      <button type="button" disabled={!!restoring} onClick={() => restore(t)}
                        className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[9px] border border-line-2 bg-white text-[12.5px] font-semibold text-ink hover:bg-soft cursor-pointer disabled:opacity-50 whitespace-nowrap">
                        <RotateCcw size={14} /> {restoring === t.id ? 'กำลังกู้คืน…' : 'กู้คืน'}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
      </section>
    </div>
  );
}
