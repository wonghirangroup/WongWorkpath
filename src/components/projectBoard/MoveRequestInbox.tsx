import { useEffect, useState } from 'react';
import { useAppData } from '../../context/AppDataContext';
import { ApiError, decideMoveRequest, fetchMoveRequests, type MoveRequest } from '../../lib/api';
import { displayName } from '../../lib/people';
import { BTN_SM, CARD, CARD_H, CARD_TITLE } from '../ui/wp';

// คำขอย้ายงานเข้าโครงการที่ชื่อซ้ำ (sql/069) — for the creator of the existing task, or an executive:
// ย้ายทับ (old one → ลบแล้ว) · เก็บทั้งคู่ (+ " (สำเนา)") · ไม่ย้าย. Reloads with the task list (auto-refresh included).
export function MoveRequestInbox() {
  const { projectTasks, employees, reloadProjectTasks } = useAppData();
  const [list, setList] = useState<MoveRequest[]>([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    const load = () => fetchMoveRequests().then((r) => { if (live) setList(r.filter((x) => x.canDecide)); }).catch(() => {});
    load();
    // a request doesn't change any task row, so the task list alone won't bring it in
    const iv = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 30000);
    return () => { live = false; clearInterval(iv); };
  }, [projectTasks]);
  if (list.length === 0) return null;
  const nameOf = (id: string) => { const e = employees.find((x) => x.id === id); return e ? displayName(e) : 'ไม่ทราบชื่อ'; };
  const decide = async (r: MoveRequest, choice: 'replace' | 'copy' | 'reject') => {
    setBusy(r.id); setError('');
    try {
      await decideMoveRequest(r.id, choice);
      setList((l) => l.filter((x) => x.id !== r.id));
      await reloadProjectTasks();
    } catch (err) { setError(err instanceof ApiError ? err.message : 'ทำรายการไม่สำเร็จ'); } finally { setBusy(''); }
  };
  return (
    <section className={`${CARD} overflow-hidden`} id="t-move-req">
      <div className={CARD_H}>
        <h2 className={CARD_TITLE}>คำขอย้ายงานเข้าโครงการ <span className="text-ink-3 font-medium tabular-nums">{list.length}</span></h2>
      </div>
      {error && <p role="alert" className="mx-[18px] mb-2 text-[13px] text-[#B42318] bg-[#FDF2F3] rounded-[10px] px-3.5 py-2">{error}</p>}
      <ul>
        {list.map((r) => (
          <li key={r.id} className="flex flex-col md:flex-row md:items-center gap-2 md:gap-3 px-[18px] py-3 border-t border-line">
            <div className="min-w-0 flex-1">
              <b className="block text-[14px] font-semibold text-ink truncate" title={r.taskTitle}>{r.taskTitle}</b>
              <span className="block text-[12.5px] text-ink-3 truncate">{nameOf(r.requesterId)} · {r.projectTitle} · ชื่อซ้ำกับงานเดิม "{r.targetTitle}"</span>
              {r.reason && r.reason !== 'ขอย้ายงานเข้าโครงการ' && <span className="block text-[12.5px] text-ink-2 truncate">{r.reason}</span>}
            </div>
            <div className="flex gap-1.5 shrink-0">
              <button type="button" className={BTN_SM} disabled={!!busy} onClick={() => decide(r, 'reject')}>ไม่ย้าย</button>
              <button type="button" className={BTN_SM} disabled={!!busy} onClick={() => decide(r, 'copy')}>เก็บทั้งคู่</button>
              <button type="button" disabled={!!busy} onClick={() => decide(r, 'replace')}
                className="inline-flex items-center justify-center h-8 px-3 rounded-[9px] bg-brand hover:bg-brand-hover text-white text-[12.5px] font-semibold cursor-pointer disabled:opacity-50">ย้ายทับ</button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
