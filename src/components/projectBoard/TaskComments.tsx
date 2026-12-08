import { useEffect, useState } from 'react';
import { Send, Trash2 } from 'lucide-react';
import { Employee, TaskComment } from '../../types';
import { displayName } from '../../lib/people';
import { getAvatarColor } from '../../lib/avatarColor';
import { useAppData } from '../../context/AppDataContext';
import { formatRelativeTimeTh } from '../../lib/datetime';
import { canManageEmployees } from '../../lib/permissions';
import { fetchTaskComments, createTaskComment, deleteTaskCommentRemote, ApiError } from '../../lib/api';
import { takeTaskComments } from '../../lib/taskDetailCache';

// A task's "ความคิดเห็น" thread — shared by TaskDetailModal (popup) and TaskDetailView (full page).
// Open to anyone who can see the task (reading is company-wide), not gated behind task ownership.
// Comments are fetched when it mounts for a task; opening/posting marks the thread read server-side.
export default function TaskComments({ taskId, employees, maxHeightClass = 'max-h-64', onCountChange }: {
  taskId: string;
  employees: Employee[];
  maxHeightClass?: string;
  onCountChange?: (n: number) => void;
}) {
  const { currentUser, reportAppError, handleTaskCommentCountChange } = useAppData();
  const [comments, setComments] = useState<TaskComment[]>([]);
  const [loading, setLoading] = useState(false);
  const [draft, setDraft] = useState('');
  const [isPosting, setIsPosting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    // Already loaded by the task popup before it opened (lib/taskDetailCache) — use that, no second fetch.
    const ready = takeTaskComments(taskId);
    if (ready) { setComments(ready); setLoading(false); handleTaskCommentCountChange(taskId, 0); return; }
    setLoading(true);
    fetchTaskComments(taskId)
      .then((rows) => {
        if (cancelled) return;
        setComments(rows);
        // The GET marks this viewer's thread read, so the unread badge is 0 now (not rows.length).
        handleTaskCommentCountChange(taskId, 0);
      })
      .catch(() => { if (!cancelled) reportAppError('โหลดความคิดเห็นไม่สำเร็จ'); })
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
      const created = await createTaskComment(taskId, content);
      setComments((prev) => [...prev, created]);
      handleTaskCommentCountChange(taskId, 0);
      setDraft('');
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
                    <p className="text-sm text-[#272220] whitespace-pre-wrap break-words mt-0.5">{comment.content}</p>
                  </div>
                </div>
              );
            })}
          </>
        )}
      </div>

      <div className="flex items-end gap-2 mt-3">
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); post(); } }}
          placeholder="แสดงความคิดเห็น... (Enter เพื่อส่ง)"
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
