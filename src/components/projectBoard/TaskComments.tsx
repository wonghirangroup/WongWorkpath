import { Fragment, ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Send, Trash2 } from 'lucide-react';
import { Employee, TaskComment } from '../../types';
import { displayName } from '../../lib/people';
import { getAvatarColor } from '../../lib/avatarColor';
import { useAppData } from '../../context/AppDataContext';
import { formatRelativeTimeTh } from '../../lib/datetime';
import { canManageEmployees } from '../../lib/permissions';
import { fetchTaskComments, createTaskComment, deleteTaskCommentRemote, ApiError } from '../../lib/api';
import { rememberTaskComments, takeTaskComments } from '../../lib/taskDetailCache';
import { linkifyText } from '../ui/LinkText';
import { LinkPreviews } from '../ui/LinkPreview';
import type { ProjectRow, ProjectTaskItem } from './types';

// แท็กชื่อ @ (ผู้ใช้ 2569-12-22): who the box offers — must match mentionTargets() in
// server/routes/project-tasks.ts. Project task → its team + the task's own people · public task outside
// a project → everyone · private task → only its own people. No deactivated accounts, Super Admin or me.
export function mentionableFor(task: ProjectTaskItem, project: ProjectRow | undefined, employees: Employee[], me?: string): Employee[] {
  const ids = new Set<string>([...task.assigneeEmployeeIds, ...(task.reviewerEmployeeIds ?? []), task.creatorEmployeeId ?? '']);
  if (project) [...project.ownerEmployeeIds, ...(project.memberEmployeeIds ?? [])].forEach((id) => ids.add(id));
  const everyone = !task.projectId && task.visibility !== 'private';
  return employees.filter((e) => e.id !== me && e.isActive !== false && e.accountType !== 'superadmin' && (everyone || ids.has(e.id)));
}

const escapeRe = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// "@ชื่อ" of anyone in the company shows in brand blue inside a comment (longest names first, so
// "@ปิ๋ว ใหญ่" wins over "@ปิ๋ว").
function renderWithMentions(text: string, names: string[]): ReactNode {
  if (names.length === 0 || !text.includes('@')) return linkifyText(text);
  const re = new RegExp(`(@(?:${names.map(escapeRe).join('|')}))`, 'g');
  return text.split(re).map((part, i) => (i % 2 === 1
    ? <span key={i} className="text-brand font-semibold">{part}</span>
    : <Fragment key={i}>{linkifyText(part, `p${i}`)}</Fragment>));
}

