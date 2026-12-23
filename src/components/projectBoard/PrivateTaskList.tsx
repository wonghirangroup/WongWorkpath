import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, FolderInput, ListChecks, Lock, MessageSquare, Plus, StickyNote, Trash2 } from 'lucide-react';
import MoveTaskDialog from './MoveTaskDialog';
import { BTN_PRI, BTN_SM, PILL, TONE } from '../ui/wp';
import { openStandaloneTask } from './StandaloneTaskHost';
import { openTaskPopup } from '../../lib/taskPopup';
import { useAppData } from '../../context/AppDataContext';
import { useConfirm } from '../../context/ConfirmContext';
import { ApiError } from '../../lib/api';
import { DUE_SOON_DAYS } from '../../lib/myWork';
import EmployeeAvatar from '../EmployeeAvatar';
import ThaiDatePicker from '../ThaiDatePicker';
import { attachedFilesOf, getItemVisual } from '../../lib/docFiles';
import type { ProjectTaskItem } from './types';
import { NewsDot } from '../ui/NewsDot';

// งานส่วนตัว tab (ผู้ใช้ 2569-12-21: แบบรายการโล่งเกินไป → การ์ดแบบ to-do ตามภาพตัวอย่าง "My day").
// One card per task: a coloured edge (due state), a ดูงาน button (เสร็จแล้ว is inside the task), and an edit row on the card —
// วันส่ง, โน้ต, ไฟล์แนบ, เช็กลิสต์, คอมเมนต์. เพิ่มงาน = จดงานส่วนตัว (full form). The quick-add box was dropped (ผู้ใช้ 2569-12-21). Cards that aren't the user's own
// (someone reviews it / shared doer) keep the normal flow: lock icon + status, edited in the popup.

