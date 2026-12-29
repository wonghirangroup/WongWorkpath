import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LinkPreviewCard } from '../ui/LinkPreview';
import { Bold, FileText, Heading, Image as ImageIcon, Italic, Link2, List, ListOrdered, Paperclip, Underline, X } from 'lucide-react';
import { useAppData } from '../../context/AppDataContext';
import { useEscapeToClose } from '../../lib/useEscapeToClose';
import { ApiError, ProjectRequirement, addProjectRequirement } from '../../lib/api';
import { readFileAsDataUrl, MAX_FILE_BYTES, formatFileSize } from '../../lib/docFiles';
import { nowTimestamp, formatThaiDateTimeShort } from '../../lib/datetime';
import { displayName } from '../../lib/people';
import { getAvatarColor } from '../../lib/avatarColor';
import { Employee } from '../../types';
import { BTN, BTN_PRI } from '../ui/wp';
import { ProjectRow } from './types';
import { REQ_MAX_FILES, REQ_MAX_LINKS, REQ_TITLE_MAX, RequirementLink, richTextToPlain, sanitizeRichText } from '../../data/requirementContent';
import { isImageDoc, openImageViewer } from '../ui/ImageViewer';

// Requirement ของ Phase แบบ SUT e-Learning (ผู้ใช้ 2569-12-09): ปุ่ม "เพิ่ม requirement" → ฟอร์ม หัวข้อ +
// รายละเอียด (แถบเครื่องมือ หัวข้อ/ตัวหนา/ตัวเอียง/ขีดเส้นใต้/รายการจุด/รายการเลข) + ลิงก์ + ไฟล์/รูป (เข้า Drive ของ
// โครงการ) · การ์ดบอกว่าใครเขียน เมื่อไหร่. Stored via src/data/requirementContent.ts (no DB change).

// Styling for the stored HTML wherever it's shown (editor and cards alike).
const RICH = 'text-[13.5px] leading-relaxed text-ink break-words [&_h3]:text-[15px] [&_h3]:font-bold [&_h3]:mt-2 [&_h3]:mb-1 [&_h4]:font-bold [&_ul]:list-disc [&_ol]:list-decimal [&_ul]:pl-5 [&_ol]:pl-5 [&_li]:my-0.5 [&_p]:my-1 [&_b]:font-semibold [&_strong]:font-semibold';

export function RichTextView({ html, className = '' }: { html: string; className?: string }) {
  return <div className={`${RICH} ${className}`} dangerouslySetInnerHTML={{ __html: sanitizeRichText(html) }} />;
}

const TOOLS: { cmd: string; arg?: string; label: string; Icon: typeof Bold }[] = [
  { cmd: 'formatBlock', arg: 'h3', label: 'หัวข้อ', Icon: Heading },
  { cmd: 'bold', label: 'ตัวหนา', Icon: Bold },
  { cmd: 'italic', label: 'ตัวเอียง', Icon: Italic },
  { cmd: 'underline', label: 'ขีดเส้นใต้', Icon: Underline },
  { cmd: 'insertUnorderedList', label: 'รายการแบบจุด', Icon: List },
  { cmd: 'insertOrderedList', label: 'รายการแบบตัวเลข', Icon: ListOrdered },
];

