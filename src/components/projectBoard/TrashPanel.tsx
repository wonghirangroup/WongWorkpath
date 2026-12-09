import { useEffect, useMemo, useState } from 'react';
import { RotateCcw, Trash2, X } from 'lucide-react';
import { useAppData } from '../../context/AppDataContext';
import { CancelledTask, fetchCancelledTasks } from '../../lib/api';
import { formatThaiDateTimeShort } from '../../lib/datetime';
import { displayName } from '../../lib/people';
import SidePanel from '../ui/SidePanel';

// ถังขยะ (ผู้ใช้ 2569-12-09, like Google Drive): deleted-with-history tasks, kept forever, กู้คืน puts one back.
// Opened from a corner button — inside a project (that project's tasks) or on จัดการงาน → งานทั้งหมด (every
// deleted task you can see). Replaces the old "ลบแล้ว" chip.
// กู้คืน: owner of the task's project / an executive / superadmin · a งานเดี่ยว: its creator too (server: restore).

export function TrashButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick}
      className="inline-flex items-center gap-1.5 h-9 px-3 rounded-[10px] border border-line-2 bg-white text-[13px] font-semibold text-ink-2 hover:text-ink hover:bg-soft cursor-pointer">
      <Trash2 size={15} /> ถังขยะ
    </button>
  );
}

export default function TrashPanel({ open, onClose, projectId, standaloneOnly }: { open: boolean; onClose: () => void; projectId?: string; standaloneOnly?: boolean }) {
  const { projects, employees, currentUser, handleTaskAction } = useAppData();
  const [items, setItems] = useState<CancelledTask[] | null>(null);
  const [restoring, setRestoring] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    let live = true;
    setItems(null); setError('');
    fetchCancelledTasks().then((d) => { if (live) setItems(d); }).catch(() => { if (live) setItems([]); });
    return () => { live = false; };
  }, [open]);
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const employeeById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const shown = (items ?? []).filter((t) => (projectId ? t.projectId === projectId : standaloneOnly ? !t.projectId : true));

  const canRestore = (t: CancelledTask) => {
    const role = currentUser?.accountType;
    if (role === 'executive' || role === 'superadmin') return true;
    const p = t.projectId ? projectById.get(t.projectId) : undefined;
    if (p) return p.ownerEmployeeIds.includes(currentUser?.id ?? '') && !['completed', 'cancelled'].includes(p.status);
    return !t.projectId && t.creatorEmployeeId === currentUser?.id;
  };
  const restore = async (t: CancelledTask) => {
    setRestoring(t.id); setError('');
    try { await handleTaskAction(t.id, 'restore'); setItems((d) => d?.filter((x) => x.id !== t.id) ?? null); }
    catch (err) { setError(err instanceof Error ? err.message : 'กู้คืนไม่สำเร็จ'); }
    finally { setRestoring(''); }
  };

  return (
    <SidePanel open={open} onClose={onClose} labelledBy="trash-title" z="z-40"
      className="relative h-full w-full sm:w-[480px] bg-white shadow-2xl flex flex-col sm:rounded-l-3xl overflow-hidden">
      <header className="flex items-center gap-2 px-5 py-4 border-b border-line shrink-0">
        <Trash2 size={18} className="text-ink-3" />
        <h2 id="trash-title" className="flex-1 text-[17px] font-bold text-ink">ถังขยะ</h2>
        <button type="button" onClick={onClose} aria-label="ปิด" className="w-8 h-8 rounded-lg grid place-items-center text-ink-3 hover:text-ink hover:bg-soft cursor-pointer"><X size={18} /></button>
      </header>
      <div className="flex-1 min-h-0 overflow-y-auto">
        {error && <p role="alert" className="px-5 py-2.5 text-[13px] text-[#B42318] bg-[#FDF2F3]">{error}</p>}
        {items === null ? <p className="px-5 py-12 text-center text-sm text-ink-3">กำลังโหลด…</p>
          : shown.length === 0 ? <p className="px-5 py-12 text-center text-sm text-ink-3">ถังขยะว่าง</p>
          : (
            <ul className="divide-y divide-line">
              {shown.map((t) => {
                const by = t.cancelledBy ? employeeById.get(t.cancelledBy) : undefined;
                return (
                  <li key={t.id} className="px-5 py-3.5 flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-[14px] font-semibold text-ink break-words">{t.title}</p>
                      {!projectId && !standaloneOnly && <p className="text-[12px] text-ink-3">{projectById.get(t.projectId)?.title ?? 'งานเดี่ยว'}</p>}
                      {t.cancelledReason && <p className="mt-0.5 text-[12.5px] text-ink-2">{t.cancelledReason}</p>}
                      <p className="text-[12px] text-ink-3">ลบโดย {by ? displayName(by) : '—'}{t.cancelledAt ? ` · ${formatThaiDateTimeShort(t.cancelledAt)}` : ''}</p>
                    </div>
                    {canRestore(t) && (
                      <button type="button" disabled={!!restoring} onClick={() => restore(t)}
                        className="shrink-0 inline-flex items-center gap-1.5 h-8 px-3 rounded-[9px] border border-line-2 bg-white text-[12.5px] font-semibold text-ink hover:bg-soft cursor-pointer disabled:opacity-50">
                        <RotateCcw size={14} /> {restoring === t.id ? 'กำลังกู้คืน…' : 'กู้คืน'}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
      </div>
    </SidePanel>
  );
}
