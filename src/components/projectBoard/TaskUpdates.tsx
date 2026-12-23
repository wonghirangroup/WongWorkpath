import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Eye, Pencil, PenLine, Trash2, X } from 'lucide-react';
import RedCount from '../ui/RedCount';
import { useAppData } from '../../context/AppDataContext';
import { useConfirm } from '../../context/ConfirmContext';
import { Employee, LinkedDoc, TaskUpdate } from '../../types';
import { ProjectTaskItem } from './types';
import { justLoaded, rememberTaskUpdates, takeTaskUpdates } from '../../lib/taskDetailCache';
import { ApiError, markTaskProblemSolved, createTaskUpdate, deleteTaskUpdate, editTaskUpdate, fetchTaskUpdates, TaskUpdateInput } from '../../lib/api';
import { MAX_FILE_BYTES, formatFileSize, readFileAsDataUrl } from '../../lib/docFiles';
import { formatRelativeTimeTh, formatThaiDateShort, nowTimestamp } from '../../lib/datetime';
import { displayName } from '../../lib/people';
import EmployeeAvatar from '../EmployeeAvatar';
import { NoteAttachmentsList, NoteComposerForm } from './MeetingDetailModal';
import LinkText from '../ui/LinkText';
import { BTN_SM } from '../ui/wp';

// อัปเดตงาน (ผู้ใช้ 22 ธ.ค. 2569, mockup v115): the assignee writes how far the work has got, whenever — kept as a
// history like meeting notes (text + files + links). Only the person responsible writes; everyone who can see the
// task reads. Each entry shows who has opened it ("เห็นแล้ว" + avatars). Writing one sends no bell/LINE — the
// people who follow the task see a red dot instead (server/routes/task-updates.ts).
const SHOW = 3;

function Avatar({ e, size }: { e: Employee; size: number }) {
  return e.avatar
    ? <img src={e.avatar} alt="" className="rounded-full object-cover ring-2 ring-white" style={{ width: size, height: size }} />
    : <span className="rounded-full ring-2 ring-white inline-block"><EmployeeAvatar name={e.name} sizePx={size} /></span>;
}

function SeenLine({ u, byId, me }: { u: TaskUpdate; byId: Map<string, Employee>; me: string }) {
  const people = u.seenBy.map((s) => byId.get(s.id)).filter((e): e is Employee => !!e);
  if (!people.length) return <p className="flex items-center gap-1.5 text-[11.5px] text-ink-3"><Eye size={13} /> ยังไม่มีใครเปิดดู</p>;
  const names = people.map((e) => (e.id === me ? 'คุณ' : displayName(e)));
  const text = names.length <= 3 ? names.join(', ') : `${names.slice(0, 2).join(', ')} และอีก ${names.length - 2} คน`;
  return (
    <p className="flex items-center gap-1.5 text-[11.5px] text-ink-3" title={`เห็นแล้ว: ${names.join(', ')}`}>
      <Eye size={13} className="shrink-0" /> เห็นแล้ว
      <span className="flex -space-x-1.5">{people.slice(0, 5).map((e) => <Avatar key={e.id} e={e} size={18} />)}</span>
      <span className="truncate">{text}</span>
    </p>
  );
}