// A task's "ความคิดเห็น" thread — shared by TaskDetailModal (popup) and TaskDetailView (full page).
// Open to anyone who can see the task (reading is company-wide), not gated behind task ownership.
// Comments are fetched when it mounts for a task; opening/posting marks the thread read server-side.
export default function TaskComments({ taskId, employees, maxHeightClass = 'max-h-64', onCountChange, mentionable = [] }: {
  taskId: string;
  employees: Employee[];
  maxHeightClass?: string;
  onCountChange?: (n: number) => void;
  mentionable?: Employee[];
}) {
  const { currentUser, reportAppError, handleTaskCommentCountChange } = useAppData();
  const [comments, setComments] = useState<TaskComment[]>([]);
  const [loading, setLoading] = useState(false);
  const [draft, setDraft] = useState('');
  const [isPosting, setIsPosting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  // @-mention picker: who was picked in this draft, and the "@คำ" being typed right before the caret.
  const [picked, setPicked] = useState<Employee[]>([]);
  const [query, setQuery] = useState<{ start: number; text: string } | null>(null);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const allNames = useMemo(() => [...new Set(employees.map((e) => displayName(e)).filter(Boolean))].sort((a, b) => b.length - a.length), [employees]);
  const matches = useMemo(() => {
    if (!query) return [];
    const q = query.text.toLowerCase();
    return mentionable.filter((e) => !q || displayName(e).toLowerCase().includes(q) || e.name.toLowerCase().includes(q)).slice(0, 6);
  }, [query, mentionable]);
  const menuOpen = matches.length > 0;

  const readQuery = (value: string, caret: number) => {
    const m = /(^|\s)@([^\s@]{0,30})$/.exec(value.slice(0, caret));
    setQuery(m && mentionable.length > 0 ? { start: caret - m[2].length - 1, text: m[2] } : null);
    setActive(0);
  };
  const pick = (emp: Employee) => {
    const el = inputRef.current;
    if (!query || !el) return;
    const caret = el.selectionStart ?? draft.length;
    const tag = `@${displayName(emp)} `;
    const next = draft.slice(0, query.start) + tag + draft.slice(caret);
    setDraft(next);
    setPicked((prev) => (prev.some((p) => p.id === emp.id) ? prev : [...prev, emp]));
    setQuery(null);
    const pos = query.start + tag.length;
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(pos, pos); });
  };

  useEffect(() => {
    let cancelled = false;
    // Already loaded by the task popup before it opened (lib/taskDetailCache) — show that at once; the load below
    // (which also marks the thread read — the preload only peeked) refreshes it quietly.
    const ready = takeTaskComments(taskId);
    if (ready) { setComments(ready); setLoading(false); } else setLoading(true);
    fetchTaskComments(taskId)
      .then((rows) => {
        if (cancelled) return;
        setComments(rows);
        rememberTaskComments(taskId, rows);
        // The GET marks this viewer's thread read, so the unread badge is 0 now (not rows.length).
        handleTaskCommentCountChange(taskId, 0);
      })
      .catch(() => { if (!cancelled && !ready) reportAppError('โหลดความคิดเห็นไม่สำเร็จ'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId]);
  useEffect(() => { onCountChange?.(comments.length); }, [comments.length, onCountChange]);

  const post = async () => {
    const content = draft.trim();
    if (!content || isPosting) return;
    setIsPosting(true);
    try {
      // Only people whose "@ชื่อ" is still in the text (deleted tags don't notify).
      const mentionIds = picked.filter((e) => content.includes(`@${displayName(e)}`)).map((e) => e.id);
      const created = await createTaskComment(taskId, content, mentionIds);
      setComments((prev) => [...prev, created]);
      handleTaskCommentCountChange(taskId, 0);
      setDraft('');
      setPicked([]);
      setQuery(null);
    } catch (err) {
      reportAppError(err instanceof ApiError ? err.message : 'แสดงความคิดเห็นไม่สำเร็จ');
    } finally {
      setIsPosting(false);
    }
  };

  const remove = async (commentId: string) => {
    if (deletingId) return;
    setDeletingId(commentId);
    try {
      await deleteTaskCommentRemote(taskId, commentId);
      setComments((prev) => prev.filter((c) => c.id !== commentId));
      handleTaskCommentCountChange(taskId, 0);
    } catch (err) {
      reportAppError(err instanceof ApiError ? err.message : 'ลบความคิดเห็นไม่สำเร็จ');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div>
      {/* Scrolls on its own once a thread grows, keeping the compose box in view. */}
      <div className={`${maxHeightClass} overflow-y-auto pr-1 space-y-3`}>
        {loading ? (
          <p className="text-sm text-[#6F6F6F]">กำลังโหลด...</p>
        ) : (
          <>
            {comments.length === 0 && <p className="text-sm text-[#6F6F6F]">ยังไม่มีความคิดเห็น</p>}
            {comments.map((comment) => {
              const author = comment.authorEmployeeId ? employees.find((e) => e.id === comment.authorEmployeeId) : undefined;
              const canDelete = Boolean(currentUser && (comment.authorEmployeeId === currentUser.id || canManageEmployees(currentUser)));
              return (
                <div key={comment.id} className="flex items-start gap-2.5">
                  {author?.avatar ? (
                    <img src={author.avatar} alt="" className="w-7 h-7 rounded-full object-cover shrink-0" />
                  ) : (
                    <span className="w-7 h-7 rounded-full flex items-center justify-center text-white text-[11px] font-bold shrink-0" style={{ backgroundColor: getAvatarColor(author ? author.name : '?') }}>
                      {author ? author.name.trim().charAt(0).toUpperCase() : '?'}
                    </span>
                  )}
                  <div className="min-w-0 flex-1 bg-[#F6F6F6] rounded-xl px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-baseline gap-1.5 min-w-0">
                        <span className="text-xs font-bold text-[#272220] truncate">{author ? displayName(author) : 'ผู้ใช้ที่ถูกลบ'}</span>
                        <span className="text-[11px] text-[#6F6F6F] shrink-0">{formatRelativeTimeTh(comment.createdAt)}</span>
                      </span>
                      {canDelete && (
                        <button type="button" onClick={() => remove(comment.id)} disabled={deletingId === comment.id} aria-label="ลบความคิดเห็น" className="text-slate-500 hover:text-red-600 cursor-pointer shrink-0 disabled:opacity-50 disabled:cursor-not-allowed">
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                    <p className="text-sm text-[#272220] whitespace-pre-wrap break-words mt-0.5">{renderWithMentions(comment.content, allNames)}</p>
                    <LinkPreviews text={comment.content} />
                  </div>
                </div>
              );
            })}
          </>
        )}
      </div>

      <div className="relative flex items-end gap-2 mt-3">
        {menuOpen && (
          <ul role="listbox" aria-label="แท็กชื่อ" className="absolute left-0 bottom-full mb-1.5 z-20 w-64 max-w-full bg-white border border-slate-200 rounded-xl shadow-lg py-1">
            {matches.map((emp, i) => (
              <li key={emp.id} role="option" aria-selected={i === active}>
                <button
                  type="button"
                  onMouseDown={(e) => { e.preventDefault(); pick(emp); }}
                  onMouseEnter={() => setActive(i)}
                  className={`w-full flex items-center gap-2 px-3 py-1.5 text-left cursor-pointer ${i === active ? 'bg-soft' : ''}`}
                >
                  {emp.avatar ? (
                    <img src={emp.avatar} alt="" className="w-6 h-6 rounded-full object-cover shrink-0" />
                  ) : (
                    <span className="w-6 h-6 rounded-full flex items-center justify-center text-white text-[11px] font-bold shrink-0" style={{ backgroundColor: getAvatarColor(emp.name) }}>
                      {emp.name.trim().charAt(0).toUpperCase()}
                    </span>
                  )}
                  <span className="min-w-0">
                    <span className="block text-[13px] text-[#272220] truncate">{displayName(emp)}</span>
                    {emp.role && <span className="block text-[11px] text-[#6F6F6F] truncate">{emp.role}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <textarea
          ref={inputRef}
          value={draft}
          onChange={(e) => { setDraft(e.target.value); readQuery(e.target.value, e.target.selectionStart ?? e.target.value.length); }}
          onClick={(e) => readQuery(e.currentTarget.value, e.currentTarget.selectionStart ?? 0)}
          onBlur={() => setQuery(null)}
          onKeyDown={(e) => {
            if (menuOpen) {
              if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => (a + 1) % matches.length); return; }
              if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => (a - 1 + matches.length) % matches.length); return; }
              if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(matches[active]); return; }
              if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setQuery(null); return; }
            }
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); post(); }
          }}
          placeholder={mentionable.length > 0 ? 'แสดงความคิดเห็น... พิมพ์ @ เพื่อแท็กชื่อ (Enter เพื่อส่ง)' : 'แสดงความคิดเห็น... (Enter เพื่อส่ง)'}
          aria-label="แสดงความคิดเห็น"
          rows={1}
          className="flex-1 resize-none text-sm border border-slate-200 rounded-lg px-3 py-2 focus:outline-none focus:border-[#0066FF] placeholder:text-[#767676]"
        />
        <button type="button" onClick={post} disabled={!draft.trim() || isPosting} aria-label="ส่งความคิดเห็น" className="h-9 w-9 shrink-0 flex items-center justify-center rounded-lg bg-[#0066FF] text-white hover:bg-[#0052d6] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors">
          <Send size={15} />
        </button>
      </div>
    </div>
  );
}
