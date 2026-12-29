import { useEffect, useRef, useState } from 'react';
import { Link2, Paperclip } from 'lucide-react';
import { useAppData } from '../../context/AppDataContext';
import { LinkedDoc } from '../../types';
import { ProjectTaskItem } from './types';
import { DocRow } from './DocRow';
import { ImageThumbs, isImageDoc } from '../ui/ImageViewer';
import { MAX_FILE_BYTES, formatFileSize, readFileAsDataUrl, suggestLinkName } from '../../lib/docFiles';
import { nowTimestamp } from '../../lib/datetime';
import { displayName } from '../../lib/people';
import { ApiError } from '../../lib/api';
import LinkText from '../ui/LinkText';
import { LinkPreviews } from '../ui/LinkPreview';
import { BTN_SM } from '../ui/wp';

// งานของฉัน's รายละเอียด box (ผู้ใช้ 2569-12-21: ให้เหมือนช่อง "บันทึกการส่งงาน" — พิมพ์ในกล่องได้เลย + แนบไฟล์ + แปะลิงก์).
// Text saves with บันทึก (or Ctrl+Enter). Files/links upload right away, tagged with the task like the add-task form does
// (scope โครงการ, the task's project or none) — a งานเดี่ยว's files open only for the people on it and move into the
// project's Drive with it. A name already used becomes "รายงาน (1).pdf" (server).
export default function TaskAttachments({ task, files, canEdit, className }: { task: ProjectTaskItem; files: LinkedDoc[]; canEdit: boolean; className: string }) {
  const { currentUser, projects, handleAddDocument, handleUpdateProjectTask } = useAppData();
  const fileInput = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(task.description ?? '');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [over, setOver] = useState(false);

  // Someone else (or the ✎ form) changed it while this box is untouched → show the new text.
  useEffect(() => { if (!dirty) setDraft(task.description ?? ''); }, [task.description, dirty]);

  const saveText = async () => {
    if (!dirty || saving) return;
    setSaving(true); setError('');
    try {
      await handleUpdateProjectTask(task.id, { description: draft.trim() });
      setDirty(false); setSaved(true); setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'บันทึกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally { setSaving(false); }
  };

  const base = () => {
    const who = currentUser ? displayName(currentUser) : '';
    const date = nowTimestamp();
    return {
      parentId: task.projectId ? projects.find((p) => p.id === task.projectId)?.docFolderId ?? null : null,
      taskId: task.id, scope: 'โครงการ' as const, projectId: task.projectId || undefined, creatorEmployeeId: currentUser?.id,
      version: 1, lastUpdated: date, updatedBy: who, history: [{ version: 1, updatedBy: who, date, note: 'แนบในงาน' }],
    };
  };

  const upload = async (list: FileList | File[]) => {
    const picked = Array.from(list);
    if (picked.length === 0 || !currentUser) return;
    const tooBig = picked.filter((f) => f.size > MAX_FILE_BYTES);
    setBusy(true); setError('');
    const failed: string[] = [];
    for (const file of picked.filter((f) => f.size <= MAX_FILE_BYTES)) {
      try {
        await handleAddDocument({ ...base(), name: file.name, kind: 'file', fileDataUrl: await readFileAsDataUrl(file), fileMimeType: file.type || 'application/octet-stream', fileSize: file.size });
      } catch { failed.push(file.name); }
    }
    setBusy(false);
    setError([
      tooBig.length ? `ไฟล์ใหญ่เกิน ${formatFileSize(MAX_FILE_BYTES)}: ${tooBig.map((f) => f.name).join(', ')}` : '',
      failed.length ? `แนบไม่สำเร็จ: ${failed.join(', ')}` : '',
    ].filter(Boolean).join(' · '));
  };

  const addLink = async () => {
    let url = link.trim();
    if (!url || busy) return;
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    setBusy(true); setError('');
    try {
      await handleAddDocument({ ...base(), name: suggestLinkName(url) || url, kind: 'link', url });
      setLink('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'แนบลิงก์ไม่สำเร็จ');
    } finally { setBusy(false); }
  };

  return (
    <section className={`${className} ${over ? 'ring-2 ring-brand/40' : ''}`}
      onDragOver={canEdit ? (e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } } : undefined}
      onDragLeave={canEdit ? () => setOver(false) : undefined}
      onDrop={canEdit ? (e) => { if (e.dataTransfer.files.length) { e.preventDefault(); setOver(false); upload(e.dataTransfer.files); } } : undefined}>
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <h4 className="text-[13px] font-bold text-ink">รายละเอียด</h4>
        {saved && <span className="text-[12px] text-[#1F6F66]" role="status">บันทึกแล้ว</span>}
      </div>

      {canEdit ? (
        <>
          <textarea rows={4} value={draft} placeholder="เขียนรายละเอียด สิ่งที่ต้องทำ หรือโน้ตของงานนี้" aria-label="รายละเอียด"
            onChange={(e) => { setDraft(e.target.value); setDirty(e.target.value.trim() !== (task.description ?? '').trim()); }}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); saveText(); } }}
            className="w-full p-3 text-[13.5px] text-ink border border-line-2 rounded-[10px] placeholder:text-[#767676] focus:outline-none focus:border-brand resize-y" />
          {dirty && (
            <div className="flex justify-end gap-2 mt-2">
              <button type="button" className={BTN_SM} onClick={() => { setDraft(task.description ?? ''); setDirty(false); }}>ยกเลิก</button>
              <button type="button" disabled={saving} onClick={saveText}
                className="inline-flex items-center h-8 px-3 rounded-[9px] bg-brand hover:bg-brand-hover text-white text-[12.5px] font-semibold cursor-pointer disabled:opacity-50">{saving ? 'กำลังบันทึก…' : 'บันทึก'}</button>
            </div>
          )}
          {!dirty && <LinkPreviews text={task.description} />}
          <div className="flex flex-wrap gap-2 mt-3">
            <button type="button" disabled={busy} onClick={() => fileInput.current?.click()}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-[10px] border border-dashed border-line-2 text-[13px] text-ink-2 hover:bg-soft cursor-pointer disabled:opacity-50">
              <Paperclip size={15} /> {busy ? 'กำลังแนบ…' : 'แนบไฟล์'}
            </button>
            <input ref={fileInput} type="file" multiple hidden onChange={(e) => { if (e.target.files) upload(e.target.files); e.target.value = ''; }} />
            <div className="flex-1 min-w-[200px] flex gap-1.5">
              <input type="url" value={link} onChange={(e) => setLink(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addLink(); } }}
                placeholder="แปะลิงก์" aria-label="แปะลิงก์"
                className="flex-1 min-w-0 h-9 px-3 text-[13px] border border-line-2 rounded-[10px] placeholder:text-[#767676] focus:outline-none focus:border-brand" />
              <button type="button" onClick={addLink} disabled={!link.trim() || busy} aria-label="แนบลิงก์"
                className="w-9 h-9 shrink-0 rounded-[10px] border border-line-2 text-ink-2 hover:bg-soft flex items-center justify-center cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"><Link2 size={15} /></button>
            </div>
          </div>
        </>
      ) : (
        task.description
          ? <><p className="text-[13.5px] text-ink whitespace-pre-line break-words"><LinkText text={task.description} /></p><LinkPreviews text={task.description} /></>
          : <p className="text-[13px] text-ink-3">ยังไม่มีรายละเอียด</p>
      )}

      {files.length > 0 && (
        <div className="mt-3">
          <ImageThumbs docs={files} className="mb-2" />
          <div className="space-y-1.5">{files.filter((d) => !isImageDoc(d)).map((d) => <DocRow key={d.id} doc={d} />)}</div>
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-[12px] text-[#B42318]">{error}</p>}
    </section>
  );
}
