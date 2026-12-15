import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import { CheckCircle2, ChevronDown, ImagePlus, MessageSquareReply, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { fetchSupportTickets, sendSupportTicket, SupportTicket } from '../../lib/api';
import { formatThaiDateTimeShort } from '../../lib/datetime';
import { areaLabel, categoryOf, ImageViewer, MAX_SUPPORT_IMAGES, shrinkImage, SUPPORT_AREAS, SUPPORT_CATEGORIES, TicketImages } from './supportShared';

const FIELD = 'w-full rounded-xl border border-line-2 bg-white px-3.5 text-[13.5px] text-ink placeholder:text-[#767676] focus:outline-none focus:border-brand';
const LABEL = 'block text-[13px] font-semibold text-ink mb-1.5';

// ตั้งค่า → ติดต่อแอดมิน (065, 071): pick what kind of problem and where it happened, describe it, attach
// screenshots, send. Every admin is notified. Below: what you sent before, with the admin's answer
// (which also arrives as a notification and on LINE, topic "support").
export default function SupportSettings() {
  const [list, setList] = useState<SupportTicket[] | null>(null);
  const [category, setCategory] = useState('');
  const [area, setArea] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const [view, setView] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [sentId, setSentId] = useState<string | null>(null);
  // เรื่องที่เคยแจ้ง: one line each, ดูรายละเอียด drops the message, pictures and reply down (ผู้ใช้ 2569-12-15: ไม่อยากให้เปลืองพื้นที่)
  const [openId, setOpenId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => { fetchSupportTickets().then(setList).catch(() => setList([])); }, []);

  const cat = categoryOf(category);
  const ready = !!category && !!subject.trim() && !!body.trim();

  const addFiles = async (files: File[]) => {
    const pics = files.filter((f) => f.type.startsWith('image/'));
    if (files.length && !pics.length) { setErr('แนบได้เฉพาะไฟล์รูปภาพ'); return; }
    const room = MAX_SUPPORT_IMAGES - images.length;
    if (room <= 0) { setErr(`แนบรูปได้ไม่เกิน ${MAX_SUPPORT_IMAGES} รูป`); return; }
    setErr(pics.length > room ? `แนบรูปได้ไม่เกิน ${MAX_SUPPORT_IMAGES} รูป · ใส่ให้ ${room} รูปแรก` : '');
    try {
      const out = await Promise.all(pics.slice(0, room).map((f) => shrinkImage(f)));
      setImages((l) => [...l, ...out].slice(0, MAX_SUPPORT_IMAGES));
    } catch { setErr('อ่านรูปไม่ได้ ลองใช้ไฟล์ .jpg หรือ .png'); }
  };
  const onPaste = (e: ClipboardEvent) => {
    const files = Array.from(e.clipboardData.files);
    if (files.some((f) => f.type.startsWith('image/'))) { e.preventDefault(); void addFiles(files); }
  };
  const onDrop = (e: DragEvent) => { e.preventDefault(); setDragging(false); void addFiles(Array.from(e.dataTransfer.files)); };

  const send = async () => {
    if (!ready) return;
    setBusy(true); setErr('');
    try {
      const t = await sendSupportTicket({ subject: subject.trim(), body: body.trim(), category, area: area || null, images });
      setList((l) => [t, ...(l ?? [])]);
      setCategory(''); setArea(''); setSubject(''); setBody(''); setImages([]); setSentId(t.id);
    } catch (e) { setErr(e instanceof Error ? e.message : 'ส่งข้อความไม่สำเร็จ'); } finally { setBusy(false); }
  };

  return (
    <div className="px-4 sm:px-6 pb-6 flex-1">
      {/* แจ้งเรื่องใหม่ */}
      <div className="border-t border-line pt-5 space-y-5" onPaste={onPaste}>
        {sentId && (
          <div role="status" className="flex items-start gap-2.5 rounded-xl bg-[#E9F7EF] px-4 py-3 text-[13px] text-[#12753F]">
            <CheckCircle2 size={18} className="shrink-0 mt-px" />
            <span className="flex-1">ส่งถึงแอดมินแล้ว · แอดมินตอบเมื่อไหร่จะมีแจ้งเตือน</span>
            <button type="button" onClick={() => setSentId(null)} aria-label="ปิด" className="shrink-0 cursor-pointer hover:opacity-70"><X size={16} /></button>
          </div>
        )}

        <fieldset>
          <legend className={LABEL}>เรื่องเกี่ยวกับอะไร</legend>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {SUPPORT_CATEGORIES.map(({ id, label, icon: Icon }) => {
              const on = category === id;
              return (
                <button key={id} type="button" aria-pressed={on} onClick={() => { setCategory(id); setSentId(null); }}
                  className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left text-[13px] cursor-pointer transition-colors ${on ? 'border-brand bg-brand-soft text-brand-ink font-semibold' : 'border-line-2 text-ink-2 hover:border-ink-3 hover:text-ink'}`}>
                  <Icon size={17} className={on ? 'text-brand' : 'text-ink-3'} />
                  <span className="min-w-0">{label}</span>
                </button>
              );
            })}
          </div>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
          <div>
            <label htmlFor="sup-area" className={LABEL}>เกิดที่เมนูไหน <span className="font-normal text-ink-3">· ไม่บังคับ</span></label>
            <select id="sup-area" value={area} onChange={(e) => setArea(e.target.value)} className={`${FIELD} h-11 cursor-pointer ${area ? '' : 'text-[#767676]'}`}>
              <option value="">เลือกเมนู</option>
              {SUPPORT_AREAS.map((a) => <option key={a.id} value={a.id} className="text-ink">{a.label}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="sup-subject" className={LABEL}>หัวข้อ</label>
            <input id="sup-subject" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200}
              placeholder={cat?.example ?? 'สรุปสั้นๆ ว่าเกิดอะไรขึ้น'} className={`${FIELD} h-11`} />
          </div>
        </div>

        <div>
          <label htmlFor="sup-body" className={LABEL}>รายละเอียด</label>
          <textarea id="sup-body" value={body} onChange={(e) => setBody(e.target.value)} rows={5} maxLength={4000}
            placeholder={'กำลังทำอะไรอยู่ แล้วเกิดอะไรขึ้น\nเช่น เปิดงาน "ออกแบบโปสเตอร์" กดส่งงาน แล้วขึ้นว่า ส่งไม่สำเร็จ'}
            className={`${FIELD} py-2.5 resize-y`} />
        </div>

        <div>
          <p className={LABEL}>รูปหน้าจอ <span className="font-normal text-ink-3">· ไม่บังคับ ไม่เกิน {MAX_SUPPORT_IMAGES} รูป</span></p>
          <div className="flex flex-wrap gap-2.5">
            {images.map((src, i) => (
              <div key={i} className="relative w-24 h-24 rounded-xl overflow-hidden border border-line">
                <button type="button" onClick={() => setView(src)} aria-label={`ดูรูปที่ ${i + 1}`} className="w-full h-full cursor-zoom-in"><img src={src} alt="" className="w-full h-full object-cover" /></button>
                <button type="button" onClick={() => setImages((l) => l.filter((_, j) => j !== i))} aria-label={`เอารูปที่ ${i + 1} ออก`}
                  className="absolute top-1 right-1 w-6 h-6 rounded-full bg-black/60 hover:bg-black/80 text-white flex items-center justify-center cursor-pointer"><X size={14} /></button>
              </div>
            ))}
            {images.length < MAX_SUPPORT_IMAGES && (
              <button type="button" onClick={() => fileRef.current?.click()}
                onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={onDrop}
                className={`flex items-center gap-3 rounded-xl border-2 border-dashed px-4 text-left cursor-pointer transition-colors ${images.length ? 'w-24 h-24 justify-center' : 'h-24 flex-1 min-w-[220px]'} ${dragging ? 'border-brand bg-brand-soft' : 'border-line-2 hover:border-ink-3 hover:bg-soft-2'}`}>
                <ImagePlus size={22} className="shrink-0 text-ink-3" />
                {!images.length && (
                  <span className="text-[13px] text-ink-2">กดเลือกรูป ลากมาวาง<span className="max-sm:hidden"> หรือกด Ctrl+V</span>
                    <span className="block text-[12px] text-ink-3">ภาพหน้าจอช่วยให้แอดมินเข้าใจปัญหาเร็วขึ้น</span></span>
                )}
              </button>
            )}
          </div>
          <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => { void addFiles(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
          {err && <p role="alert" className="mr-auto text-[12.5px] text-[#B42318]">{err}</p>}
          {!err && !ready && <p className="mr-auto text-[12.5px] text-ink-3">{!category ? 'เลือกประเภทของเรื่องก่อน' : 'ใส่หัวข้อและรายละเอียด'}</p>}
          <button type="button" disabled={busy || !ready} onClick={send}
            className="h-10 px-6 rounded-xl bg-brand hover:bg-brand-hover text-white text-[13.5px] font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed">{busy ? 'กำลังส่ง…' : 'ส่งถึงแอดมิน'}</button>
        </div>
      </div>

      {/* เรื่องที่เคยแจ้ง */}
      <div className="border-t border-line mt-6 pt-5">
        <h3 className="text-[14px] font-semibold text-ink mb-3">เรื่องที่เคยแจ้ง{list && list.length > 0 && <span className="ml-1.5 font-normal text-ink-3 tabular-nums">{list.length}</span>}</h3>
        {list === null ? <p className="text-[13px] text-ink-3">กำลังโหลด…</p>
          : list.length === 0 ? <p className="rounded-xl bg-soft-2 px-4 py-6 text-center text-[13px] text-ink-3">ยังไม่เคยแจ้งเรื่องถึงแอดมิน</p>
          : (
            <ul className="space-y-2">
              {list.map((t) => {
                const c = categoryOf(t.category); const a = areaLabel(t.area);
                return (
                  <li key={t.id} className={`rounded-xl border px-4 py-3 ${t.id === sentId ? 'border-brand' : 'border-line'}`}>
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <b className="block text-[13.5px] font-semibold text-ink break-words">{t.subject}</b>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12px] text-ink-3">
                          {c && <span className="inline-flex items-center gap-1 text-ink-2"><c.icon size={13} />{c.label}</span>}
                          {c && a && <span aria-hidden>·</span>}
                          {a && <span>{a}</span>}
                          {(c || a) && <span aria-hidden>·</span>}
                          <span className="tabular-nums">{formatThaiDateTimeShort(t.createdAt)}</span>
                        </p>
                      </div>
                      {t.status === 'open'
                        ? <span className="shrink-0 rounded-md px-1.5 py-px text-[11px] font-medium bg-soft-2 text-ink-2">รอแอดมินตอบ</span>
                        : <span className="shrink-0 rounded-md px-1.5 py-px text-[11px] font-medium bg-[#E9F7EF] text-[#12753F]">{t.reply ? 'ตอบแล้ว' : 'ปิดแล้ว'}</span>}
                    </div>
                    <button type="button" aria-expanded={openId === t.id} onClick={() => setOpenId(openId === t.id ? null : t.id)}
                      className="mt-1.5 inline-flex items-center gap-1 text-[12.5px] font-semibold text-ink-3 hover:text-ink cursor-pointer">
                      {openId === t.id ? 'ซ่อนรายละเอียด' : t.reply ? 'ดูรายละเอียดและคำตอบ' : 'ดูรายละเอียด'}
                      <ChevronDown size={14} className={`transition-transform duration-200 ${openId === t.id ? 'rotate-180' : ''}`} />
                    </button>
                    <AnimatePresence initial={false}>
                      {openId === t.id && (
                        <motion.div key="d" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.22, ease: [0.22, 0.61, 0.36, 1] }} className="overflow-hidden">
                          <div className="pt-2.5 space-y-2">
                            <p className="text-[13px] text-ink-2 whitespace-pre-line break-words">{t.body}</p>
                            <TicketImages id={t.id} count={t.imageCount} />
                            {t.reply && (
                              <div className="rounded-xl bg-soft-2 px-3.5 py-2.5">
                                <p className="flex items-center gap-1.5 text-[12px] font-medium text-ink-3 mb-0.5"><MessageSquareReply size={13} />คำตอบจากแอดมิน{t.repliedAt && <span className="tabular-nums">· {formatThaiDateTimeShort(t.repliedAt)}</span>}</p>
                                <p className="text-[13px] text-ink whitespace-pre-line break-words">{t.reply}</p>
                              </div>
                            )}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </li>
                );
              })}
            </ul>
          )}
      </div>
      {view && <ImageViewer src={view} onClose={() => setView(null)} />}
    </div>
  );
}
