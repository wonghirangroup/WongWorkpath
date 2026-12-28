import { SeenLine } from './SeenLine';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { X, Clock, MapPin, Link2, Ban, Pencil, ArrowUpRight, ListChecks, Folder, Paperclip, Send, NotebookPen, Lock, Check, FileText, Repeat, Bell, Plus, Trash2, Eye } from 'lucide-react';
import { Employee, LinkedDoc, Meeting } from '../../types';
import { displayName } from '../../lib/people';
import { formatThaiDateShort } from '../../lib/datetime';
import { isUrl } from '../../lib/url';
import { useEscapeToClose } from '../../lib/useEscapeToClose';
import EmployeeAvatar from '../EmployeeAvatar';
import { BTN, BTN_PRI } from '../ui/wp';
import { useAppData } from '../../context/AppDataContext';
import { useConfirm } from '../../context/ConfirmContext';
import {
  ApiError,
  MeetingNoteEntry,
  fetchMeetingNoteEntries,
  markMeetingNotesSeen,
  createMeetingNoteEntry,
  updateMeetingNoteEntry,
  deleteMeetingNoteEntry,
} from '../../lib/api';
import { describeRecurrence, reminderLabel } from '../../data/meetingRecurrence';
import { readFileAsDataUrl, MAX_FILE_BYTES, formatFileSize } from '../../lib/docFiles';
import { nowTimestamp, formatThaiDateTimeShort } from '../../lib/datetime';
import LinkText from '../ui/LinkText';
import { isImageDoc, openImageViewer } from '../ui/ImageViewer';

type NoteLink = { label: string; url: string };
type NotifyMode = 'none' | 'all' | 'custom';
type MeetingMember = { id: string; employee: Employee; isOrganizer: boolean };
type ViewedNote = {
  author?: Employee;
  authorFallback: string;
  timestamp?: string;
  wasEdited?: boolean;
  body?: string;
  links: NoteLink[];
  files: LinkedDoc[];
};