const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const daysLeft = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00`) - Date.parse(`${todayISO()}T00:00:00`)) / 86400000);
const plain = (s?: string) => (s ?? '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/[ \t]+/g, ' ').trim();

const STATUS_PILL: Partial<Record<ProjectTaskItem['status'], { l: string; tone: keyof typeof TONE }>> = {
  todo: { l: 'ยังไม่เริ่ม', tone: 'draft' },
  in_progress: { l: 'กำลังทำ', tone: 'work' },
  review: { l: 'รอตรวจ', tone: 'review' },
  blocked: { l: 'ติดปัญหา', tone: 'late' },
};

// Edge colour + the short due word beside the date (status colours only, §9 ข้อ 6).
function dueState(task: ProjectTaskItem): { edge: string; word?: string; fg?: string } {
  if (task.status === 'done') return { edge: TONE.done.dot };
  if (!task.dueDateISO) return { edge: '#C9D2DF' };
  const n = daysLeft(task.dueDateISO);
  if (n < 0) return { edge: TONE.late.dot, word: `เลยกำหนด ${-n} วัน`, fg: TONE.late.fg };
  if (n <= DUE_SOON_DAYS) return { edge: TONE.revise.dot, word: n === 0 ? 'วันนี้' : n === 1 ? 'พรุ่งนี้' : `อีก ${n} วัน`, fg: TONE.revise.fg };
  return { edge: TONE.work.dot };
}

const CHIP = 'inline-flex items-center gap-1 h-7 px-2.5 rounded-full text-[12px] text-ink-2 bg-soft hover:bg-soft-2 cursor-pointer transition-colors tabular-nums';
// ThaiDatePicker's field button, shrunk to a chip (descendant selectors outrank its own p-2.5/border).
const DATE_CHIP = 'inline-block [&>div>button]:h-7 [&>div>button]:px-2.5 [&>div>button]:py-0 [&>div>button]:gap-1 [&>div>button]:text-[12px] [&>div>button]:rounded-full [&>div>button]:border-transparent [&>div>button]:bg-soft hover:[&>div>button]:bg-soft-2';

function Card({ task, me }: { task: ProjectTaskItem; me?: string }) {
  const { employees, documents, handleTaskAction, handleUpdateProjectTask, handleDeleteProjectTask } = useAppData();
  const files = useMemo(() => attachedFilesOf(task, documents), [task, documents]);
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [moving, setMoving] = useState(false);
  const [moved, setMoved] = useState('');
  const canMove = !!me && task.creatorEmployeeId === me && !task.parentTaskId;
  const done = task.status === 'done';
  const others = task.assigneeEmployeeIds.filter((id) => id !== me);
  // Same rule as the popup's งานของฉัน: nobody reviews, not 🚩, I'm the only doer.
  const own = !task.isImportant && (task.reviewerEmployeeIds ?? []).length === 0 && !!me
    && task.assigneeEmployeeIds.includes(me) && others.length === 0;
  const editable = own && !done;
  const checklistDone = task.checklist.filter((c) => c.done).length;
  const note = plain(task.description);
  const pill = !done && !own ? STATUS_PILL[task.status] : undefined;
  const due = dueState(task);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await fn(); } catch (err) {
      setError(err instanceof ApiError ? err.message : 'ทำรายการไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally { setBusy(false); }
  };
  const remove = async () => {
    if (busy || !(await confirm({ title: 'ลบงานนี้?', message: `"${task.title}" จะถูกลบออกจากงานส่วนตัว`, confirmLabel: 'ลบงาน', tone: 'danger' }))) return;
    // Never started = deleted for real. Already worked on = the server keeps it (ถังขยะ, กู้คืนได้ 30 วัน).
    run(async () => {
      try { await handleDeleteProjectTask(task.id); } catch (err) {
        if (err instanceof ApiError && err.status === 409) await handleTaskAction(task.id, 'cancel', { note: 'ลบจากงานส่วนตัว' });
        else throw err;
      }
    });
  };
  const setDue = (iso: string) => run(() => handleUpdateProjectTask(task.id, { dueDate: iso || null }));
  const openNote = () => { setNoteDraft(task.description ?? ''); setNoteOpen(true); };
  const saveNote = () => {
    setNoteOpen(false);
    if (noteDraft.trim() === (task.description ?? '').trim()) return;
    run(() => handleUpdateProjectTask(task.id, { description: noteDraft.trim() }));
  };

  return (
    <li className={`group relative flex items-start gap-3 rounded-2xl border border-line bg-white shadow-card pl-5 pr-3 py-3.5 transition-opacity ${done ? 'opacity-70' : ''}`}>
      <span aria-hidden className="absolute left-0 top-3 bottom-3 w-[3px] rounded-r-full" style={{ background: due.edge }} />
      <div className="min-w-0 flex-1">
        <button type="button" onClick={() => openTaskPopup(task.id)} data-task-id={task.id} className="flex items-center gap-2 min-w-0 max-w-full text-left cursor-pointer">
          <NewsDot taskId={task.id} />
          <span className={`truncate text-[15px] ${done ? 'line-through text-ink-3' : 'font-semibold text-ink hover:text-brand-ink'}`}>{task.title}</span>
          {pill && <span className={`${PILL} !py-0 !text-[11.5px] shrink-0`} style={{ color: TONE[pill.tone].fg, background: TONE[pill.tone].bg }}>{pill.l}</span>}
        </button>

        {/* โน้ต: shown under the title; on your own card you edit it right here */}
        {noteOpen ? (
          <textarea autoFocus value={noteDraft} onChange={(e) => setNoteDraft(e.target.value)} onBlur={saveNote} rows={2}
            onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setNoteOpen(false); } if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveNote(); } }}
            placeholder="เขียนโน้ต · Enter บันทึก · Shift+Enter ขึ้นบรรทัด"
            className="mt-1.5 w-full rounded-[10px] border border-line-2 bg-white px-3 py-2 text-[13px] text-ink placeholder:text-[#767676] focus:outline-none focus:border-ink-3 resize-none" />
        ) : note && !done ? (
          editable
            ? <button type="button" onClick={openNote} className="block w-full mt-0.5 text-left text-[12.5px] text-[#6F6F6F] line-clamp-3 whitespace-pre-line hover:text-ink cursor-text">{note}</button>
            : <p className="mt-0.5 text-[12.5px] text-[#6F6F6F] line-clamp-3 whitespace-pre-line">{note}</p>
        ) : null}

        {files.length > 0 && !done && (
          <div className="flex flex-wrap items-center gap-1.5 mt-2">
            {files.slice(0, 3).map((d) => {
              const v = getItemVisual(d);
              return (
                <button key={d.id} type="button" onClick={() => openTaskPopup(task.id)} data-task-id={task.id} title={d.name}
                  className="inline-flex items-center gap-1.5 h-7 max-w-[200px] px-2.5 rounded-[8px] border border-line bg-white text-[12px] text-ink-2 hover:bg-soft cursor-pointer">
                  <v.Icon size={13} className={`shrink-0 ${v.color}`} /><span className="truncate">{d.name}</span>
                </button>
              );
            })}
            {files.length > 3 && <button type="button" onClick={() => openTaskPopup(task.id)} data-task-id={task.id} className="h-7 px-2 text-[12px] font-semibold text-ink-3 hover:text-ink cursor-pointer">+{files.length - 3} ไฟล์</button>}
          </div>
        )}
        {!done && (
          <div className="flex flex-wrap items-center gap-1.5 mt-2">
            {editable ? (
              <span className={DATE_CHIP}><ThaiDatePicker value={task.dueDateISO ?? ''} onChange={setDue} placeholder="+ วันส่ง" /></span>
            ) : task.dueDate ? <span className={`${CHIP} cursor-default hover:bg-soft`}>{task.dueDate}</span> : null}
            {due.word && <span className="text-[12px] font-semibold px-1" style={{ color: due.fg }}>{due.word}</span>}
            {task.checklist.length > 0 && (
              <button type="button" onClick={() => openTaskPopup(task.id)} data-task-id={task.id} className={`${CHIP} ${checklistDone === task.checklist.length ? '!text-[#1F6F66]' : ''}`}><ListChecks size={13} /> {checklistDone}/{task.checklist.length}</button>
            )}
            {(task.commentCount ?? 0) > 0 && <button type="button" onClick={() => openTaskPopup(task.id)} data-task-id={task.id} className={CHIP}><MessageSquare size={13} /> {task.commentCount}</button>}
            {others.length > 0 && (
              <span className="inline-flex items-center gap-1.5 h-7 px-1 text-[12px] text-ink-3">
                <span className="flex -space-x-1.5">
                  {others.slice(0, 3).map((id) => {
                    const emp = employees.find((e) => e.id === id);
                    return emp ? <span key={id} className="rounded-full ring-2 ring-white"><EmployeeAvatar name={emp.name} sizePx={18} /></span> : null;
                  })}
                </span>
                ทำร่วม {others.length} คน
              </span>
            )}
            {editable && !note && !noteOpen && <button type="button" onClick={openNote} className={`${CHIP} bg-transparent text-ink-3 hover:text-ink`}><StickyNote size={13} /> โน้ต</button>}
            {canMove && <button type="button" onClick={() => setMoving(true)} className={`${CHIP} bg-transparent text-ink-3 hover:text-ink`}><FolderInput size={13} /> ย้ายเข้าโครงการ</button>}
          </div>
        )}
        {error && <p className="mt-1.5 text-[12px] text-[#B42318]" role="alert">{error}</p>}
        {moved && <p className="mt-1.5 text-[12px] text-[#1F6F66]" role="status">{moved}</p>}
      </div>
      {moving && <MoveTaskDialog taskId={task.id} onClose={() => setMoving(false)} onDone={setMoved} />}

      {/* ดูงาน = a real button (ผู้ใช้ 2569-12-21: บางคนไม่รู้ว่ากดที่ชื่องานได้) · เสร็จแล้ว lives inside the task */}
      <div className="shrink-0 flex items-center gap-1">
        <button type="button" onClick={() => openTaskPopup(task.id)} data-task-id={task.id} className={`${BTN_SM} pr-2`}>ดูงาน <ChevronRight size={14} className="-ml-0.5" /></button>
        {own ? (
          <button type="button" onClick={remove} disabled={busy} title="ลบงาน" aria-label={`ลบงาน ${task.title}`}
            className="w-8 h-8 rounded-[9px] border border-line-2 bg-white flex items-center justify-center text-ink-3 hover:text-[#B42318] hover:border-[#F3C5C5] hover:bg-[#FDF2F3] cursor-pointer transition-colors disabled:opacity-50">
            <Trash2 size={14} />
          </button>
        ) : <span className="w-8" aria-hidden />}
      </div>
    </li>
  );
}

export default function PrivateTaskList({ tasks, currentUserId }: { tasks: ProjectTaskItem[]; currentUserId?: string }) {
  const open = useMemo(() => tasks.filter((t) => t.status !== 'done'), [tasks]);
  const done = useMemo(() => tasks.filter((t) => t.status === 'done'), [tasks]);
  const [showDone, setShowDone] = useState(false);

  return (
    // A white card with the header row, like งานประจำ (ผู้ใช้ 22 ธ.ค. 2569: the bare list looked empty).
    <section className="bg-white rounded-2xl border border-line shadow-card overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-[18px] py-3.5 border-b border-line">
        <h2 className="inline-flex items-center gap-2 whitespace-nowrap text-[15px] font-bold text-ink">
          <Lock size={16} className="text-ink-3" /> งานส่วนตัว
          <span className="text-[12.5px] font-normal text-ink-3 tabular-nums">ค้าง {open.length}{done.length > 0 ? ` · เสร็จ ${done.length}` : ''}</span>
        </h2>
        <button type="button" onClick={() => openStandaloneTask({ private: true })} className={`${BTN_PRI} whitespace-nowrap`}><Plus size={15} /> <span className="max-sm:hidden">จดงานส่วนตัว</span><span className="sm:hidden">จดงาน</span></button>
      </div>

      {tasks.length === 0 ? (
        <p className="px-6 py-12 text-center text-[13px] text-ink-3">ยังไม่มีงานส่วนตัว · เห็นแค่คุณกับคนที่ทำร่วม</p>
      ) : (
        <div className="p-3.5 space-y-2.5">
          {open.length === 0
            ? <p className="px-6 py-6 text-center text-[13px] text-ink-3">ไม่มีงานค้าง</p>
            : <ul className="space-y-2.5">{open.map((t) => <Card key={t.id} task={t} me={currentUserId} />)}</ul>}
          {done.length > 0 && (
            <>
              <button type="button" onClick={() => setShowDone((v) => !v)} aria-expanded={showDone}
                className="flex items-center gap-1.5 px-1 pt-1 text-[12.5px] font-semibold text-ink-3 hover:text-ink cursor-pointer">
                <ChevronDown size={15} className={`transition-transform ${showDone ? '' : '-rotate-90'}`} /> เสร็จแล้ว <span className="font-normal tabular-nums">{done.length}</span>
              </button>
              {showDone && <ul className="space-y-2.5">{done.map((t) => <Card key={t.id} task={t} me={currentUserId} />)}</ul>}
            </>
          )}
        </div>
      )}
    </section>
  );
}
