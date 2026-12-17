import { useEffect, useState, FormEvent } from 'react';
import { Paperclip, Link2, Trash2 } from 'lucide-react';
import { Employee, LinkedDoc } from '../../types';
import { ProjectTaskItem } from './types';
import { readFileAsDataUrl, MAX_FILE_BYTES, formatFileSize, getItemVisual, suggestLinkName } from '../../lib/docFiles';
import { nowTimestamp } from '../../lib/datetime';
import PeoplePicker from '../ui/PeoplePicker';
import { useConfirm } from '../../context/ConfirmContext';
import { stepConfirm, ConfirmedStep } from '../../lib/stepConfirm';
import { ApiError } from '../../lib/api';

export interface TaskSubmitFormProps {
  // The popup's bottom bar holds the "ส่งงาน" button (<button form={formId}>) — this form has no buttons.
  formId: string;
  task: ProjectTaskItem;
  employees: Employee[];
  documents: LinkedDoc[];
  projectDocFolderId?: string | null;
  // Restricts the reviewer picker to people already on this task's project (owners + members) —
  // an empty list leaves it open to everyone, same "unowned = open" convention used elsewhere.
  projectMemberIds?: string[];
  currentUserId: string;
  currentUserName: string;
  onAddDocument: (doc: Omit<LinkedDoc, 'id'>) => Promise<LinkedDoc>;
  onSubmit: (taskId: string, updates: Partial<ProjectTaskItem>) => Promise<void>;
  onDone: () => void;
  onBusyChange?: (busy: boolean) => void;
  // When true (tasks/subtasks with no reviewer closing themselves), hides the reviewer picker and submits without requiring one.
  allowNoReviewer?: boolean;
}