function NoteViewerModal({ note, onClose }: { note: ViewedNote | null; onClose: () => void }) {
  useEscapeToClose(Boolean(note), onClose);
  return createPortal(
    <AnimatePresence>
      {note && (
        <motion.div
          key="note-viewer-modal"
          className="fixed inset-0 z-[70] flex items-center justify-center p-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          <div className="absolute inset-0 bg-[rgba(15,19,26,.48)]" onClick={onClose} />
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            role="dialog"
            aria-modal="true"
            aria-label="อ่านบันทึกการประชุม"
            className="relative bg-white rounded-[18px] shadow-2xl w-full max-w-md max-h-[82vh] flex flex-col overflow-hidden"
          >
            <header className="flex items-center justify-between gap-3 px-4 py-3.5 border-b border-line">
              <div className="flex items-center gap-2.5 min-w-0">
                {note.author ? (
                  <Person e={note.author} size={32} />
                ) : (
                  <span className="w-8 h-8 rounded-full bg-soft grid place-items-center text-ink-3 shrink-0">
                    <NotebookPen size={15} />
                  </span>
                )}
                <div className="min-w-0">
                  <p className="text-[14px] font-bold text-ink truncate">
                    {note.author ? displayName(note.author) : note.authorFallback}
                  </p>
                  {note.timestamp && (
                    <p className="text-[11.5px] text-ink-3 tabular-nums">
                      {formatThaiDateTimeShort(note.timestamp)}
                      {note.wasEdited && <span className="ml-1">(แก้ไขแล้ว)</span>}
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="ปิดหน้าต่างบันทึก"
                className="w-8 h-8 rounded-[10px] flex items-center justify-center text-ink-2 hover:bg-soft cursor-pointer shrink-0"
              >
                <X size={17} />
              </button>
            </header>

            <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-3">
              {note.body ? (
                <div className="text-[14px] leading-relaxed text-ink whitespace-pre-wrap break-words">
                  {note.body}
                </div>
              ) : (
                <p className="text-[13px] text-ink-3">ไม่มีข้อความ</p>
              )}
              <NoteAttachmentsList links={note.links} files={note.files} />
            </div>

            <footer className="flex justify-end px-4 py-3 border-t border-line">
              <button type="button" onClick={onClose} className={BTN}>ปิด</button>
            </footer>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}

export function NoteAttachmentsList({
  links,
  files,
  onRemoveLink,
  onRemoveFile,
}: {
  links: NoteLink[];
  files: LinkedDoc[];
  onRemoveLink?: (index: number) => void;
  onRemoveFile?: (fileId: string) => void;
}) {
  if (!links.length && !files.length) return null;
  const pics = files.filter(isImageDoc);
  return (
    <ul className="space-y-1.5 pt-0.5">
      {links.map((l, i) => (
        <li key={`l-${i}-${l.url}`} className="flex items-center gap-2 text-[13px]">
          <Link2 size={14} className="text-ink-3 shrink-0" />
          <a href={l.url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate text-brand-ink hover:underline">
            {l.label || l.url}
          </a>
          {onRemoveLink && (
            <button
              type="button"
              aria-label={`เอาลิงก์ ${l.label || l.url} ออก`}
              onClick={() => onRemoveLink(i)}
              className="grid place-items-center w-6 h-6 rounded-md text-ink-3 hover:bg-soft cursor-pointer shrink-0"
            >
              <X size={13} />
            </button>
          )}
        </li>
      ))}
      {files.map((f) => {
        const isImg = isImageDoc(f);
        return (
          <li key={f.id} className="flex items-center gap-2 text-[13px]">
            {isImg ? (
              <button
                type="button"
                onClick={() => openImageViewer(pics, pics.indexOf(f))}
                className="shrink-0 rounded overflow-hidden cursor-pointer focus:outline-none focus:ring-2 focus:ring-brand/40"
                aria-label={`ดูรูป ${f.name}`}
              >
                <img src={f.fileDataUrl} alt="" className="w-8 h-8 object-cover block" />
              </button>
            ) : (
              <FileText size={14} className="text-ink-3 shrink-0" />
            )}
            <a
              href={f.fileDataUrl || f.url}
              download={f.fileDataUrl ? f.name : undefined}
              target="_blank"
              rel="noopener noreferrer"
              onClick={isImg ? (e) => { e.preventDefault(); openImageViewer(pics, pics.indexOf(f)); } : undefined}
              className="min-w-0 flex-1 truncate text-brand-ink hover:underline"
            >
              {f.name}
            </a>
            {onRemoveFile && (
              <button
                type="button"
                aria-label={`เอาไฟล์ ${f.name} ออก`}
                onClick={() => onRemoveFile(f.id)}
                className="grid place-items-center w-6 h-6 rounded-md text-ink-3 hover:bg-soft cursor-pointer shrink-0"
              >
                <X size={13} />
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function NoteComposerForm({
  initialBody = '',
  placeholder = 'สรุปการประชุม ข้อตกลง สิ่งที่ต้องทำต่อ...',
  textLabel = 'สรุปการประชุม',
  initialLinks = [],
  initialFileIds = [],
  documents,
  busy,
  allowNotify = false,
  allowEmpty = false,
  meetingMembers = [],
  saveLabel = 'บันทึก',
  extra,
  onUploadFiles,
  onSubmit,
  onCancel,
  onFeedback,
}: {
  initialBody?: string;
  placeholder?: string;
  textLabel?: string;
  initialLinks?: NoteLink[];
  initialFileIds?: string[];
  documents: LinkedDoc[];
  busy: boolean;
  allowNotify?: boolean;
  allowEmpty?: boolean;
  meetingMembers?: MeetingMember[];
  saveLabel?: string;
  /** Shown under the text box (อัปเดตงาน puts its ติดปัญหา tick here). */
  extra?: ReactNode;
  onUploadFiles: (files: FileList | null) => Promise<string[]>;
  onSubmit: (payload: { body: string; links: NoteLink[]; fileIds: string[]; notify: boolean; notifyEmployeeIds?: string[] }) => Promise<void>;
  onCancel: () => void;
  onFeedback: (msg: { ok: boolean; text: string } | null) => void;
}) {
  const [body, setBody] = useState(initialBody);
  const [links, setLinks] = useState<NoteLink[]>(initialLinks);
  const [fileIds, setFileIds] = useState<string[]>(initialFileIds);
  const [showLinkInput, setShowLinkInput] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkLabel, setLinkLabel] = useState('');
  const [notifyMode, setNotifyMode] = useState<NotifyMode>('none');
  const [selectedNotifyIds, setSelectedNotifyIds] = useState<string[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  const files = fileIds.map((id) => documents.find((d) => d.id === id)).filter((d): d is LinkedDoc => !!d);
  const pendingUrl = linkUrl.trim();
  const pendingValidLink = /^https?:\/\/\S+$/i.test(pendingUrl);
  const hasContent = Boolean(body.trim() || links.length || fileIds.length || pendingValidLink);
  const canSubmit = allowEmpty || hasContent;
  const effectiveNotifyIds = notifyMode === 'all'
    ? meetingMembers.map((m) => m.id)
    : notifyMode === 'custom'
      ? selectedNotifyIds
      : [];
  const wantsNotify = allowNotify && notifyMode !== 'none';
  const notifyDisabled = wantsNotify && (!hasContent || effectiveNotifyIds.length === 0);

  const toggleNotifyMember = (id: string) => {
    setSelectedNotifyIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const addLink = () => {
    const url = linkUrl.trim();
    if (!/^https?:\/\/\S+$/i.test(url)) {
      onFeedback({ ok: false, text: 'ลิงก์ต้องขึ้นต้นด้วย http:// หรือ https://' });
      return;
    }
    setLinks((prev) => [...prev, { label: linkLabel.trim(), url }]);
    setLinkUrl('');
    setLinkLabel('');
    setShowLinkInput(false);
    onFeedback(null);
  };

  const handleSubmit = async () => {
    let finalLinks = links;
    if (pendingUrl) {
      if (!pendingValidLink) {
        onFeedback({ ok: false, text: 'ลิงก์ต้องขึ้นต้นด้วย http:// หรือ https://' });
        return;
      }
      finalLinks = [...links, { label: linkLabel.trim(), url: pendingUrl }];
      setLinks(finalLinks);
      setLinkUrl('');
      setLinkLabel('');
      setShowLinkInput(false);
    }
    await onSubmit({
      body: body.trim(),
      links: finalLinks,
      fileIds,
      notify: wantsNotify,
      notifyEmployeeIds: wantsNotify ? effectiveNotifyIds : undefined,
    });
  };

  const handleFilePick = async (list: FileList | null) => {
    const added = await onUploadFiles(list);
    if (added.length) {
      setFileIds((prev) => [...prev, ...added]);
    }
  };

  return (
    <div className="space-y-2.5">
      <textarea
        rows={4}
        autoFocus
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder={placeholder}
        aria-label={textLabel}
        className="w-full p-2.5 text-[13.5px] leading-relaxed bg-white border border-line-2 rounded-[10px] placeholder:text-[#767676] focus:outline-none focus:border-brand resize-y"
      />
      {extra}

      <NoteAttachmentsList
        links={links}
        files={files}
        onRemoveLink={(i) => setLinks((prev) => prev.filter((_, j) => j !== i))}
        onRemoveFile={(id) => setFileIds((prev) => prev.filter((x) => x !== id))}
      />

      {showLinkInput && (
        <div className="flex flex-wrap gap-2 rounded-[10px] bg-soft/70 p-2">
          <input
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addLink(); } }}
            placeholder="https://…"
            aria-label="ลิงก์"
            className="h-9 min-w-0 flex-[2_1_160px] rounded-lg bg-white border border-line-2 px-2.5 text-[13px] placeholder:text-[#767676] focus:outline-none focus:border-brand"
          />
          <input
            value={linkLabel}
            onChange={(e) => setLinkLabel(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addLink(); } }}
            placeholder="ชื่อลิงก์ (ไม่บังคับ)"
            aria-label="ชื่อลิงก์"
            className="h-9 min-w-0 flex-[1_1_120px] rounded-lg bg-white border border-line-2 px-2.5 text-[13px] placeholder:text-[#767676] focus:outline-none focus:border-brand"
          />
          <button type="button" className={BTN} disabled={!pendingUrl} onClick={addLink}>เพิ่ม</button>
        </div>
      )}

      <input
        ref={fileRef}
        type="file"
        multiple
        hidden
        onChange={(e) => { void handleFilePick(e.target.files); e.target.value = ''; }}
      />
      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        <button
          type="button"
          className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-line-2 bg-white hover:bg-soft text-[12.5px] font-medium text-ink-2 cursor-pointer disabled:opacity-50"
          disabled={busy}
          onClick={() => fileRef.current?.click()}
        >
          <Paperclip size={13} /> แนบไฟล์
        </button>
        <button
          type="button"
          className={`inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border text-[12.5px] font-medium cursor-pointer ${showLinkInput ? 'border-brand/40 bg-brand-soft text-brand-ink' : 'border-line-2 bg-white hover:bg-soft text-ink-2'}`}
          onClick={() => setShowLinkInput((v) => !v)}
        >
          <Link2 size={13} /> แนบลิงก์
        </button>
        <span className="text-[11.5px] text-ink-3">ไฟล์ไม่เกิน {formatFileSize(MAX_FILE_BYTES)}</span>
      </div>

      {allowNotify && meetingMembers.length > 0 && (
        <div className="rounded-[12px] border border-line bg-white p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-ink-2">
              <Bell size={13} className="text-ink-3" /> ส่งแจ้งเตือน
            </span>
            {notifyMode === 'custom' && (
              <span className="text-[11.5px] text-ink-3 tabular-nums">
                เลือกแล้ว {selectedNotifyIds.length} คน
              </span>
            )}
          </div>
          <div className="grid grid-cols-3 gap-1 p-1 rounded-[10px] bg-soft">
            {([
              ['none', 'ไม่ส่ง'],
              ['all', `ทุกคน (${meetingMembers.length})`],
              ['custom', 'เลือกบางคน'],
            ] as const).map(([mode, label]) => {
              const active = notifyMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setNotifyMode(mode)}
                  className={`h-8 px-1.5 rounded-[8px] text-[12px] font-semibold whitespace-nowrap truncate cursor-pointer transition-all ${
                    active
                      ? 'bg-white text-brand-ink shadow-sm'
                      : 'text-ink-2 hover:text-ink'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          {notifyMode === 'custom' && (
            <div className="pt-1.5 border-t border-line space-y-1.5">
              <div className="flex flex-wrap gap-1.5">
                {meetingMembers.map((m) => {
                  const picked = selectedNotifyIds.includes(m.id);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => toggleNotifyMember(m.id)}
                      className={`inline-flex items-center gap-1.5 h-7 pl-1 pr-2.5 rounded-full border text-[12px] cursor-pointer transition-colors ${
                        picked
                          ? 'border-brand/50 bg-brand-soft text-brand-ink font-semibold'
                          : 'border-line-2 bg-white text-ink-2 hover:bg-soft'
                      }`}
                    >
                      <Person e={m.employee} size={18} />
                      <span>{displayName(m.employee)}</span>
                      {m.isOrganizer && <span className="text-[10.5px] text-ink-3">(ผู้นัด)</span>}
                    </button>
                  );
                })}
              </div>
              {selectedNotifyIds.length === 0 && (
                <p className="text-[11.5px] text-ink-3">แตะชื่อผู้เข้าร่วมที่ต้องการส่งแจ้งเตือน</p>
              )}
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-line">
        <button
          type="button"
          className="h-9 px-3 rounded-[10px] text-[13px] font-medium text-ink-3 hover:text-ink hover:bg-soft cursor-pointer"
          disabled={busy}
          onClick={onCancel}
        >
          ยกเลิก
        </button>
        <div className="flex flex-wrap items-center justify-end gap-2 ml-auto">
          <button
            type="button"
            className={BTN_PRI}
            disabled={busy || !canSubmit || notifyDisabled}
            onClick={() => void handleSubmit()}
          >
            {wantsNotify ? (
              <>
                <Send size={14} /> บันทึกและส่งแจ้งเตือน ({effectiveNotifyIds.length})
              </>
            ) : (
              <>
                <Check size={14} /> {saveLabel}
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

// บันทึกการประชุมแบบแยกตามผู้เขียน (server sql/077 + backward-compatible legacy sql/061):
// Displays a clean, formal feed of per-author note cards so attendees can collaborate without
// overwriting one another's notes. Legacy meeting.notes is rendered first when present.
function MeetingNotes({ meeting: opened, employees }: { meeting: Meeting; employees: Employee[] }) {
  const { currentUser, documents, projects, meetings, handleAddDocument, handleSaveMeetingNotes, handleSendMeetingNotes, handleRefreshMeeting } = useAppData();
  const confirm = useConfirm();
  const meeting = meetings.find((m) => m.id === opened.id) ?? opened;
  const me = currentUser?.id ?? '';
  const isSuperadmin = currentUser?.accountType === 'superadmin';
  const canWrite = meeting.createdBy === me || meeting.attendeeIds.includes(me) || isSuperadmin;

  const [entries, setEntries] = useState<MeetingNoteEntry[]>([]);
  const [legacySeenBy, setLegacySeenBy] = useState<{ id: string }[] | null>(null);
  const [refreshing, setRefreshing] = useState(true);
  const [busy, setBusy] = useState(false);
  const [activeEditor, setActiveEditor] = useState<null | { kind: 'new' } | { kind: 'entry'; entryId: string } | { kind: 'legacy' }>(null);
  const [viewingNote, setViewingNote] = useState<ViewedNote | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const memberIds = Array.from(new Set([meeting.createdBy, ...meeting.attendeeIds].filter((x): x is string => Boolean(x))));
  const byId = new Map(employees.map((e) => [e.id, e]));
  const meetingMembers: MeetingMember[] = memberIds
    .map((id) => {
      const employee = employees.find((e) => e.id === id);
      return employee ? { id, employee, isOrganizer: id === meeting.createdBy } : null;
    })
    .filter((x): x is MeetingMember => Boolean(x));

  // Pull both the latest meeting row (legacy notes) and per-author entries whenever the modal opens.
  useEffect(() => {
    let alive = true;
    setRefreshing(true);
    // Mark seen first, then load — so my own "เห็นแล้ว" is already in the list.
    Promise.allSettled([
      handleRefreshMeeting(opened.id),
      markMeetingNotesSeen(opened.id).then((legacy) => { if (alive) setLegacySeenBy(legacy); return fetchMeetingNoteEntries(opened.id); }),
    ]).then(([, entriesRes]) => {
      if (!alive) return;
      if (entriesRes.status === 'fulfilled') {
        setEntries(entriesRes.value);
      }
      setRefreshing(false);
    });
    return () => { alive = false; };
  }, [opened.id, handleRefreshMeeting]);

  const legacyLinks = meeting.notesLinks ?? [];
  const legacyFileIds = meeting.notesFileIds ?? [];
  const legacyFiles = legacyFileIds.map((id) => documents.find((d) => d.id === id)).filter((d): d is LinkedDoc => !!d);
  const legacyAuthor = employees.find((e) => e.id === meeting.notesUpdatedBy);
  const hasLegacy = Boolean(meeting.notes || legacyLinks.length || legacyFileIds.length);
  const totalNotesCount = (hasLegacy ? 1 : 0) + entries.length;
  const hasAny = totalNotesCount > 0;

  const runAction = async (fn: () => Promise<string | null>) => {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const feedback = await fn();
      if (feedback) setMsg({ ok: true, text: feedback });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError ? e.message : 'ทำรายการไม่สำเร็จ กรุณาลองใหม่อีกครั้ง' });
    } finally {
      setBusy(false);
    }
  };

  // Files go into Drive (the project's folder for a project meeting, your own Drive otherwise) and stay
  // in the active composer's `fileIds` until the user clicks บันทึก.
  const uploadFilesToDrive = async (list: FileList | null): Promise<string[]> => {
    if (busy) return [];
    const picked = Array.from(list ?? []);
    if (!picked.length) return [];
    setBusy(true);
    setMsg(null);
    try {
      const big = picked.filter((f) => f.size > MAX_FILE_BYTES);
      const project = projects.find((p) => p.id === meeting.projectId);
      const added: string[] = [];
      const date = nowTimestamp();
      const who = currentUser ? displayName(currentUser as Employee) : '';
      for (const f of picked.filter((x) => x.size <= MAX_FILE_BYTES)) {
        const doc = await handleAddDocument({
          name: f.name, kind: 'file', parentId: project?.docFolderId ?? null, fileDataUrl: await readFileAsDataUrl(f),
          fileMimeType: f.type || 'application/octet-stream', fileSize: f.size,
          scope: project ? 'โครงการ' : 'ส่วนตัว', projectId: project?.id, creatorEmployeeId: me,
          version: 1, lastUpdated: date, updatedBy: who, history: [{ version: 1, updatedBy: who, date, note: `แนบในบันทึกการประชุม "${meeting.title}"` }],
        });
        added.push(doc.id);
      }
      setMsg({
        ok: true,
        text: big.length
          ? `ข้ามไฟล์ที่ใหญ่เกิน ${formatFileSize(MAX_FILE_BYTES)}: ${big.map((f) => f.name).join(', ')}`
          : `แนบ ${added.length} ไฟล์แล้ว (กดบันทึกเพื่อยืนยัน)`,
      });
      return added;
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError ? e.message : 'อัปโหลดไฟล์ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง' });
      return [];
    } finally {
      setBusy(false);
    }
  };

  const handleCreateEntry = (payload: { body: string; links: NoteLink[]; fileIds: string[]; notify: boolean; notifyEmployeeIds?: string[] }) =>
    runAction(async () => {
      const res = await createMeetingNoteEntry(meeting.id, {
        body: payload.body || undefined,
        links: payload.links,
        fileIds: payload.fileIds,
        notify: payload.notify,
        notifyEmployeeIds: payload.notifyEmployeeIds,
      });
      setEntries((prev) => [...prev, res.entry]);
      setActiveEditor(null);
      void handleRefreshMeeting(meeting.id);
      if (payload.notify) {
        return res.sentTo
          ? `บันทึกและส่งแจ้งเตือน ${res.sentTo} คนแล้ว`
          : 'บันทึกแล้ว (ไม่มีผู้รับที่เลือก)';
      }
      return 'บันทึกแล้ว';
    });

  const handleUpdateEntry = (entryId: string, payload: { body: string; links: NoteLink[]; fileIds: string[] }) =>
    runAction(async () => {
      const res = await updateMeetingNoteEntry(meeting.id, entryId, {
        body: payload.body || undefined,
        links: payload.links,
        fileIds: payload.fileIds,
      });
      setEntries((prev) => prev.map((e) => (e.id === entryId ? res.entry : e)));
      setActiveEditor(null);
      return 'แก้ไขบันทึกแล้ว';
    });

  const handleDeleteEntry = async (entry: MeetingNoteEntry) => {
    const ok = await confirm({
      title: 'ลบบันทึกการประชุม?',
      message: 'บันทึกนี้จะถูกลบออกจากรายการอย่างถาวร',
      confirmLabel: 'ลบ',
      tone: 'danger',
    });
    if (!ok) return;
    await runAction(async () => {
      await deleteMeetingNoteEntry(meeting.id, entry.id);
      setEntries((prev) => prev.filter((e) => e.id !== entry.id));
      setActiveEditor((curr) => (curr?.kind === 'entry' && curr.entryId === entry.id ? null : curr));
      return 'ลบบันทึกแล้ว';
    });
  };

  const handleSaveLegacy = (payload: { body: string; links: NoteLink[]; fileIds: string[]; notify: boolean; notifyEmployeeIds?: string[] }) =>
    runAction(async () => {
      await handleSaveMeetingNotes(meeting.id, {
        notes: payload.body,
        links: payload.links,
        fileIds: payload.fileIds,
      });
      setActiveEditor(null);
      if (payload.notify) {
        const n = await handleSendMeetingNotes(meeting.id, payload.notifyEmployeeIds);
        return n ? `บันทึกและส่งแจ้งเตือน ${n} คนแล้ว` : 'บันทึกแล้ว (ไม่มีผู้รับที่เลือก)';
      }
      return 'บันทึกแล้ว';
    });

  const canEditLegacy = Boolean(
    isSuperadmin || (meeting.notesUpdatedBy ? meeting.notesUpdatedBy === me : meeting.createdBy === me)
  );

  if (!canWrite && !hasAny && !refreshing) return null;

  return (
    <section className="rounded-[14px] border border-line bg-white p-3.5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h4 className="flex items-center gap-2 text-[13px] font-bold text-ink">
          <NotebookPen size={15} className="text-brand" />
          <span>บันทึกการประชุม</span>
          {totalNotesCount > 0 && (
            <span className="text-[11.5px] font-semibold text-ink-3 tabular-nums">({totalNotesCount})</span>
          )}
        </h4>
      </div>

      {refreshing && !hasAny ? (
        <div className="w-full py-3 rounded-[10px] border border-dashed border-line-2 text-[12.5px] text-ink-3 text-center">
          กำลังโหลดบันทึกการประชุม…
        </div>
      ) : (
        <div className="space-y-2.5">
          {hasLegacy && (
            <article className="rounded-[12px] border border-line bg-soft/40 p-3 space-y-2">
              <header className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {legacyAuthor ? (
                    <Person e={legacyAuthor} size={24} />
                  ) : (
                    <span className="w-6 h-6 rounded-full bg-soft grid place-items-center text-ink-3 shrink-0">
                      <NotebookPen size={12} />
                    </span>
                  )}
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-ink truncate">
                      {legacyAuthor ? displayName(legacyAuthor) : 'บันทึกการประชุม'}
                    </p>
                    {meeting.notesUpdatedAt && (
                      <p className="text-[11.5px] text-ink-3 tabular-nums">
                        {formatThaiDateTimeShort(meeting.notesUpdatedAt)}
                      </p>
                    )}
                  </div>
                </div>
                {activeEditor?.kind !== 'legacy' && (
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setViewingNote({
                        author: legacyAuthor,
                        authorFallback: 'บันทึกการประชุม',
                        timestamp: meeting.notesUpdatedAt,
                        body: meeting.notes,
                        links: legacyLinks,
                        files: legacyFiles,
                      })}
                      aria-label="ดูบันทึกเต็ม"
                      title="ดูบันทึกเต็ม"
                      className="inline-flex items-center gap-1 h-7 px-2 rounded-lg text-[12px] font-medium text-ink-3 hover:text-brand-ink hover:bg-white cursor-pointer transition-colors shrink-0"
                    >
                      <Eye size={13} /> ดู
                    </button>
                    {canEditLegacy && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => { setMsg(null); setActiveEditor({ kind: 'legacy' }); }}
                        className="inline-flex items-center gap-1 h-7 px-2 rounded-lg text-[12px] font-medium text-ink-3 hover:text-brand-ink hover:bg-white cursor-pointer disabled:opacity-50 transition-colors shrink-0"
                      >
                        <Pencil size={12} /> แก้ไข
                      </button>
                    )}
                  </div>
                )}
              </header>

              {activeEditor?.kind === 'legacy' ? (
                <NoteComposerForm
                  key="legacy-editor"
                  initialBody={meeting.notes ?? ''}
                  initialLinks={legacyLinks}
                  initialFileIds={legacyFileIds}
                  documents={documents}
                  busy={busy}
                  allowNotify
                  allowEmpty
                  meetingMembers={meetingMembers}
                  onUploadFiles={uploadFilesToDrive}
                  onSubmit={handleSaveLegacy}
                  onCancel={() => { setMsg(null); setActiveEditor(null); }}
                  onFeedback={setMsg}
                />
              ) : (
                <>
                  {meeting.notes && (
                    <div className="text-[13.5px] leading-relaxed text-ink whitespace-pre-wrap break-words">
                      {meeting.notes}
                    </div>
                  )}
                  <NoteAttachmentsList links={legacyLinks} files={legacyFiles} />
                  {legacySeenBy && <SeenLine seenBy={legacySeenBy} byId={byId} me={me} />}
                </>
              )}
            </article>
          )}

          {entries.map((entry) => {
            const author = employees.find((e) => e.id === entry.authorEmployeeId);
            const entryFiles = entry.fileIds
              .map((id) => documents.find((d) => d.id === id))
              .filter((d): d is LinkedDoc => !!d);
            const isEditingThis = activeEditor?.kind === 'entry' && activeEditor.entryId === entry.id;
            const canEditEntry = entry.authorEmployeeId === me || isSuperadmin;
            const canDeleteEntry = entry.authorEmployeeId === me || meeting.createdBy === me || isSuperadmin;
            const wasEdited = Boolean(entry.updatedAt && entry.updatedAt !== entry.createdAt);

            return (
              <article key={entry.id} className="rounded-[12px] border border-line bg-soft/40 p-3 space-y-2">
                <header className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {author ? (
                      <Person e={author} size={24} />
                    ) : (
                      <EmployeeAvatar name="?" sizePx={24} />
                    )}
                    <div className="min-w-0">
                      <p className="text-[13px] font-semibold text-ink truncate">
                        {author ? displayName(author) : 'ผู้เข้าร่วมประชุม'}
                      </p>
                      <p className="text-[11.5px] text-ink-3 tabular-nums">
                        {formatThaiDateTimeShort(entry.createdAt)}
                        {wasEdited && <span className="ml-1 text-ink-3">(แก้ไขแล้ว)</span>}
                      </p>
                    </div>
                  </div>
                  {!isEditingThis && (
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setViewingNote({
                          author,
                          authorFallback: 'ผู้เข้าร่วมประชุม',
                          timestamp: entry.createdAt,
                          wasEdited,
                          body: entry.body,
                          links: entry.links,
                          files: entryFiles,
                        })}
                        aria-label="ดูบันทึกเต็ม"
                        title="ดูบันทึกเต็ม"
                        className="inline-flex items-center gap-1 h-7 px-2 rounded-lg text-[12px] font-medium text-ink-3 hover:text-brand-ink hover:bg-white cursor-pointer transition-colors"
                      >
                        <Eye size={13} /> ดู
                      </button>
                      {canEditEntry && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => { setMsg(null); setActiveEditor({ kind: 'entry', entryId: entry.id }); }}
                          className="inline-flex items-center gap-1 h-7 px-2 rounded-lg text-[12px] font-medium text-ink-2 hover:text-brand-ink hover:bg-white cursor-pointer disabled:opacity-50 transition-colors"
                        >
                          <Pencil size={12} /> แก้ไข
                        </button>
                      )}
                      {canDeleteEntry && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDeleteEntry(entry)}
                          className="inline-flex items-center gap-1 h-7 px-2 rounded-lg text-[12px] font-medium text-ink-3 hover:text-[#B42318] hover:bg-[#FDF2F3] cursor-pointer disabled:opacity-50 transition-colors"
                        >
                          <Trash2 size={12} /> ลบ
                        </button>
                      )}
                    </div>
                  )}
                </header>

                {isEditingThis ? (
                  <NoteComposerForm
                    key={`edit-${entry.id}`}
                    initialBody={entry.body ?? ''}
                    initialLinks={entry.links}
                    initialFileIds={entry.fileIds}
                    documents={documents}
                    busy={busy}
                    onUploadFiles={uploadFilesToDrive}
                    onSubmit={(payload) => handleUpdateEntry(entry.id, payload)}
                    onCancel={() => { setMsg(null); setActiveEditor(null); }}
                    onFeedback={setMsg}
                  />
                ) : (
                  <>
                    {entry.body && (
                      <div className="text-[13.5px] leading-relaxed text-ink whitespace-pre-wrap break-words">
                        {entry.body}
                      </div>
                    )}
                    <NoteAttachmentsList links={entry.links} files={entryFiles} />
                    {entry.seenBy && <SeenLine seenBy={entry.seenBy} byId={byId} me={me} />}
                  </>
                )}
              </article>
            );
          })}
        </div>
      )}

      {canWrite && (
        activeEditor?.kind === 'new' ? (
          <div className="rounded-[12px] border border-brand/30 bg-soft/30 p-3">
            <NoteComposerForm
              key="new-entry"
              documents={documents}
              busy={busy}
              allowNotify
              meetingMembers={meetingMembers}
              onUploadFiles={uploadFilesToDrive}
              onSubmit={handleCreateEntry}
              onCancel={() => { setMsg(null); setActiveEditor(null); }}
              onFeedback={setMsg}
            />
          </div>
        ) : (
          <button
            type="button"
            disabled={refreshing}
            onClick={() => { setMsg(null); setActiveEditor({ kind: 'new' }); }}
            className="w-full py-2.5 rounded-[10px] border border-dashed border-line-2 text-[13px] font-semibold text-ink-2 hover:text-brand-ink hover:border-brand/50 hover:bg-soft/50 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            <Plus size={15} /> เพิ่มบันทึกการประชุม
          </button>
        )
      )}

      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={`text-[12.5px] ${msg.ok ? 'text-[#15803D]' : 'text-[#B42318]'}`}>
          {msg.text}
        </p>
      )}
      <NoteViewerModal note={viewingNote} onClose={() => setViewingNote(null)} />
    </section>
  );
}

interface MeetingDetailModalProps {
  meeting: Meeting | null;
  employees: Employee[];
  onClose: () => void;
  onEdit: (meeting: Meeting) => void;
  // Optional context for callers opening this away from the meeting's own project (the calendar):
  // which project it belongs to (with a way to jump there) and which task, if any, it is tied to.
  projectTitle?: string;
  onGoToProject?: () => void;
  taskTitle?: string;
  // Calendar: cancel straight from the detail view (opens CancelMeetingModal for the reason).
  onCancel?: (meeting: Meeting) => void;
}

const THAI_MONTH_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

function Person({ e, size = 24 }: { e: Employee; size?: number }) {
  return e.avatar ? <img src={e.avatar} alt="" className="rounded-full object-cover shrink-0" style={{ width: size, height: size }} /> : <EmployeeAvatar name={e.name} sizePx={size} />;
}

// รายละเอียดการประชุม (mockup 2569-11-25): date tile + title, rows with icons (time, task, place, link),
// who made it and who's coming, then บันทึกการประชุม (summary + links/files sent to attendees — needs a
// backend, shown as not ready). Footer pinned: ยกเลิกประชุม · ไปที่โครงการ.
export default function MeetingDetailModal({ meeting, employees, onClose, onEdit, projectTitle, onGoToProject, taskTitle, onCancel }: MeetingDetailModalProps) {
  useEscapeToClose(Boolean(meeting), onClose);
  const { currentUser } = useAppData();
  // แก้ไข / ยกเลิกประชุม: the person who made the meeting (and Super Admin) only — attendees just read it
  // and may write บันทึกการประชุม (ผู้ใช้ 9 ธ.ค.: ไม่ควรเห็นปุ่มแก้ไขนัดของคนอื่น).
  const canManage = !!meeting && !!currentUser && (meeting.createdBy === currentUser.id || currentUser.accountType === 'superadmin');
  const attendees = meeting ? employees.filter((e) => meeting.attendeeIds.includes(e.id)) : [];
  const creator = meeting?.createdBy ? employees.find((e) => e.id === meeting.createdBy) : undefined;
  const canceller = meeting?.cancelledBy ? employees.find((e) => e.id === meeting.cancelledBy) : undefined;
  const isCancelled = meeting?.status === 'cancelled';
  // Older meetings may still have a URL sitting in `location` alone — still link-ify it.
  const legacyLocationIsLink = meeting?.location && !meeting.meetingLink ? isUrl(meeting.location) : false;
  const d = meeting ? new Date(`${meeting.date}T00:00:00`) : null;
  const row = 'flex items-start gap-2.5 text-[13.5px] text-ink';
  const link = 'text-brand-ink hover:underline break-all';

  return createPortal(
    <AnimatePresence>
      {meeting && d && (
        <motion.div key="meeting-detail-modal" className="fixed inset-0 z-50 flex items-center justify-center p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <div className="absolute inset-0 bg-[rgba(15,19,26,.42)]" onClick={onClose} />
          <motion.div
            initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            role="dialog" aria-modal="true" aria-label="รายละเอียดการประชุม"
            className="relative bg-white rounded-[18px] shadow-2xl w-full max-w-lg max-h-[88vh] flex flex-col overflow-hidden"
          >
            <header className="flex items-start gap-3.5 px-5 pt-5 pb-4 border-b border-line">
              <span className={`w-14 shrink-0 rounded-xl text-center py-1.5 ${isCancelled ? 'bg-soft text-ink-3' : 'bg-brand-soft text-brand-ink'}`}>
                <b className="block text-[20px] leading-none tabular-nums">{d.getDate()}</b>
                <small className="block text-[11.5px] mt-0.5">{THAI_MONTH_SHORT[d.getMonth()]}</small>
              </span>
              <div className="min-w-0 flex-1">
                {isCancelled && <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold px-2 py-0.5 rounded-full bg-[#FBEFF1] text-[#9E3A4B] mb-1"><Ban size={11} /> ยกเลิกแล้ว</span>}
                {meeting.visibility === 'private' && <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold px-2 py-0.5 rounded-full bg-soft text-ink-2 mb-1 ml-1 first:ml-0"><Lock size={11} /> ส่วนตัว</span>}
                <h3 className={`text-[17px] font-bold text-ink break-words leading-snug ${isCancelled ? 'line-through' : ''}`}>{meeting.title}</h3>
                {projectTitle && <p className="mt-0.5 inline-flex items-center gap-1 text-[12.5px] text-ink-3"><Folder size={13} /> {projectTitle}</p>}
              </div>
              <div className="flex items-center gap-0.5 shrink-0">
                {!isCancelled && canManage && (
                  <button onClick={() => onEdit(meeting)} className="w-9 h-9 rounded-[10px] flex items-center justify-center text-ink-2 hover:bg-soft cursor-pointer" type="button" aria-label="แก้ไขการประชุม"><Pencil size={16} /></button>
                )}
                <button onClick={onClose} className="w-9 h-9 rounded-[10px] flex items-center justify-center text-ink-2 hover:bg-soft cursor-pointer" type="button" aria-label="ปิด"><X size={18} /></button>
              </div>
            </header>

            <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4">
              <div className="space-y-2.5">
                <p className={row}><Clock size={16} className="text-ink-3 shrink-0 mt-0.5" /><span className="tabular-nums">{formatThaiDateShort(meeting.date)} · {meeting.startTime}{meeting.endTime ? `–${meeting.endTime}` : ''}</span></p>
                {meeting.recurrence && <p className={row}><Repeat size={16} className="text-ink-3 shrink-0 mt-0.5" /><span>นัดประจำ · {describeRecurrence(meeting.recurrence, meeting.date)} ถึง {formatThaiDateShort(meeting.recurrence.until)}</span></p>}
                {!!meeting.reminders?.length && <p className={row}><Bell size={16} className="text-ink-3 shrink-0 mt-0.5" /><span>แจ้งเตือนก่อน {[...meeting.reminders].sort((a, b) => b - a).map(reminderLabel).join(" · ")}</span></p>}
                {taskTitle && <p className={row}><ListChecks size={16} className="text-ink-3 shrink-0 mt-0.5" /><span className="break-words">{taskTitle}</span></p>}
                {meeting.location && (
                  <p className={row}>
                    <MapPin size={16} className="text-ink-3 shrink-0 mt-0.5" />
                    <span className="min-w-0">
                      {legacyLocationIsLink ? <a href={meeting.location} target="_blank" rel="noopener noreferrer" className={link}>{meeting.location}</a> : meeting.location}
                      {meeting.locationLink && <a href={meeting.locationLink} target="_blank" rel="noopener noreferrer" className={`${link} block text-[12.5px]`}>เปิดแผนที่</a>}
                    </span>
                  </p>
                )}
                {meeting.meetingLink && <p className={row}><Link2 size={16} className="text-ink-3 shrink-0 mt-0.5" /><a href={meeting.meetingLink} target="_blank" rel="noopener noreferrer" className={link}>{meeting.meetingLink}</a></p>}
              </div>

              {meeting.description && <p className="text-[13.5px] text-ink-2 whitespace-pre-wrap break-words rounded-[10px] bg-soft px-3.5 py-2.5"><LinkText text={meeting.description} /></p>}

              <div className="grid grid-cols-[72px_minmax(0,1fr)] gap-x-3 gap-y-2.5 text-[13px]">
                <span className="text-ink-3 pt-0.5">ผู้นัด</span>
                <span className="flex items-center gap-2">{creator ? <><Person e={creator} /><span className="text-ink">{displayName(creator)}</span></> : <span className="text-ink-3">ไม่ทราบ</span>}</span>
                <span className="text-ink-3 pt-0.5">ผู้เข้าร่วม <small className="tabular-nums">{attendees.length}</small></span>
                <span className="flex flex-wrap gap-x-3 gap-y-1.5">
                  {attendees.length ? attendees.map((e) => <span key={e.id} className="inline-flex items-center gap-1.5"><Person e={e} size={22} /><span className="text-ink">{displayName(e)}</span></span>) : <span className="text-ink-3">ยังไม่มี</span>}
                </span>
              </div>

              {isCancelled && meeting.cancellationReason && (
                <div className="rounded-[10px] bg-[#FBEFF1] px-3.5 py-2.5">
                  <p className="text-[12px] text-[#9E3A4B] font-semibold">เหตุผลที่ยกเลิก{canceller && <> · {displayName(canceller)}</>}</p>
                  <p className="text-[13px] text-ink whitespace-pre-wrap break-words">{meeting.cancellationReason}</p>
                </div>
              )}

              {!isCancelled && <MeetingNotes key={meeting.id} meeting={meeting} employees={employees} />}
            </div>

            {(onGoToProject || (onCancel && !isCancelled && canManage)) && (
              <footer className="flex items-center justify-end gap-2 px-5 py-3 border-t border-line">
                {onCancel && !isCancelled && canManage && (
                  <button type="button" onClick={() => onCancel(meeting)} className={`${BTN.replace('border-line-2', 'border-[#F3C1C8]').replace('text-ink', 'text-[#B42318]').replace('hover:bg-soft', 'hover:bg-[#FDF2F3]')} mr-auto`}><Ban size={15} /> ยกเลิกประชุม</button>
                )}
                {onGoToProject ? (
                  <button type="button" onClick={onGoToProject} className={BTN_PRI}><ArrowUpRight size={15} /> ไปที่โครงการ</button>
                ) : (
                  <button type="button" onClick={onClose} className={BTN}>ปิด</button>
                )}
              </footer>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