/** ติดปัญหา chip beside the task title (ผู้ใช้ 22 ธ.ค. 2569) · its × = แก้ได้แล้ว (assignee / creator), no new update needed. */
export function ProblemChip({ task }: { task: ProjectTaskItem }) {
  const { currentUser, reloadProjectTasks } = useAppData();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  if (task.status !== 'blocked') return null;
  const me = currentUser?.id ?? '';
  const canClear = task.assigneeEmployeeIds.includes(me) || task.creatorEmployeeId === me;
  const clear = async () => {
    if (!(await confirm({ title: 'แก้ปัญหาได้แล้ว?', message: 'งานจะกลับเป็น กำลังทำ', confirmLabel: 'แก้ได้แล้ว' }))) return;
    setBusy(true);
    try { await markTaskProblemSolved(task.id); await reloadProjectTasks(); } catch { /* the chip stays — try again */ } finally { setBusy(false); }
  };
  return (
    <span className="inline-flex items-center gap-1 h-6 pl-2 pr-1 rounded-full bg-[#FDECEC] text-[12px] font-semibold text-[#B42318] align-middle" title={task.blockedReason ? `ติดปัญหา: ${task.blockedReason}` : 'ติดปัญหา'}>
      <AlertTriangle size={13} /> ติดปัญหา
      {canClear
        ? <button type="button" disabled={busy} onClick={() => void clear()} aria-label="แก้ได้แล้ว (เอาติดปัญหาออก)" title="แก้ได้แล้ว" className="grid place-items-center w-5 h-5 rounded-full hover:bg-[#F9D0D0] cursor-pointer disabled:opacity-50"><X size={12} /></button>
        : <span className="w-1" />}
    </span>
  );
}