// A small rich-text box: toolbar on top, writing area below that grows with the text (no inner scroll).
export function RichTextEditor({ value, onChange, placeholder, labelledBy }: { value: string; onChange: (html: string) => void; placeholder?: string; labelledBy?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<Record<string, boolean>>({});
  // Only push `value` into the box when it differs (e.g. reset) — writing it back on every keystroke would move the caret.
  useEffect(() => { if (ref.current && ref.current.innerHTML !== value) ref.current.innerHTML = value; }, [value]);
  const refresh = () => {
    const next: Record<string, boolean> = {};
    for (const t of TOOLS) {
      try { next[t.cmd] = t.cmd === 'formatBlock' ? /^h3$/i.test(String(document.queryCommandValue('formatBlock'))) : document.queryCommandState(t.cmd); } catch { next[t.cmd] = false; }
    }
    setActive(next);
  };
  useEffect(() => {
    const on = () => { if (ref.current && ref.current.contains(document.getSelection()?.anchorNode ?? null)) refresh(); };
    document.addEventListener('selectionchange', on);
    return () => document.removeEventListener('selectionchange', on);
  }, []);
  const apply = (cmd: string, arg?: string) => {
    ref.current?.focus();
    // หัวข้อ toggles: pressing it again on a heading turns the line back into normal text.
    const a = cmd === 'formatBlock' && active.formatBlock ? 'p' : arg;
    document.execCommand(cmd, false, a);
    onChange(ref.current?.innerHTML ?? '');
    refresh();
  };
  return (
    <div className="rounded-[12px] border border-line-2 bg-white focus-within:border-brand overflow-hidden">
      <div role="toolbar" aria-label="จัดรูปแบบข้อความ" className="flex flex-wrap items-center gap-0.5 px-1.5 py-1 border-b border-line bg-soft">
        {TOOLS.map(({ cmd, arg, label, Icon }, i) => (
          <span key={cmd} className="contents">
            {(i === 1 || i === 4) && <span aria-hidden className="w-px h-5 mx-1 bg-line-2" />}
            <button type="button" title={label} aria-label={label} aria-pressed={!!active[cmd]}
              onMouseDown={(e) => e.preventDefault()} onClick={() => apply(cmd, arg)}
              className={`grid place-items-center w-8 h-8 rounded-lg cursor-pointer transition-colors ${active[cmd] ? 'bg-brand-soft text-brand-ink' : 'text-ink-2 hover:bg-white hover:text-ink'}`}>
              <Icon size={16} />
            </button>
          </span>
        ))}
      </div>
      <div ref={ref} contentEditable suppressContentEditableWarning role="textbox" aria-multiline aria-labelledby={labelledBy}
        data-placeholder={placeholder}
        onInput={() => onChange(ref.current?.innerHTML ?? '')}
        onKeyUp={refresh} onMouseUp={refresh}
        className={`${RICH} min-h-36 px-3.5 py-2.5 focus:outline-none empty:before:content-[attr(data-placeholder)] empty:before:text-[#767676]`} />
    </div>
  );
}

const isImage = (name: string, mime?: string) => (mime ? mime.startsWith('image/') : /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(name));

export function RequirementDialog({ open, onClose, row, onSaved }: { open: boolean; onClose: () => void; row: ProjectRow; onSaved: (msg: string) => void }) {
  const { currentUser, handleAddDocument } = useAppData();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [links, setLinks] = useState<RequirementLink[]>([]);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkLabel, setLinkLabel] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const dirty = Boolean(title.trim() || richTextToPlain(body) || links.length || files.length);
  const close = () => { if (busy) return; if (dirty && !window.confirm('ทิ้ง requirement ที่เขียนไว้?')) return; reset(); onClose(); };
  useEscapeToClose(open, close);
  const reset = () => { setTitle(''); setBody(''); setLinks([]); setLinkUrl(''); setLinkLabel(''); setFiles([]); setError(''); };

  const addLink = () => {
    const url = linkUrl.trim();
    if (!/^https?:\/\/\S+$/i.test(url)) { setError('ลิงก์ต้องขึ้นต้นด้วย http:// หรือ https://'); return; }
    if (links.length >= REQ_MAX_LINKS) { setError(`แนบลิงก์ได้ไม่เกิน ${REQ_MAX_LINKS} ลิงก์`); return; }
    setLinks((l) => [...l, { label: linkLabel.trim(), url }]); setLinkUrl(''); setLinkLabel(''); setError('');
  };
  const pick = (list: FileList | null) => {
    const picked = Array.from(list ?? []);
    const big = picked.filter((f) => f.size > MAX_FILE_BYTES);
    const ok = picked.filter((f) => f.size <= MAX_FILE_BYTES);
    setFiles((cur) => [...cur, ...ok].slice(0, REQ_MAX_FILES));
    setError(big.length ? `ข้ามไฟล์ที่ใหญ่เกิน ${formatFileSize(MAX_FILE_BYTES)}: ${big.map((f) => f.name).join(', ')}` : files.length + ok.length > REQ_MAX_FILES ? `แนบไฟล์ได้ไม่เกิน ${REQ_MAX_FILES} ไฟล์` : '');
  };

  // Files go into the project's Drive folder when the requirement is saved (not on pick), so cancelling leaves nothing behind.
  const save = async () => {
    if (!title.trim() || busy) return;
    setBusy(true); setError('');
    try {
      const me = currentUser?.id ?? '';
      const who = currentUser ? displayName(currentUser as Employee) : '';
      const date = nowTimestamp();
      const fileIds: string[] = [];
      for (const f of files) {
        const doc = await handleAddDocument({
          name: f.name, kind: 'file', parentId: row.docFolderId ?? null, fileDataUrl: await readFileAsDataUrl(f),
          fileMimeType: f.type || 'application/octet-stream', fileSize: f.size,
          scope: 'โครงการ', projectId: row.id, creatorEmployeeId: me,
          version: 1, lastUpdated: date, updatedBy: who, history: [{ version: 1, updatedBy: who, date, note: `แนบใน requirement "${title.trim()}"` }],
        });
        fileIds.push(doc.id);
      }
      await addProjectRequirement(row.id, { title: title.trim(), body, links, fileIds });
      reset(); onClose(); onSaved('เพิ่ม requirement แล้ว');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'เพิ่ม requirement ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally { setBusy(false); }
  };

  if (!open) return null;
  const input = 'h-9 min-w-0 rounded-[10px] border border-line-2 bg-white px-3 text-[13px] placeholder:text-[#767676] focus:outline-none focus:border-brand';
  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-[rgba(15,23,42,0.45)] p-3 sm:p-6" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="req-dialog-title" className="w-full max-w-2xl max-h-[92dvh] flex flex-col bg-white rounded-2xl shadow-2xl overflow-hidden">
        <header className="flex items-center gap-3 px-5 py-4 border-b border-line">
          <h2 id="req-dialog-title" className="flex-1 text-[17px] font-bold text-ink">เพิ่ม requirement</h2>
          <button type="button" onClick={close} aria-label="ปิด" className="grid place-items-center w-8 h-8 rounded-lg text-ink-3 hover:text-ink hover:bg-soft cursor-pointer"><X size={18} /></button>
        </header>
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          <div>
            <label htmlFor="req-title" className="block mb-1.5 text-[13px] font-bold text-ink">หัวข้อ <span className="text-[#B42318]">*</span></label>
            <input id="req-title" autoFocus maxLength={REQ_TITLE_MAX} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="เช่น หน้าสรุปยอดขายรายเดือน" className={`${input} w-full h-10 text-[14px]`} />
          </div>
          <div>
            <span id="req-body-label" className="block mb-1.5 text-[13px] font-bold text-ink">รายละเอียด</span>
            <RichTextEditor value={body} onChange={setBody} labelledBy="req-body-label" placeholder="อธิบายสิ่งที่ต้องการ ขอบเขต เงื่อนไข ตัวอย่าง…" />
          </div>
          <div>
            <span className="block mb-1.5 text-[13px] font-bold text-ink">ไฟล์และรูป</span>
            <input ref={fileRef} type="file" multiple hidden onChange={(e) => { pick(e.target.files); e.target.value = ''; }} />
            <button type="button" onClick={() => fileRef.current?.click()}
              onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files); }}
              className="w-full flex flex-col items-center gap-1 rounded-[12px] border border-dashed border-line-2 bg-soft/60 px-4 py-4 text-[13px] text-ink-2 hover:border-brand hover:text-brand-ink cursor-pointer">
              <Paperclip size={18} />
              <span className="font-semibold">แนบไฟล์ / รูป</span>
              <span className="text-[12px] text-ink-3">กดหรือลากไฟล์มาวาง · ไม่เกิน {formatFileSize(MAX_FILE_BYTES)} ต่อไฟล์ · สูงสุด {REQ_MAX_FILES} ไฟล์ · เก็บใน Drive ของโครงการ</span>
            </button>
            {files.length > 0 && (
              <ul className="mt-2 space-y-1.5">
                {files.map((f, i) => (
                  <li key={`${f.name}${i}`} className="flex items-center gap-2 text-[13px]">
                    {isImage(f.name, f.type) ? <ImageIcon size={14} className="text-ink-3 shrink-0" /> : <FileText size={14} className="text-ink-3 shrink-0" />}
                    <span className="min-w-0 flex-1 truncate text-ink">{f.name}</span>
                    <span className="text-[12px] text-ink-3 tabular-nums">{formatFileSize(f.size)}</span>
                    <button type="button" aria-label={`เอา ${f.name} ออก`} onClick={() => setFiles((x) => x.filter((_, j) => j !== i))} className="grid place-items-center w-6 h-6 rounded-md text-ink-3 hover:bg-soft cursor-pointer"><X size={13} /></button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <span className="block mb-1.5 text-[13px] font-bold text-ink">ลิงก์</span>
            <div className="flex flex-wrap gap-2">
              <input value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addLink(); } }} placeholder="https://…" aria-label="ลิงก์" className={`${input} flex-[2_1_180px]`} />
              <input value={linkLabel} onChange={(e) => setLinkLabel(e.target.value)} placeholder="ชื่อลิงก์ (ไม่บังคับ)" aria-label="ชื่อลิงก์" className={`${input} flex-[1_1_120px]`} />
              <button type="button" className={BTN} disabled={!linkUrl.trim()} onClick={addLink}><Link2 size={14} /> เพิ่มลิงก์</button>
            </div>
            {links.length > 0 && (
              <ul className="mt-2 space-y-1.5">
                {links.map((l, i) => (
                  <li key={`${l.url}${i}`} className="flex items-center gap-2 text-[13px]">
                    <Link2 size={14} className="text-ink-3 shrink-0" />
                    <span className="min-w-0 flex-1 truncate text-brand-ink">{l.label || l.url}</span>
                    <button type="button" aria-label={`เอาลิงก์ ${l.label || l.url} ออก`} onClick={() => setLinks((x) => x.filter((_, j) => j !== i))} className="grid place-items-center w-6 h-6 rounded-md text-ink-3 hover:bg-soft cursor-pointer"><X size={13} /></button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
        {error && <p role="alert" className="px-5 py-2 text-[12.5px] text-[#B42318] bg-[#FDF2F3]">{error}</p>}
        <footer className="flex items-center justify-end gap-2 px-5 py-3 border-t border-line bg-soft">
          <button type="button" className={BTN} onClick={close} disabled={busy}>ยกเลิก</button>
          <button type="button" className={BTN_PRI} onClick={save} disabled={busy || !title.trim()}>{busy ? 'กำลังบันทึก…' : 'บันทึก requirement'}</button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

// One requirement: title, who wrote it and when, the details, then its files and links.
export function RequirementCard({ q, canDelete, onDelete }: { q: ProjectRequirement; canDelete: boolean; onDelete: () => void }) {
  const { employees, documents } = useAppData();
  const author = employees.find((e) => e.id === q.createdBy);
  const files = q.fileIds.map((id) => documents.find((d) => d.id === id)).filter((d): d is NonNullable<typeof d> => !!d);
  return (
    <article className="rounded-[14px] border border-line bg-white p-3.5">
      <div className="flex items-start gap-2.5">
        {author?.avatar
          ? <img src={author.avatar} alt="" className="w-8 h-8 rounded-full object-cover shrink-0" />
          : <span className="w-8 h-8 rounded-full grid place-items-center text-white text-[12px] font-bold shrink-0" style={{ backgroundColor: getAvatarColor(author?.name ?? '?') }}>{(author?.name ?? '?').trim().charAt(0)}</span>}
        <div className="min-w-0 flex-1">
          <h3 className="text-[14px] font-bold text-ink break-words">{q.title}</h3>
          <p className="text-[12px] text-ink-3">เขียนโดย {author ? displayName(author) : 'ไม่ทราบ'} · {formatThaiDateTimeShort(q.createdAt)}</p>
        </div>
        {canDelete && (
          <button type="button" aria-label={`ลบ ${q.title}`} title="ลบ requirement" onClick={onDelete}
            className="grid place-items-center w-7 h-7 rounded-lg text-ink-3 hover:bg-soft hover:text-ink cursor-pointer shrink-0"><X size={14} /></button>
        )}
      </div>
      {richTextToPlain(q.body) && <RichTextView html={q.body} className="mt-2.5 pl-[42px] max-sm:pl-0" />}
      {(files.length > 0 || q.links.length > 0) && (
        <ul className="mt-2.5 pl-[42px] max-sm:pl-0 flex flex-wrap gap-1.5">
          {files.map((f) => {
            const img = isImage(f.name, f.fileMimeType) && f.fileDataUrl;
            const pics = files.filter(isImageDoc);
            return (
              <li key={f.id}>
                <a href={f.fileDataUrl || f.url} download={f.fileDataUrl ? f.name : undefined} target="_blank" rel="noopener noreferrer"
                  onClick={isImageDoc(f) ? (e) => { e.preventDefault(); openImageViewer(pics, pics.indexOf(f)); } : undefined}
                  className="inline-flex items-center gap-1.5 max-w-60 h-8 pl-1.5 pr-2.5 rounded-lg border border-line-2 bg-white text-[12.5px] text-ink hover:bg-soft">
                  {img ? <img src={f.fileDataUrl} alt="" className="w-6 h-6 rounded object-cover shrink-0" /> : <FileText size={14} className="text-ink-3 shrink-0 ml-1" />}
                  <span className="truncate">{f.name}</span>
                </a>
              </li>
            );
          })}
          {q.links.map((l, i) => (
            <li key={`${l.url}${i}`} className="w-full">
              <LinkPreviewCard url={l.url} fallback={<a href={l.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 max-w-60 h-8 px-2.5 rounded-lg border border-line-2 bg-white text-[12.5px] text-brand-ink hover:bg-soft">
                <Link2 size={14} className="shrink-0" /><span className="truncate">{l.label || l.url}</span>
              </a>} />
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}
