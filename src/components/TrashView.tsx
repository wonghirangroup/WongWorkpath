import { useEffect, useMemo, useState } from 'react';
import { CheckSquare, FileText, Folder, Lock, RotateCcw, Search, Trash2, X } from 'lucide-react';
import { useAppData } from '../context/AppDataContext';
import { useConfirm } from '../context/ConfirmContext';
import { CancelledTask, fetchCancelledTasks, purgeCancelledTasks } from '../lib/api';
import { formatThaiDateTimeShort } from '../lib/datetime';
import { displayName } from '../lib/people';

// ถังขยะ (ผู้ใช้ 2569-12-09 · อัปเดต 2569-12-21 เพิ่มเลือกทั้งหมด + ลบถาวรรายชิ้น/หลายชิ้น):
//  · shows only what YOU deleted (เหมือน Google Drive)
//  · each item stays TRASH_DAYS days, or can be restored / permanently deleted right away
export const TRASH_DAYS = 30;
const DAY_MS = 86_400_000;

const daysLeft = (cancelledAt?: string) => {
  if (!cancelledAt) return TRASH_DAYS;
  const at = new Date(cancelledAt.replace(' ', 'T') + '+07:00').getTime();
  return Math.max(0, Math.ceil((at + TRASH_DAYS * DAY_MS - Date.now()) / DAY_MS));
};

