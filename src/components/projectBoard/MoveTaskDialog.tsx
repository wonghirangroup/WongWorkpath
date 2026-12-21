import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Copy, Replace, X } from 'lucide-react';
import { useAppData } from '../../context/AppDataContext';
import { ApiError, fetchProjectFolders, type MoveDuplicate, type ProjectTaskFolderRemote } from '../../lib/api';
import { attachedFilesOf } from '../../lib/docFiles';
import { displayName } from '../../lib/people';
import { isApprovalGated } from '../../lib/projectApproval';
import { BTN, BTN_PRI } from '../ui/wp';

// ย้ายงานเดี่ยวเข้าโครงการ (ผู้ใช้ 2569-12-08, server sql/069). Opened from the project page (pick one of my standalone
// tasks) or from a task's ⋯ menu (pick a project). Same title already in the project →
//   the existing task's creator / an executive: ย้ายทับ (old one → ลบแล้ว) · เก็บทั้งคู่ (+ " (สำเนา n)") · ไม่ย้าย
//   anyone else: send them a request (request_move) — they decide from their home page.
export default function MoveTaskDialog({ taskId, projectId, onClose, onDone }: { taskId?: string; projectId?: string; onClose: () => void; onDone?: (msg: string) => void }) {
  const { projectTasks, projects, employees, documents, currentUser, handleTaskAction } = useAppData();
  const me = currentUser?.id ?? '';
  const isExec = currentUser?.accountType === 'executive';
  const [pickTask, setPickTask] = useState(taskId ?? '');
  const [pickProject, setPickProject] = useState(projectId ?? '');
  const [dup, setDup] = useState<MoveDuplicate | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // โฟลเดอร์งาน (กลุ่มงาน) in the picked project — optional (ผู้ใช้ 2569-12-21).
  const [folders, setFolders] = useState<ProjectTaskFolderRemote[]>([]);
  const [pickFolder, setPickFolder] = useState('');
  useEffect(() => {
    setFolders([]); setPickFolder('');
    if (!pickProject) return;
    let live = true;
    fetchProjectFolders(pickProject).then((f) => { if (live) setFolders(f); }).catch(() => {});
    return () => { live = false; };
  }, [pickProject]);

  const myTasks = projectTasks.filter((t) => !t.projectId && !t.parentTaskId && t.creatorEmployeeId === me);
  const openProjects = projects.filter((p) => !['completed', 'cancelled'].includes(p.status)
    && (isExec || [...p.ownerEmployeeIds, ...(p.memberEmployeeIds ?? [])].includes(me)));
  const task = projectTasks.find((t) => t.id === pickTask);
  const fileCount = task ? attachedFilesOf(task, documents).length : 0;
  const project = projects.find((p) => p.id === pickProject);
  const nameOf = (id?: string) => { const e = employees.find((x) => x.id === id); return e ? displayName(e) : 'คนสร้างงานเดิม'; };

  const finish = (msg: string) => { onDone?.(msg); onClose(); };
  const fail = (err: unknown) => setError(err instanceof ApiError ? err.message : 'ทำรายการไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');

  const move = async (onDuplicate?: 'replace' | 'copy') => {
    if (!pickTask || !pickProject) return;
    setBusy(true); setError('');
    try {
      await handleTaskAction(pickTask, 'move_to_project', { projectId: pickProject, ...(pickFolder ? { folderId: pickFolder } : {}), ...(onDuplicate ? { onDuplicate } : {}) });
      finish(onDuplicate === 'replace' ? 'ย้ายเข้าโครงการแล้ว · งานเดิมอยู่ในถังขยะ' : onDuplicate === 'copy' ? 'ย้ายเข้าโครงการแล้ว · ต่อท้ายชื่อว่า (สำเนา 1, 2, …)' : 'ย้ายเข้าโครงการแล้ว');
    } catch (err) {
      const d = err instanceof ApiError && err.status === 409 ? (err.data?.duplicate as MoveDuplicate | undefined) : undefined;
      if (d) setDup(d); else fail(err);
    } finally { setBusy(false); }
  };
  const request = async () => {
    setBusy(true); setError('');
    try {
      await handleTaskAction(pickTask, 'request_move', { projectId: pickProject, note: note.trim() || undefined });
      finish('ส่งคำขอย้ายงานแล้ว · รอการตัดสิน');
    } catch (err) { fail(err); } finally { setBusy(false); }
  };

  const SELECT = 'h-10 w-full rounded-[10px] border border-line-2 bg-white px-3 text-[13.5px] text-ink focus:outline-none focus:border-brand';
  const CHOICE = 'w-full flex items-start gap-3 rounded-xl border border-line px-3.5 py-3 text-left hover:border-brand hover:bg-brand-soft cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-colors';
  const gatedNote = project && isApprovalGated(project.status) && task && task.status !== 'todo';

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-[rgba(11,27,54,.35)]" role="dialog" aria-modal="true" aria-labelledby="mv-title"
      onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="w-full max-w-lg rounded-2xl bg-white shadow-[0_24px_64px_rgba(11,27,54,.25)]">
        <div className="flex items-start gap-3 px-5 pt-4 pb-3 border-b border-line">
          <div className="min-w-0 flex-1">
            <h2 id="mv-title" className="text-[17px] font-bold text-ink">{dup ? 'มีงานชื่อนี้ในโครงการแล้ว' : taskId ? 'ย้ายเข้าโครงการ' : 'ย้ายงานเข้ามา'}</h2>
            <p className="mt-0.5 text-[12.5px] text-ink-3 truncate">{dup ? project?.title : taskId ? task?.title : project?.title}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="ปิด" className="text-ink-3 hover:text-ink cursor-pointer"><X size={18} /></button>
        </div>

        <div className="px-5 py-4 space-y-3">
          {!dup ? (
            <>
              {!taskId && (
                myTasks.length === 0
                  ? <p className="text-[13px] text-ink-2">คุณยังไม่มีงานเดี่ยวที่ย้ายได้</p>
                  : <label className="block"><span className="block mb-1 text-[12.5px] text-ink-3">งานเดี่ยวของคุณ</span>
                      <select value={pickTask} onChange={(e) => setPickTask(e.target.value)} className={SELECT} aria-label="งานที่จะย้าย">
                        <option value="">เลือกงาน…</option>
                        {myTasks.map((t) => <option key={t.id} value={t.id}>{t.title}{t.visibility === 'private' ? ' (ส่วนตัว)' : ''}</option>)}
                      </select></label>
              )}
              {!projectId && (
                <label className="block"><span className="block mb-1 text-[12.5px] text-ink-3">โครงการ</span>
                  <select value={pickProject} onChange={(e) => setPickProject(e.target.value)} className={SELECT} aria-label="โครงการ">
                    <option value="">เลือกโครงการ…</option>
                    {openProjects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
                  </select></label>
              )}
              {pickProject && folders.length > 0 && (
                <label className="block"><span className="block mb-1 text-[12.5px] text-ink-3">โฟลเดอร์งาน · ไม่บังคับ</span>
                  <select value={pickFolder} onChange={(e) => setPickFolder(e.target.value)} className={SELECT} aria-label="โฟลเดอร์งาน">
                    <option value="">ไม่ใส่โฟลเดอร์</option>
                    {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                  </select></label>
              )}
              {task?.visibility === 'private' && <p className="text-[12.5px] text-[#6F6F6F]">งานส่วนตัวจะเปลี่ยนเป็นสาธารณะ ทุกคนในโครงการเห็น</p>}
              {fileCount > 0 && <p className="text-[12.5px] text-[#6F6F6F]">ไฟล์แนบ {fileCount} ไฟล์ย้ายไปอยู่ในเอกสารโครงการด้วย · ชื่อซ้ำจะต่อท้ายเป็น (1)</p>}
              {gatedNote && <p className="text-[12.5px] text-[#B42318]">โครงการนี้ยังไม่อนุมัติ ย้ายได้เฉพาะงานที่ยังไม่เริ่ม</p>}
            </>
          ) : dup.canDecide ? (
            <>
              <p className="text-[13px] text-ink-2">มีงาน <b className="text-ink">"{dup.title}"</b> อยู่แล้ว{dup.creatorId === me ? ' (งานของคุณ)' : ` · สร้างโดย ${nameOf(dup.creatorId)}`}</p>
              <button type="button" className={CHOICE} disabled={busy} onClick={() => move('replace')}>
                <Replace size={17} className="mt-0.5 shrink-0 text-ink-3" />
                <span><b className="block text-[13.5px] font-semibold text-ink">ย้ายทับ</b><span className="block text-[12.5px] text-ink-3">งานเดิมไปอยู่ถังขยะ กู้คืนได้</span></span>
              </button>
              <button type="button" className={CHOICE} disabled={busy} onClick={() => move('copy')}>
                <Copy size={17} className="mt-0.5 shrink-0 text-ink-3" />
                <span><b className="block text-[13.5px] font-semibold text-ink">เก็บทั้งคู่</b><span className="block text-[12.5px] text-ink-3">งานที่ย้ายเข้ามาต่อท้ายชื่อว่า (สำเนา 1) ถ้ามีแล้วเป็น (สำเนา 2)</span></span>
              </button>
            </>
          ) : (
            <>
              <p className="text-[13px] text-ink-2">มีงาน <b className="text-ink">"{dup.title}"</b> ของ {nameOf(dup.creatorId)} อยู่แล้ว · ส่งคำขอให้ {nameOf(dup.creatorId)} หรือผู้บริหารเลือกว่าจะย้ายทับ เก็บทั้งคู่ หรือไม่ย้าย</p>
              <label className="block"><span className="block mb-1 text-[12.5px] text-ink-3">ข้อความถึงผู้ตัดสิน (ไม่บังคับ)</span>
                <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} className="w-full rounded-[10px] border border-line-2 bg-white px-3 py-2 text-[13.5px] text-ink placeholder:text-[#767676] focus:outline-none focus:border-brand" placeholder="เช่น งานนี้ทำไปเยอะแล้ว" /></label>
            </>
          )}
          {error && <p role="alert" className="text-[13px] text-[#B42318] bg-[#FDF2F3] rounded-[10px] px-3.5 py-2.5">{error}</p>}
        </div>

        <div className="flex justify-end gap-2 px-5 py-3 border-t border-line">
          <button type="button" className={BTN} onClick={onClose}>{dup?.canDecide ? 'ไม่ย้าย' : 'ยกเลิก'}</button>
          {!dup && <button type="button" className={BTN_PRI} disabled={busy || !pickTask || !pickProject} onClick={() => move()}>{busy ? 'กำลังย้าย…' : 'ย้าย'}</button>}
          {dup && !dup.canDecide && <button type="button" className={BTN_PRI} disabled={busy} onClick={request}>{busy ? 'กำลังส่ง…' : 'ส่งคำขอ'}</button>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