// The "ส่งงาน" form inside the task popup (mockup 2569-11-30). The reviewer was picked when the task was
// made, so it isn't asked again — only an old task without one shows the picker. A note and files/links
// (each becomes a Drive item tagged with this task). Moves the task to 'review' (or 'done' when allowNoReviewer).
export default function TaskSubmitForm({
  formId, task, employees, documents, projectDocFolderId, projectMemberIds, currentUserId, currentUserName,
  onAddDocument, onSubmit, onDone, onBusyChange, allowNoReviewer = false,
}: TaskSubmitFormProps) {
  const confirm = useConfirm();
  const needsReviewer = !allowNoReviewer && (task.reviewerEmployeeIds ?? []).length === 0;
  const [reviewerIds, setReviewerIds] = useState<string[]>(task.reviewerEmployeeIds ?? []);
  const [reviewerMissing, setReviewerMissing] = useState(false);
  const [note, setNote] = useState('');
  const [pickedFiles, setPickedFiles] = useState<globalThis.File[]>([]);
  const [pickedLinks, setPickedLinks] = useState<{ name: string; url: string }[]>([]);
  const [linkUrl, setLinkUrl] = useState('');
  const [fileError, setFileError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  useEffect(() => { onBusyChange?.(isSubmitting); }, [isSubmitting]);

  const [droppedIds, setDroppedIds] = useState<string[]>([]);
  const keptIds = (task.submissionFileIds ?? []).filter((id) => !droppedIds.includes(id));
  const existingFiles = keptIds
    .map((id) => documents.find((d) => d.id === id))
    .filter((d): d is LinkedDoc => Boolean(d));

  const handleFilesPicked = (fileList: FileList | null) => {
    setFileError('');
    if (!fileList) return;
    const oversized: string[] = [];
    const accepted: globalThis.File[] = [];
    Array.from(fileList).forEach((f) => {
      if (f.size > MAX_FILE_BYTES) oversized.push(f.name);
      else accepted.push(f);
    });
    if (oversized.length > 0) setFileError(`ไฟล์ใหญ่เกิน ${formatFileSize(MAX_FILE_BYTES)} ถูกข้าม: ${oversized.join(', ')}`);
    setPickedFiles((prev) => [...prev, ...accepted]);
  };
  const addPickedLink = () => {
    const url = linkUrl.trim();
    if (!url) return;
    setPickedLinks((prev) => [...prev, { name: suggestLinkName(url) || url, url }]);
    setLinkUrl('');
  };

  const projectMemberIdSet = new Set(projectMemberIds ?? []);
  const selectableEmployees = (projectMemberIdSet.size === 0 ? employees : employees.filter((e) => projectMemberIdSet.has(e.id) || reviewerIds.includes(e.id)))
    .filter((e) => !task.assigneeEmployeeIds.includes(e.id));

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    if (!allowNoReviewer && reviewerIds.length === 0) { setReviewerMissing(true); return; }
    const ask = stepConfirm(allowNoReviewer ? 'close_self' : 'submit', task.title);
    const items = pickedFiles.length + pickedLinks.length + keptIds.length;
    if (!(await confirm({ ...ask, message: `${ask.message}${items ? ` พร้อมไฟล์/ลิงก์ ${items} รายการ` : ' (ไม่มีไฟล์แนบ)'}` }))) return;
    setFormError('');
    setIsSubmitting(true);
    try {
      // Files land in the task's own folder when it has one, else the project's root Drive folder.
      const taskFolder = documents.find((d) => d.kind === 'folder' && d.taskId === task.id);
      const parentId = taskFolder?.id ?? projectDocFolderId ?? null;
      const date = nowTimestamp();
      // Scoped 'โครงการ' so the reviewer and the rest of the project team can open them.
      const newFileIds: string[] = [];
      for (const file of pickedFiles) {
        const created = await onAddDocument({
          name: file.name, kind: 'file', parentId, taskId: task.id,
          fileDataUrl: await readFileAsDataUrl(file), fileMimeType: file.type || 'application/octet-stream', fileSize: file.size,
          scope: 'โครงการ', projectId: task.projectId, creatorEmployeeId: currentUserId, version: 1, lastUpdated: date, updatedBy: currentUserName,
          history: [{ version: 1, updatedBy: currentUserName, date, note: 'แนบไฟล์ตอนส่งงาน' }],
        });
        newFileIds.push(created.id);
      }
      // Links attach exactly like files — both are just LinkedDoc ids in submissionFileIds.
      for (const link of pickedLinks) {
        const created = await onAddDocument({
          name: link.name, kind: 'link', parentId, taskId: task.id, url: link.url,
          scope: 'โครงการ', projectId: task.projectId, creatorEmployeeId: currentUserId, version: 1, lastUpdated: date, updatedBy: currentUserName,
          history: [{ version: 1, updatedBy: currentUserName, date, note: 'แนบลิงก์ตอนส่งงาน' }],
        });
        newFileIds.push(created.id);
      }
      await onSubmit(task.id, {
        status: allowNoReviewer ? 'done' : 'review',
        reviewerEmployeeIds: reviewerIds,
        submissionNote: note.trim() || undefined,
        submissionFileIds: [...keptIds, ...newFileIds],
        reviewNote: '',
      });
      onDone();
    } catch (err) {
      // Say why (e.g. งานย่อยยังไม่เสร็จ) — a bare "try again" just makes people press it again.
      setFormError(err instanceof ApiError && err.message ? err.message : 'ส่งงานไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsSubmitting(false);
    }
  };

  const label = 'block text-[12.5px] font-semibold text-ink mb-1.5';
  const fileRow = (key: string, Icon: typeof Paperclip, color: string, name: string, sub: string, onRemove?: () => void, tag?: string) => (
    <div key={key} className={`flex items-center gap-2.5 p-2 border rounded-[10px] ${onRemove ? 'border-[#CFE0FF] bg-[#F1F6FF]' : 'border-line bg-white'}`}>
      <span className="w-7 h-7 rounded-lg bg-white border border-line flex items-center justify-center shrink-0"><Icon size={15} className={color} /></span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12.5px] font-semibold text-ink">{name}</span>
        {sub && <span className="block truncate text-[11px] text-ink-3">{sub}</span>}
      </span>
      {tag && <span className="text-[11px] text-ink-3 shrink-0">{tag}</span>}
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label={`เอา ${name} ออก`} className="text-ink-3 hover:text-[#B42318] cursor-pointer shrink-0"><Trash2 size={14} /></button>
      )}
    </div>
  );

  return (
    <form id={formId} onSubmit={handleSubmit} className="space-y-3.5">
      {needsReviewer && (
        <PeoplePicker
          id={`${formId}-reviewer`}
          label="ผู้ตรวจ"
          people={selectableEmployees}
          value={reviewerIds}
          onChange={(ids) => { setReviewerIds(ids); if (ids.length) setReviewerMissing(false); }}
          meId={currentUserId}
          placeholder="เลือกผู้ตรวจ"
          invalid={reviewerMissing}
        />
      )}
      {reviewerMissing && <p role="alert" className="-mt-2 text-[12px] font-medium text-[#B42318]">กรุณาเลือกผู้ตรวจ</p>}

      <div>
        <label htmlFor={`${formId}-note`} className={label}>{allowNoReviewer ? 'บันทึกการส่งงาน / สรุปผล' : 'บันทึกถึงผู้ตรวจ'} <span className="font-normal text-ink-3">· ไม่บังคับ</span></label>
        <textarea id={`${formId}-note`} rows={3} placeholder="สรุปสิ่งที่ทำ" value={note} onChange={(e) => setNote(e.target.value)}
          className="w-full p-3 text-[13.5px] border border-line-2 rounded-[10px] placeholder:text-[#767676] focus:outline-none focus:border-brand" />
      </div>

      <div className="space-y-2">
        {existingFiles.length > 0 && (
          <div className="space-y-1.5">{existingFiles.map((doc) => { const { Icon, color } = getItemVisual(doc); return fileRow(doc.id, Icon, color, doc.name, '', () => setDroppedIds((p) => [...p, doc.id]), 'ส่งไปแล้ว'); })}</div>
        )}
        <div className="flex flex-wrap gap-2">
          <label className="inline-flex items-center gap-1.5 h-9 px-3 rounded-[10px] border border-dashed border-line-2 text-[13px] text-ink-2 hover:bg-soft cursor-pointer">
            <Paperclip size={15} /> แนบไฟล์
            <input type="file" multiple className="hidden" onChange={(e) => { handleFilesPicked(e.target.files); e.target.value = ''; }} />
          </label>
          <div className="flex-1 min-w-[200px] flex gap-1.5">
            <input type="url" value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addPickedLink(); } }}
              placeholder="แปะลิงก์" aria-label="แปะลิงก์"
              className="flex-1 min-w-0 h-9 px-3 text-[13px] border border-line-2 rounded-[10px] placeholder:text-[#767676] focus:outline-none focus:border-brand" />
            <button type="button" onClick={addPickedLink} disabled={!linkUrl.trim()} aria-label="แนบลิงก์"
              className="w-9 h-9 shrink-0 rounded-[10px] border border-line-2 text-ink-2 hover:bg-soft flex items-center justify-center cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"><Link2 size={15} /></button>
          </div>
        </div>
        {fileError && <p className="text-xs text-[#B42318]">{fileError}</p>}
        {(pickedFiles.length > 0 || pickedLinks.length > 0) && (
          <div className="space-y-1.5">
            {pickedFiles.map((f, idx) => {
              const { Icon, color } = getItemVisual({ kind: 'file', name: f.name, fileMimeType: f.type });
              return fileRow(`file-${idx}`, Icon, color, f.name, formatFileSize(f.size), () => setPickedFiles((prev) => prev.filter((_, i) => i !== idx)));
            })}
            {pickedLinks.map((link, idx) => {
              const { Icon, color } = getItemVisual({ kind: 'link', name: link.name });
              return fileRow(`link-${idx}`, Icon, color, link.name, link.url, () => setPickedLinks((prev) => prev.filter((_, i) => i !== idx)));
            })}
          </div>
        )}
      </div>

      {formError && <p className="text-xs text-[#B42318] bg-[#FDF2F3] rounded-lg px-3 py-2">{formError}</p>}
    </form>
  );
}