export default function TaskUpdates({ task, className }: { task: ProjectTaskItem; className: string }) {
  const { employees, documents, currentUser, projects, taskNews, handleAddDocument, reloadProjectTasks } = useAppData();
  const confirm = useConfirm();
  const me = currentUser?.id ?? '';
  const byId = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const [list, setList] = useState<TaskUpdate[] | null>(() => takeTaskUpdates(task.id) ?? null);
  const firstLoad = useRef(true);
  const [mode, setMode] = useState<null | 'new' | string>(null); // 'new' or the id being edited
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [all, setAll] = useState(false);
  // ติดปัญหา tick in the composer (ผู้ใช้ 22 ธ.ค. 2569): starts ticked while the task is ติดปัญหา, so untick = solved.
  const [problem, setProblem] = useState(false);
  // How many were new to me when the task opened — kept so the "ใหม่" chips stay after the dot is cleared.
  const [newOnOpen] = useState(() => taskNews[task.id]?.updates ?? 0);
  const incoming = taskNews[task.id]?.updates ?? 0;

  useEffect(() => {
    if (firstLoad.current) { firstLoad.current = false; if (justLoaded(task.id) && takeTaskUpdates(task.id)) return; }
    let live = true;
    fetchTaskUpdates(task.id).then((r) => { rememberTaskUpdates(task.id, r); if (live) setList(r); }).catch(() => { if (live) setList([]); });
    return () => { live = false; };
  }, [task.id, incoming]);

  const canWrite = task.assigneeEmployeeIds.includes(me) && task.status !== 'done';
  const newIds = useMemo(() => new Set((list ?? []).filter((u) => u.authorId !== me).slice(0, newOnOpen).map((u) => u.id)), [list, me, newOnOpen]);
  if (!list) return null;
  if (!list.length && !canWrite) return null;

  const upload = async (files: FileList | null): Promise<string[]> => {
    const picked = Array.from(files ?? []);
    if (!picked.length || !currentUser) return [];
    setBusy(true); setMsg(null);
    const added: string[] = [];
    const big = picked.filter((f) => f.size > MAX_FILE_BYTES);
    const who = displayName(currentUser as Employee);
    const date = nowTimestamp();
    try {
      for (const f of picked.filter((x) => x.size <= MAX_FILE_BYTES)) {
        const doc = await handleAddDocument({
          name: f.name, kind: 'file', fileDataUrl: await readFileAsDataUrl(f), fileMimeType: f.type || 'application/octet-stream', fileSize: f.size,
          parentId: task.projectId ? projects.find((p) => p.id === task.projectId)?.docFolderId ?? null : null,
          taskId: task.id, scope: 'โครงการ', projectId: task.projectId || undefined, creatorEmployeeId: me,
          version: 1, lastUpdated: date, updatedBy: who, history: [{ version: 1, updatedBy: who, date, note: 'แนบในอัปเดตงาน' }],
        });
        added.push(doc.id);
      }
      if (big.length) setMsg({ ok: false, text: `ไฟล์ใหญ่เกิน ${formatFileSize(MAX_FILE_BYTES)}: ${big.map((f) => f.name).join(', ')}` });
    } catch {
      setMsg({ ok: false, text: 'แนบไฟล์ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง' });
    } finally { setBusy(false); }
    return added;
  };

  const save = async (input: TaskUpdateInput) => {
    if (!input.body && !input.links.length && !input.fileIds.length) { setMsg({ ok: false, text: 'กรุณาเขียนอัปเดต แนบไฟล์ หรือใส่ลิงก์' }); return; }
    if (input.problem && !input.body) { setMsg({ ok: false, text: 'เขียนบอกด้วยว่าติดปัญหาอะไร' }); return; }
    setBusy(true); setMsg(null);
    try {
      if (mode === 'new') {
        const u = await createTaskUpdate(task.id, input);
        setList((prev) => [u, ...(prev ?? [])]);
      } else if (mode) {
        const u = await editTaskUpdate(task.id, mode, input);
        setList((prev) => (prev ?? []).map((x) => (x.id === u.id ? u : x)));
      }
      setMode(null);
      void reloadProjectTasks(); // ติดปัญหา may have changed the task's status
    } catch (err) {
      setMsg({ ok: false, text: err instanceof ApiError ? err.message : 'บันทึกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง' });
    } finally { setBusy(false); }
  };

  const remove = async (u: TaskUpdate) => {
    if (!(await confirm({ title: 'ลบอัปเดตนี้?', message: 'คนอื่นจะไม่เห็นอัปเดตนี้อีก (ไฟล์ที่แนบยังอยู่ใน Drive)', confirmLabel: 'ลบ', tone: 'danger' }))) return;
    try {
      await deleteTaskUpdate(task.id, u.id);
      setList((prev) => (prev ?? []).filter((x) => x.id !== u.id));
    } catch (err) {
      setMsg({ ok: false, text: err instanceof ApiError ? err.message : 'ลบไม่สำเร็จ กรุณาลองใหม่อีกครั้ง' });
    }
  };

  const composer = (initial?: TaskUpdate) => (
    <NoteComposerForm
      key={initial?.id ?? 'new'}
      initialBody={initial?.body ?? ''}
      initialLinks={initial?.links ?? []}
      initialFileIds={initial?.fileIds ?? []}
      placeholder="ทำถึงไหนแล้ว ติดอะไร ต่อไปจะทำอะไร..."
      textLabel="ข้อความอัปเดต"
      documents={documents}
      busy={busy}
      saveLabel="บันทึกอัปเดต"
      onUploadFiles={upload}
      extra={(
        <label className="flex items-center gap-2 w-fit cursor-pointer select-none text-[12.5px]">
          <input type="checkbox" checked={problem} onChange={(e) => setProblem(e.target.checked)} className="w-4 h-4 accent-[#DC2626] cursor-pointer" />
          <span className="font-semibold text-[#B42318]">ติดปัญหา</span>
          <span className="text-ink-3">{task.status === 'blocked' ? 'เอาติ๊กออก = แก้ได้แล้ว งานกลับเป็นกำลังทำ' : task.projectId || task.reviewerEmployeeIds?.length ? 'งานจะขึ้นว่าติดปัญหา และแจ้งเจ้าของโครงการ/ผู้ตรวจ' : 'งานจะขึ้นว่าติดปัญหา'}</span>
        </label>
      )}
      onSubmit={({ body, links, fileIds }) => save({ body, links, fileIds, problem })}
      onCancel={() => { setMode(null); setMsg(null); }}
      onFeedback={setMsg}
    />
  );

  const shown = all ? list : list.slice(0, SHOW);
  return (
    <section className={className} aria-label="อัปเดตงาน">
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <h4 className="text-[13.5px] font-bold text-ink flex items-center gap-1.5">
          อัปเดตงาน {list.length > 0 && <span className="font-normal text-ink-3 tabular-nums">{list.length}</span>}
          <RedCount n={newIds.size} label={`อัปเดตใหม่ ${newIds.size}`} />
        </h4>
        {canWrite && mode !== 'new' && <button type="button" className={BTN_SM} onClick={() => { setMode('new'); setMsg(null); setProblem(task.status === 'blocked'); }}><PenLine size={14} /> เขียนอัปเดต</button>}
      </div>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`mb-2 text-[12.5px] ${msg.ok ? 'text-[#067647]' : 'text-[#B42318]'}`}>{msg.text}</p>}
      {mode === 'new' && <div className="mb-3">{composer()}</div>}
      {list.length === 0 && mode !== 'new' && <p className="text-[12.5px] text-ink-3">ยังไม่มีอัปเดต · เขียนบอกทีมได้ว่างานถึงไหนแล้ว</p>}
      <ul className="space-y-3.5">
        {shown.map((u) => {
          const author = u.authorId ? byId.get(u.authorId) : undefined;
          const mine = u.authorId === me;
          const files = u.fileIds.map((id) => documents.find((d) => d.id === id)).filter((d): d is LinkedDoc => !!d);
          if (mode === u.id) return <li key={u.id}>{composer(u)}</li>;
          return (
            <li key={u.id} className={`pl-3 border-l-2 ${newIds.has(u.id) ? 'border-[#E5484D]' : 'border-line-2'} space-y-1.5`}>
              <div className="flex items-center gap-2 min-w-0">
                {author ? <Avatar e={author} size={22} /> : <span className="w-[22px] h-[22px] rounded-full bg-soft-2" />}
                <span className="text-[13px] font-semibold text-ink truncate">{author ? displayName(author) : 'ไม่ทราบชื่อ'}</span>
                <span className="text-[11.5px] text-ink-3 shrink-0" title={u.createdAt}>{formatThaiDateShort(u.createdAt.slice(0, 10))} {u.createdAt.slice(11, 16)} น. · {formatRelativeTimeTh(u.createdAt)}</span>
                {newIds.has(u.id) && <span className="shrink-0 px-1.5 rounded-full bg-[#FDECEC] text-[10.5px] font-semibold text-[#C4323A]">ใหม่</span>}
                {u.problem && <span className="ml-auto shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FDECEC] text-[11.5px] font-semibold text-[#B42318]"><AlertTriangle size={12} /> ติดปัญหา</span>}
                {mine && (
                  <span className={`${u.problem ? '' : 'ml-auto '}flex items-center shrink-0`}>
                    <button type="button" aria-label="แก้อัปเดตนี้" title="แก้" onClick={() => { setMode(u.id); setMsg(null); setProblem(Boolean(u.problem)); }} className="grid place-items-center w-7 h-7 rounded-md text-ink-3 hover:bg-soft hover:text-ink cursor-pointer"><Pencil size={13} /></button>
                    <button type="button" aria-label="ลบอัปเดตนี้" title="ลบ" onClick={() => void remove(u)} className="grid place-items-center w-7 h-7 rounded-md text-ink-3 hover:bg-soft hover:text-[#B42318] cursor-pointer"><Trash2 size={13} /></button>
                  </span>
                )}
              </div>
              {u.body && <p className="text-[13.5px] text-ink-2 whitespace-pre-line break-words"><LinkText text={u.body} /></p>}
              <NoteAttachmentsList links={u.links} files={files} />
              <SeenLine u={u} byId={byId} me={me} />
            </li>
          );
        })}
      </ul>
      {list.length > SHOW && (
        <button type="button" onClick={() => setAll((v) => !v)} className="mt-3 text-[12.5px] font-medium text-ink-3 hover:text-ink cursor-pointer">
          {all ? 'ย่อ' : `ดูอัปเดตเก่า (${list.length - SHOW})`}
        </button>
      )}
    </section>
  );
}
