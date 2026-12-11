import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { useRef, useState } from 'react';
import { X, Clock, MapPin, Link2, Ban, Pencil, ArrowUpRight, ListChecks, Folder, Paperclip, Send, NotebookPen, Lock, Check, FileText, Repeat, Bell } from 'lucide-react';
import { Employee, Meeting } from '../../types';
import { displayName } from '../../lib/people';
import { formatThaiDateShort } from '../../lib/datetime';
import { isUrl } from '../../lib/url';
import { useEscapeToClose } from '../../lib/useEscapeToClose';
import EmployeeAvatar from '../EmployeeAvatar';
import { BTN, BTN_PRI } from '../ui/wp';
import { useAppData } from '../../context/AppDataContext';
import { ApiError } from '../../lib/api';
import { describeRecurrence, reminderLabel } from '../../data/meetingRecurrence';
import { readFileAsDataUrl, MAX_FILE_BYTES, formatFileSize } from '../../lib/docFiles';
import { nowTimestamp, formatThaiDateTimeShort } from '../../lib/datetime';
import { isImageDoc, openImageViewer } from '../ui/ImageViewer';

// บันทึกการประชุม (server sql/061): summary + links + files (into Drive) — written by the creator or any attendee,
// then "ส่งให้ผู้เข้าร่วม" notifies everyone else in the meeting. Others just read it.
function MeetingNotes({ meeting: opened, employees }: { meeting: Meeting; employees: Employee[] }) {
  const { currentUser, documents, projects, meetings, handleAddDocument, handleSaveMeetingNotes, handleSendMeetingNotes } = useAppData();
  // The caller may hold a copy from when it opened — read the live one so a save shows straight away.
  const meeting = meetings.find((m) => m.id === opened.id) ?? opened;
  const me = currentUser?.id ?? '';
  const canWrite = meeting.createdBy === me || meeting.attendeeIds.includes(me) || currentUser?.accountType === 'superadmin';
  const [text, setText] = useState(meeting.notes ?? '');
  const [links, setLinks] = useState(meeting.notesLinks ?? []);
  const [fileIds, setFileIds] = useState(meeting.notesFileIds ?? []);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkLabel, setLinkLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const dirty = text !== (meeting.notes ?? '') || JSON.stringify(links) !== JSON.stringify(meeting.notesLinks ?? []) || fileIds.join() !== (meeting.notesFileIds ?? []).join();
  const files = fileIds.map((id) => documents.find((d) => d.id === id)).filter((d): d is NonNullable<typeof d> => !!d);
  const updatedBy = employees.find((e) => e.id === meeting.notesUpdatedBy);
  const hasAny = Boolean(meeting.notes || meeting.notesLinks?.length || meeting.notesFileIds?.length);

  const go = async (fn: () => Promise<string>) => {
    if (busy) return;
    setBusy(true); setMsg(null);
    try { setMsg({ ok: true, text: await fn() }); } catch (e) { setMsg({ ok: false, text: e instanceof ApiError ? e.message : 'ทำรายการไม่สำเร็จ กรุณาลองใหม่อีกครั้ง' }); } finally { setBusy(false); }
  };
  const save = (nextFileIds = fileIds) => go(async () => { await handleSaveMeetingNotes(meeting.id, { notes: text.trim(), links, fileIds: nextFileIds }); return 'บันทึกแล้ว'; });
  const send = () => go(async () => { const n = await handleSendMeetingNotes(meeting.id); return n ? `ส่งให้ผู้เข้าร่วม ${n} คนแล้ว` : 'ไม่มีผู้เข้าร่วมคนอื่นให้ส่ง'; });
  const addLink = () => {
    const url = linkUrl.trim();
    if (!/^https?:\/\/\S+$/i.test(url)) { setMsg({ ok: false, text: 'ลิงก์ต้องขึ้นต้นด้วย http:// หรือ https://' }); return; }
    setLinks((l) => [...l, { label: linkLabel.trim(), url }]); setLinkUrl(''); setLinkLabel(''); setMsg(null);
  };
  // Files go into Drive (the project's folder for a project meeting, your own Drive otherwise) and are saved
  // onto the notes straight away so an upload is never left unattached.
  const upload = (list: FileList | null) => go(async () => {
    const picked = Array.from(list ?? []);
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
    if (added.length) {
      const next = [...fileIds, ...added];
      setFileIds(next);
      await handleSaveMeetingNotes(meeting.id, { notes: text.trim(), links, fileIds: next });
    }
    return big.length ? `ข้ามไฟล์ที่ใหญ่เกิน ${formatFileSize(MAX_FILE_BYTES)}: ${big.map((f) => f.name).join(', ')}` : `แนบ ${added.length} ไฟล์แล้ว`;
  });

  if (!canWrite && !hasAny) return null;
  return (
    <section className="rounded-[14px] border border-line p-3.5 space-y-2.5">
      <h4 className="flex items-center gap-2 text-[13px] font-bold text-ink"><NotebookPen size={15} className="text-ink-3" /> บันทึกการประชุม</h4>
      {canWrite
        ? <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="สรุปการประชุม ข้อตกลง สิ่งที่ต้องทำต่อ" aria-label="สรุปการประชุม"
            className="w-full p-2.5 text-[13px] border border-line-2 rounded-[10px] placeholder:text-[#767676] focus:outline-none focus:border-brand resize-y" />
        : meeting.notes && <p className="text-[13px] text-ink whitespace-pre-wrap break-words">{meeting.notes}</p>}

      {(links.length > 0 || files.length > 0) && (
        <ul className="space-y-1.5">
          {links.map((l, i) => (
            <li key={`l${i}`} className="flex items-center gap-2 text-[13px]">
              <Link2 size={14} className="text-ink-3 shrink-0" />
              <a href={l.url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate text-brand-ink hover:underline">{l.label || l.url}</a>
              {canWrite && <button type="button" aria-label={`เอาลิงก์ ${l.label || l.url} ออก`} onClick={() => setLinks((x) => x.filter((_, j) => j !== i))} className="grid place-items-center w-6 h-6 rounded-md text-ink-3 hover:bg-soft cursor-pointer"><X size={13} /></button>}
            </li>
          ))}
          {files.map((f) => (
            <li key={f.id} className="flex items-center gap-2 text-[13px]">
              {isImageDoc(f) ? <img src={f.fileDataUrl} alt="" className="w-7 h-7 rounded object-cover shrink-0" /> : <FileText size={14} className="text-ink-3 shrink-0" />}
              <a href={f.fileDataUrl || f.url} download={f.fileDataUrl ? f.name : undefined} target="_blank" rel="noopener noreferrer"
                onClick={isImageDoc(f) ? (e) => { e.preventDefault(); const pics = files.filter(isImageDoc); openImageViewer(pics, pics.indexOf(f)); } : undefined}
                className="min-w-0 flex-1 truncate text-brand-ink hover:underline">{f.name}</a>
              {canWrite && <button type="button" aria-label={`เอาไฟล์ ${f.name} ออก`} onClick={() => setFileIds((x) => x.filter((id) => id !== f.id))} className="grid place-items-center w-6 h-6 rounded-md text-ink-3 hover:bg-soft cursor-pointer"><X size={13} /></button>}
            </li>
          ))}
        </ul>
      )}

      {canWrite && (
        <>
          <div className="flex flex-wrap gap-2">
            <input value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} placeholder="https://…" aria-label="ลิงก์" className="h-9 min-w-0 flex-[2_1_160px] rounded-[10px] border border-line-2 px-2.5 text-[13px] placeholder:text-[#767676] focus:outline-none focus:border-brand" />
            <input value={linkLabel} onChange={(e) => setLinkLabel(e.target.value)} placeholder="ชื่อลิงก์ (ไม่บังคับ)" aria-label="ชื่อลิงก์" className="h-9 min-w-0 flex-[1_1_120px] rounded-[10px] border border-line-2 px-2.5 text-[13px] placeholder:text-[#767676] focus:outline-none focus:border-brand" />
            <button type="button" className={BTN} disabled={!linkUrl.trim()} onClick={addLink}><Link2 size={14} /> เพิ่มลิงก์</button>
          </div>
          <input ref={fileRef} type="file" multiple hidden onChange={(e) => { void upload(e.target.files); e.target.value = ''; }} />
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={BTN} disabled={busy} onClick={() => fileRef.current?.click()}><Paperclip size={14} /> แนบไฟล์</button>
            <span className="text-[12px] text-ink-3">ไม่เกิน {formatFileSize(MAX_FILE_BYTES)} ต่อไฟล์</span>
            <span className="ml-auto flex gap-2">
              <button type="button" className={BTN} disabled={busy || !hasAny || dirty} title={dirty ? 'บันทึกก่อนส่ง' : undefined} onClick={send}><Send size={14} /> ส่งให้ผู้เข้าร่วม</button>
              <button type="button" className={BTN_PRI} disabled={busy || !dirty} onClick={() => save()}><Check size={14} /> บันทึก</button>
            </span>
          </div>
        </>
      )}
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-[12.5px] ${msg.ok ? 'text-[#15803D]' : 'text-[#B42318]'}`}>{msg.text}</p>}
      {(meeting.notesUpdatedAt || meeting.notesSentAt) && (
        <p className="text-[11.5px] text-ink-3">
          {meeting.notesUpdatedAt && `บันทึกล่าสุด ${updatedBy ? displayName(updatedBy) : ''} · ${formatThaiDateTimeShort(meeting.notesUpdatedAt)}`}
          {meeting.notesSentAt && ` · ส่งแล้ว ${formatThaiDateTimeShort(meeting.notesSentAt)}`}
        </p>
      )}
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

              {meeting.description && <p className="text-[13.5px] text-ink-2 whitespace-pre-wrap break-words rounded-[10px] bg-soft px-3.5 py-2.5">{meeting.description}</p>}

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