export default function TrashView() {
  const { projects, employees, currentUser, handleTaskAction } = useAppData();
  const confirm = useConfirm();
  const [items, setItems] = useState<CancelledTask[] | null>(null);
  const [where, setWhere] = useState('all'); // all · standalone · private · a project id
  const [q, setQ] = useState('');
  const [busyId, setBusyId] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let live = true;
    fetchCancelledTasks()
      .then((d) => {
        if (live) setItems(d);
      })
      .catch(() => {
        if (live) setItems([]);
      });
    return () => {
      live = false;
    };
  }, []);

  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const employeeById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const me = currentUser?.id ?? '';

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
  const shown = mine.filter(
    (t) =>
      (where === 'all' ? true : where === 'standalone' ? !t.projectId && !isPrivate(t) : where === 'private' ? isPrivate(t) : t.projectId === where) &&
      (!term || t.title.toLowerCase().includes(term) || (projectById.get(t.projectId)?.title ?? '').toLowerCase().includes(term)),
  );

  const shownIds = useMemo(() => shown.map((t) => t.id), [shown]);
  const selectedShownIds = useMemo(() => shownIds.filter((id) => selectedIds.has(id)), [shownIds, selectedIds]);
  const allShownSelected = shownIds.length > 0 && selectedShownIds.length === shownIds.length;

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const enterSelectAll = () => {
    setSelectMode(true);
    setSelectedIds(new Set(shownIds));
  };

  const exitSelectMode = () => {
    setSelectMode(false);
    setSelectedIds(new Set());
  };

  const toggleSelectAll = () => {
    if (allShownSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        shownIds.forEach((id) => next.delete(id));
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        shownIds.forEach((id) => next.add(id));
        return next;
      });
    }
  };

  const restore = async (t: CancelledTask) => {
    if (busyId || bulkBusy) return;
    setBusyId(t.id);
    setMsg(null);
    try {
      await handleTaskAction(t.id, 'restore');
      setItems((d) => d?.filter((x) => x.id !== t.id) ?? null);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(t.id);
        return next;
      });
      setMsg({ ok: true, text: `กู้คืน "${t.title}" แล้ว` });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'กู้คืนไม่สำเร็จ' });
    } finally {
      setBusyId('');
    }
  };

  const deleteOne = async (t: CancelledTask) => {
    if (busyId || bulkBusy) return;
    const ok = await confirm({
      title: 'ลบถาวรจากถังขยะ?',
      message: `ต้องการลบ "${t.title}" ออกจากระบบอย่างถาวรใช่หรือไม่? การลบถาวรจะไม่สามารถกู้คืนได้อีก`,
      confirmLabel: 'ลบถาวร',
      tone: 'danger',
    });
    if (!ok) return;
    setBusyId(t.id);
    setMsg(null);
    try {
      const { deletedIds } = await purgeCancelledTasks([t.id]);
      const removed = new Set(deletedIds);
      setItems((d) => d?.filter((x) => !removed.has(x.id)) ?? null);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        deletedIds.forEach((id) => next.delete(id));
        return next;
      });
      setMsg({ ok: true, text: `ลบ "${t.title}" ถาวรแล้ว` });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'ลบถาวรไม่สำเร็จ' });
    } finally {
      setBusyId('');
    }
  };

  const deleteSelected = async () => {
    if (selectedShownIds.length === 0 || busyId || bulkBusy) return;
    const count = selectedShownIds.length;
    const ok = await confirm({
      title: `ลบถาวร ${count} รายการที่เลือก?`,
      message: `ต้องการลบทั้ง ${count} รายการออกจากถังขยะอย่างถาวรใช่หรือไม่? การลบถาวรจะไม่สามารถกู้คืนได้อีก`,
      confirmLabel: `ลบถาวร (${count})`,
      tone: 'danger',
    });
    if (!ok) return;
    setBulkBusy(true);
    setMsg(null);
    try {
      const { deletedIds } = await purgeCancelledTasks(selectedShownIds);
      const removed = new Set(deletedIds);
      setItems((d) => {
        const remaining = d?.filter((x) => !removed.has(x.id)) ?? null;
        if (!remaining || remaining.length === 0) setSelectMode(false);
        return remaining;
      });
      setSelectedIds(new Set());
      setSelectMode(false);
      setMsg({ ok: true, text: `ลบถาวร ${deletedIds.length} รายการแล้ว` });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'ลบถาวรไม่สำเร็จ' });
    } finally {
      setBulkBusy(false);
    }
  };

  const selectCls = 'h-9 pl-3 pr-8 rounded-[10px] border border-line-2 bg-white text-[13px] text-ink focus:outline-none focus:border-ink-3 cursor-pointer';
  const anyBusy = Boolean(busyId) || bulkBusy;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-2 max-sm:w-full">
          <select aria-label="มาจาก" value={where} onChange={(e) => setWhere(e.target.value)} className={`${selectCls} max-sm:w-[38%] max-sm:shrink-0 sm:max-w-64`}>
            <option value="all">ทุกที่</option>
            <option value="standalone">งานเดี่ยว</option>
            <option value="private">งานส่วนตัว</option>
            {sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
          <div className="relative max-sm:flex-1 max-sm:min-w-0 sm:w-72">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-3 pointer-events-none" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="ค้นหางานหรือโครงการ"
              aria-label="ค้นหาในถังขยะ"
              className="w-full h-9 pl-9 pr-8 bg-white border border-line-2 rounded-[10px] text-[13px] placeholder:text-[#767676] focus:outline-none focus:border-ink-3"
            />
            {q && (
              <button type="button" onClick={() => setQ('')} aria-label="ล้างคำค้นหา" className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-3 hover:text-ink cursor-pointer">
                <X size={14} />
              </button>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 sm:ml-auto">
          <p className="text-[12.5px] text-ink-3 max-sm:hidden">งานในถังขยะจะหายไปเองเมื่อครบ {TRASH_DAYS} วัน</p>
          {shown.length > 0 && !selectMode && (
            <button
              type="button"
              disabled={anyBusy}
              onClick={enterSelectAll}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-[10px] border border-line-2 bg-white text-[13px] font-semibold text-ink hover:bg-soft cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <CheckSquare size={15} />
              <span>เลือกทั้งหมด</span>
            </button>
          )}
        </div>
      </div>

      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={`rounded-[10px] px-3.5 py-2.5 text-[13px] font-semibold ${msg.ok ? 'bg-[#E7F6EC] text-[#15803D]' : 'bg-[#FDF2F3] text-[#B42318]'}`}>
          {msg.text}
        </p>
      )}

      <section className="bg-white rounded-2xl border border-line shadow-card overflow-hidden">
        {items === null ? (
          <p className="px-5 py-14 text-center text-sm text-ink-3">กำลังโหลด…</p>
        ) : shown.length === 0 ? (
          <div className="px-5 py-14 flex flex-col items-center gap-2 text-center">
            <span className="w-12 h-12 rounded-2xl bg-soft grid place-items-center text-ink-3">
              <Trash2 size={22} />
            </span>
            <p className="text-[14px] font-semibold text-ink">{mine.length === 0 ? 'ถังขยะว่าง' : 'ไม่พบงานที่ตรงกับตัวกรอง'}</p>
            {mine.length === 0 && <p className="text-[12.5px] text-ink-3">งานที่ลบแล้วจะมาอยู่ที่นี่ {TRASH_DAYS} วัน กู้คืนได้ตลอดช่วงนั้น</p>}
          </div>
        ) : (
          <>
            {/* Select-all + bulk delete header bar — only shown once the user clicked "เลือกทั้งหมด" */}
            {selectMode && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-2.5 bg-soft/60 border-b border-line">
                <label className="inline-flex items-center gap-2.5 text-[13px] font-semibold text-ink cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={allShownSelected}
                    onChange={toggleSelectAll}
                    disabled={anyBusy}
                    className="w-4 h-4 rounded accent-[#0066FF] cursor-pointer"
                  />
                  <span>เลือกทั้งหมด ({shown.length})</span>
                  <span className="text-[12px] font-medium text-[#0066FF]">· เลือกแล้ว {selectedShownIds.length} รายการ</span>
                </label>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={anyBusy}
                    onClick={exitSelectMode}
                    className="h-8 px-3 rounded-[9px] border border-line-2 bg-white text-[12.5px] font-semibold text-ink-2 hover:text-ink hover:bg-soft cursor-pointer disabled:opacity-50"
                  >
                    ยกเลิก
                  </button>
                  <button
                    type="button"
                    disabled={selectedShownIds.length === 0 || anyBusy}
                    onClick={() => void deleteSelected()}
                    className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-[9px] border text-[12.5px] font-semibold transition-colors whitespace-nowrap ${
                      selectedShownIds.length > 0 && !anyBusy
                        ? 'border-[#F3C1C8] bg-[#FDF2F3] text-[#B42318] hover:bg-[#FCE4E6] cursor-pointer'
                        : 'border-line-2 bg-white text-ink-3 opacity-50 cursor-not-allowed'
                    }`}
                  >
                    <Trash2 size={14} />
                    <span>{bulkBusy ? 'กำลังลบ…' : `ลบที่เลือก (${selectedShownIds.length})`}</span>
                  </button>
                </div>
              </div>
            )}

            <ul className="divide-y divide-line">
              {shown.map((t) => {
                const by = t.cancelledBy ? employeeById.get(t.cancelledBy) : undefined;
                const p = t.projectId ? projectById.get(t.projectId) : undefined;
                const left = daysLeft(t.cancelledAt);
                const Icon = p ? Folder : isPrivate(t) ? Lock : FileText;
                const checked = selectMode && selectedIds.has(t.id);
                const isItemBusy = busyId === t.id;
                return (
                  <li
                    key={t.id}
                    className={`flex items-start sm:items-center gap-3 px-4 sm:px-5 py-3.5 transition-colors ${checked ? 'bg-[#F5F9FF]' : 'hover:bg-soft/30'}`}
                  >
                    {selectMode && (
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleOne(t.id)}
                        disabled={anyBusy}
                        aria-label={`เลือก ${t.title}`}
                        className="mt-2.5 sm:mt-0 w-4 h-4 rounded accent-[#0066FF] cursor-pointer shrink-0"
                      />
                    )}
                    <span className="w-9 h-9 rounded-xl bg-soft grid place-items-center text-ink-3 shrink-0">
                      <Icon size={17} />
                    </span>
                    <div className={`min-w-0 flex-1 ${selectMode ? 'cursor-pointer' : ''}`} onClick={() => selectMode && !anyBusy && toggleOne(t.id)}>
                      <p className="text-[14px] font-semibold text-ink break-words">{t.title}</p>
                      <p className="text-[12.5px] text-ink-3">
                        {p ? p.title : isPrivate(t) ? 'งานส่วนตัว' : 'งานเดี่ยว'} · ลบโดย {by ? displayName(by) : '—'}
                        {t.cancelledAt ? ` · ${formatThaiDateTimeShort(t.cancelledAt)}` : ''}
                      </p>
                      {t.cancelledReason && <p className="mt-0.5 text-[12.5px] text-ink-2 break-words">เหตุผล: {t.cancelledReason}</p>}
                    </div>
                    <div className="flex max-sm:flex-col items-end sm:items-center gap-2 shrink-0">
                      <span className={`text-[12px] tabular-nums whitespace-nowrap ${left <= 3 ? 'text-[#B42318] font-semibold' : 'text-ink-3'}`}>
                        {left === 0 ? 'หายวันนี้' : `เหลือ ${left} วัน`}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={anyBusy}
                          onClick={() => void restore(t)}
                          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[9px] border border-line-2 bg-white text-[12.5px] font-semibold text-ink hover:bg-soft cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          <RotateCcw size={14} /> {isItemBusy ? 'กำลังทำ…' : 'กู้คืน'}
                        </button>
                        <button
                          type="button"
                          disabled={anyBusy}
                          onClick={() => void deleteOne(t)}
                          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[9px] border border-[#F3C1C8] bg-white text-[12.5px] font-semibold text-[#B42318] hover:bg-[#FDF2F3] cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          <Trash2 size={14} /> ลบ
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}
