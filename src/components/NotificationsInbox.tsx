import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { motion } from 'motion/react';
import { ArrowRight, CheckCheck, ChevronLeft, ChevronRight, Download, FileText, Paperclip, Star, Trash2 } from 'lucide-react';
import { fetchNotificationGone } from '../lib/api';
import { useAppData } from '../context/AppDataContext';
import { LinkedDoc } from '../types';
import { formatThaiDateTimeShort } from '../lib/datetime';
import { KIND_VISUAL, NotifDetail, buildDetail, fileSize, fileTag, notificationTarget, toggleStar, useStars } from '../lib/notificationDetail';
import EmployeeAvatar from './EmployeeAvatar';
import Dropdown from './Dropdown';
import { useOpenNotification } from '../lib/useOpenNotification';

// การแจ้งเตือน — a mail-style inbox (/notifications) and a reading page (/notifications/:id).
// Read state is the server's (shared with the bell panel); stars are this browser's only for now.

// Moving between the inbox and a message slides sideways like a mail app: opening a message comes
// in from the right, going back comes in from the left. Reduced-motion users get a plain fade.
function Slide({ children, k }: { children: React.ReactNode; k: string }) {
  const back = (useLocation().state as { dir?: string } | null)?.dir === 'back';
  return (
    <motion.div key={k} initial={{ opacity: 0, x: back ? -24 : 24 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}>
      {children}
    </motion.div>
  );
}

const card = 'bg-white rounded-2xl border border-slate-100 shadow-[0px_2px_7px_-1px_rgba(0,0,0,0.08)]';
type Tab = 'all' | 'unread' | 'files' | 'starred';

function openDoc(doc: LinkedDoc) {
  if (doc.kind === 'link' && doc.url) { window.open(doc.url, '_blank', 'noopener,noreferrer'); return; }
  if (doc.fileDataUrl) { const a = document.createElement('a'); a.href = doc.fileDataUrl; a.download = doc.name; a.click(); }
}

function shortTime(ts: string) {
  const d = new Date(ts.replace(' ', 'T'));
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return formatThaiDateTimeShort(ts).split(' ').slice(0, 2).join(' ');
}

function useDetails() {
  const { notifications, projects, projectTasks, employees, documents } = useAppData();
  return useMemo(
    () => [...notifications].sort((a, b) => b.timestamp.localeCompare(a.timestamp)).map((n) => buildDetail(n, { projects, projectTasks, employees, documents })),
    [notifications, projects, projectTasks, employees, documents],
  );
}

function BackHeader({ crumb, title, subtitle, onBack }: { crumb: string; title: string; subtitle?: string; onBack: () => void }) {
  return (
    <div className="flex items-start gap-3">
      <button type="button" onClick={onBack} aria-label="ย้อนกลับ" className="mt-0.5 w-9 h-9 rounded-full border border-slate-200 bg-white flex items-center justify-center text-[#515151] hover:text-[#272220] hover:bg-slate-50 cursor-pointer shrink-0">
        <ChevronLeft size={18} />
      </button>
      <div className="min-w-0">
        <p className="text-xs text-[#6F6F6F]">{crumb}</p>
        {title && <h2 className="text-lg font-bold text-[#272220] truncate">{title}</h2>}
        {subtitle && <p className="text-[13px] text-[#6F6F6F]">{subtitle}</p>}
      </div>
    </div>
  );
}

// ── (2) Inbox ───────────────────────────────────────────────────────────────────────────────────
export function NotificationsList() {
  const navigate = useNavigate();
  const openNotification = useOpenNotification();
  const { handleMarkAllNotificationsRead, handleMarkNotificationRead, currentUser } = useAppData();
  const details = useDetails();
  const stars = useStars();
  const [tab, setTab] = useState<Tab>('all');
  const counts: Record<Tab, number> = {
    all: details.length,
    unread: details.filter((d) => !d.n.read).length,
    files: details.filter((d) => d.files.length > 0).length,
    starred: details.filter((d) => stars.includes(d.n.id)).length,
  };
  const shown = details.filter((d) => tab === 'all' || (tab === 'unread' ? !d.n.read : tab === 'files' ? d.files.length > 0 : stars.includes(d.n.id)));
  const open = (d: NotifDetail) => openNotification(d.n);

  return (
    <Slide k="list">
    <div className="space-y-4">
      <BackHeader crumb="กลับไปหน้าของฉัน" title="" onBack={() => navigate(currentUser?.accountType === 'admin' || currentUser?.accountType === 'superadmin' ? '/employees' : '/dashboard', { state: { dir: 'back' } })} />
      <section className={`${card} overflow-hidden`}>
        <div className="flex items-center justify-between gap-3 px-4 pt-3">
          <button type="button" onClick={handleMarkAllNotificationsRead} disabled={counts.unread === 0} className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-[#515151] hover:text-[#272220] hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-default">
            <CheckCheck size={14} /> อ่านทั้งหมด
          </button>
          <span className="text-xs text-[#6F6F6F] tabular-nums">{shown.length ? `1–${shown.length} จาก ${shown.length}` : '0 รายการ'}</span>
        </div>
        {/* มือถือ: dropdown แทนแท็บที่ต้องเลื่อนข้าง (ผู้ใช้ 14 ธ.ค. 2569) */}
        <div className="sm:hidden px-4 mt-2.5 pb-3 border-b border-slate-100">
          <Dropdown<typeof tab> value={tab} onChange={setTab} options={([['all', 'ทั้งหมด'], ['unread', 'ยังไม่อ่าน'], ['files', 'มีไฟล์แนบ'], ['starred', 'ติดดาว']] as const).map(([v, l]) => ({ value: v, label: `${l} (${counts[v]})` }))} />
        </div>
        <div role="tablist" className="flex gap-1 px-2 mt-2 border-b border-slate-100 overflow-x-auto scrollbar-none max-sm:hidden">
          {([['all', 'ทั้งหมด'], ['unread', 'ยังไม่อ่าน'], ['files', 'มีไฟล์แนบ'], ['starred', 'ติดดาว']] as const).map(([v, label]) => {
            const active = tab === v;
            return (
              <button key={v} type="button" role="tab" aria-selected={active} onClick={() => setTab(v)}
                className={`relative shrink-0 inline-flex items-center gap-1.5 px-3 h-10 text-[13px] cursor-pointer ${active ? 'font-bold text-[#272220]' : 'font-medium text-[#6F6F6F] hover:text-[#272220]'}`}>
                {label}
                <span className={`min-w-5 h-5 px-1.5 rounded-full text-[11px] font-semibold flex items-center justify-center ${active ? 'bg-[#E8F1FF] text-[#0041B8]' : 'bg-slate-100 text-[#515151]'}`}>{counts[v]}</span>
                {active && <span aria-hidden className="absolute left-2 right-2 bottom-0 h-[2.5px] rounded-full bg-[#0066FF]" />}
              </button>
            );
          })}
        </div>
        {shown.length === 0 ? (
          <p className="py-14 text-center text-sm text-[#6F6F6F]">ไม่มีการแจ้งเตือนในหมวดนี้</p>
        ) : (
          <ul>
            {shown.map((d) => {
              const starred = stars.includes(d.n.id);
              const unread = !d.n.read;
              return (
                <li key={d.n.id} className={`group relative border-b border-slate-100 last:border-b-0 transition-shadow hover:z-10 hover:shadow-[0_1px_3px_rgba(60,64,67,0.25)] ${unread ? 'bg-white' : 'bg-[#F6F8FC]'}`}>
                  <div className="flex items-start gap-3 px-4 py-2.5 cursor-pointer" onClick={() => open(d)}>
                    <button type="button" onClick={(e) => { e.stopPropagation(); toggleStar(d.n.id); }} aria-label={starred ? 'เอาดาวออก' : 'ติดดาว'} aria-pressed={starred} className="mt-0.5 shrink-0 cursor-pointer">
                      <Star size={17} className={starred ? 'fill-[#E0A21B] text-[#E0A21B]' : 'text-slate-500'} />
                    </button>
                    <div className="min-w-0 flex-1 md:flex md:items-start md:gap-4">
                      <div className="flex items-center justify-between gap-2 md:block md:w-48 md:shrink-0">
                        <span className={`truncate text-[13px] text-[#272220] ${unread ? 'font-bold' : ''}`}>{d.senderName}</span>
                        <span className={`md:hidden shrink-0 text-xs ${unread ? 'font-bold text-[#272220]' : 'text-[#6F6F6F]'}`}>{shortTime(d.n.timestamp)}</span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px]">
                          <span className={`text-[#272220] ${unread ? 'font-bold' : 'font-medium'}`}>{d.n.title}</span>
                          <span className="text-[#6F6F6F]"> – {d.n.message}</span>
                        </p>
                        {d.files.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {d.files.slice(0, 3).map((f) => {
                              const tag = fileTag(f);
                              return (
                                <span key={f.id} className="inline-flex items-center gap-1.5 max-w-52 h-7 pl-1 pr-2.5 rounded-full border border-slate-200 bg-white text-xs text-[#272220]">
                                  <span className="px-1 rounded text-[9px] font-bold text-white" style={{ backgroundColor: tag.color }}>{tag.label}</span>
                                  <span className="truncate">{f.name}</span>
                                </span>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                    <span className="hidden md:flex items-center gap-1.5 shrink-0 text-xs">
                      {d.files.length > 0 && <Paperclip size={14} className="text-slate-500" />}
                      <span className={unread ? 'font-bold text-[#272220]' : 'text-[#6F6F6F]'}>{shortTime(d.n.timestamp)}</span>
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
    </Slide>
  );
}

// ── (3) Reading page ────────────────────────────────────────────────────────────────────────────
export function NotificationReader() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { handleMarkNotificationRead, setTaskSelectedProjectId, projectTasks, meetings } = useAppData();
  const details = useDetails();
  const stars = useStars();
  const index = details.findIndex((d) => d.n.id === decodeURIComponent(id));
  const d = details[index];
  const unreadId = d && !d.n.read ? d.n.id : null;
  useEffect(() => { if (unreadId) handleMarkNotificationRead(unreadId); }, [unreadId]); // eslint-disable-line react-hooks/exhaustive-deps
  // ?go=1 (the LINE card's button): jump straight to the task / project / meeting. Data loads in pieces, so
  // wait for it; if nothing turns up within a few seconds, just show this reading page.
  const [params] = useSearchParams();
  const [jumping, setJumping] = useState(params.get('go') === '1');
  // Deleted since (ผู้ใช้ 14 ธ.ค. 2569): say so instead of offering a button that leads nowhere.
  const [gone, setGone] = useState<{ id: string; what: 'project' | 'task' | 'meeting' | null } | null>(null);
  const nid = d?.n.id;
  useEffect(() => {
    if (!nid) return;
    let alive = true;
    fetchNotificationGone(nid).then((what) => { if (alive) setGone({ id: nid, what }); }).catch(() => undefined);
    return () => { alive = false; };
  }, [nid]);
  const goneWhat = gone && gone.id === nid ? gone.what : null;
  useEffect(() => { if (goneWhat) setJumping(false); }, [goneWhat]);
  useEffect(() => {
    if (!jumping || !d || goneWhat) return;
    const to = notificationTarget(d, { projectTasks, meetings });
    if (to) {
      if (d.project && to.startsWith('/tasks')) setTaskSelectedProjectId(d.project.id);
      // The LINE card's รับทราบ button: land on the task's รับทราบ box (TaskAck.tsx).
      const focus = params.get('focus') === 'ack' && to.startsWith('/tasks?task=') ? '&focus=ack' : '';
      navigate(to + focus, { replace: true });
      return;
    }
    const t = setTimeout(() => setJumping(false), 4000);
    return () => clearTimeout(t);
  }, [jumping, d, projectTasks, meetings, goneWhat]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!jumping) return; const t = setTimeout(() => setJumping(false), 8000); return () => clearTimeout(t); }, [jumping]);
  if (jumping) return <p className="py-16 text-center text-[13px] text-ink-3">กำลังเปิด…</p>;
  if (!d) {
    return (
      <div className="space-y-4">
        <BackHeader crumb="การแจ้งเตือน /" title="ไม่พบการแจ้งเตือนนี้" onBack={() => navigate('/notifications', { replace: true, state: { dir: 'back' } })} />
      </div>
    );
  }
  const go = (i: number) => { const t = details[i]; if (t) navigate(`/notifications/${encodeURIComponent(t.n.id)}`, { replace: true, state: { dir: i < index ? 'back' : 'forward' } }); };
  const v = KIND_VISUAL[d.kind];
  const starred = stars.includes(d.n.id);
  // The button at the bottom goes to whatever the notification is about — task (popup), meeting or project (ผู้ใช้ 2569-12-08:
  // LINE opens this page first, like an e-mail, then this button takes you there).
  const target = notificationTarget(d, { projectTasks, meetings });
  const openProject = () => { if (!target) return; if (d.project && target.startsWith('/tasks')) setTaskSelectedProjectId(d.project.id); navigate(target); };
  const primary = !target || goneWhat ? null
    : d.kind === 'meeting' ? 'ดูนัดประชุม'
    : d.n.title === 'มีอัปเดตงานใหม่' && d.task ? 'ดูอัปเดตงาน'
    : d.kind === 'review' ? 'ไปตรวจงานนี้' : d.kind === 'revise' ? 'แก้ไขงาน' : d.task ? 'ไปที่งานนี้' : 'ไปที่โครงการ';
  const paragraphs = [d.n.message, d.quote && `เหตุผลจากผู้ตรวจ: ${d.quote}`, d.dueLabel].filter(Boolean) as string[];

  return (
    <Slide k={d.n.id}>
    <div className="space-y-4">
      <BackHeader crumb="การแจ้งเตือน /" title={`จาก ${d.senderName}`} onBack={() => navigate('/notifications', { replace: true, state: { dir: 'back' } })} />
      <article className={`${card} p-4 sm:p-6`}>
        <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <button type="button" onClick={() => toggleStar(d.n.id)} aria-label={starred ? 'เอาดาวออก' : 'ติดดาว'} aria-pressed={starred} className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-slate-50 cursor-pointer">
            <Star size={18} className={starred ? 'fill-[#E0A21B] text-[#E0A21B]' : 'text-slate-500'} />
          </button>
          <span className="flex items-center gap-1 text-xs text-[#6F6F6F] tabular-nums">
            {index + 1} จาก {details.length}
            <button type="button" onClick={() => go(index - 1)} disabled={index <= 0} aria-label="ฉบับใหม่กว่า" className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-slate-50 cursor-pointer disabled:opacity-40 disabled:cursor-default"><ChevronLeft size={16} /></button>
            <button type="button" onClick={() => go(index + 1)} disabled={index >= details.length - 1} aria-label="ฉบับเก่ากว่า" className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-slate-50 cursor-pointer disabled:opacity-40 disabled:cursor-default"><ChevronRight size={16} /></button>
          </span>
        </div>

        <h1 className="mt-4 text-[22px] font-bold text-[#272220] leading-snug">{d.n.title}</h1>
        {(d.project || d.task) && (
          <span className="mt-2 inline-flex max-w-full items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-[#334155] truncate">
            {d.project?.title}{d.task ? ` · ${d.task.title}` : ''}
          </span>
        )}

        <div className="mt-4 flex items-center gap-3">
          {d.sender
            ? (d.sender.avatar ? <img src={d.sender.avatar} alt="" className="w-11 h-11 rounded-full object-cover" /> : <EmployeeAvatar name={d.sender.name} sizePx={44} />)
            : <span className="w-11 h-11 rounded-full flex items-center justify-center shrink-0" style={{ backgroundColor: v.bg, color: v.fg }}><v.Icon size={20} /></span>}
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-[#272220] truncate">{d.senderName} <span className="font-normal text-[#6F6F6F]">· {v.channel}</span></p>
            <p className="text-xs text-[#6F6F6F]">ถึง คุณ</p>
          </div>
          <span className="shrink-0 text-xs text-[#6F6F6F]">{formatThaiDateTimeShort(d.n.timestamp)}</span>
        </div>

        {goneWhat && (
          <div role="status" className="mt-4 flex items-center gap-2.5 rounded-[10px] bg-soft px-3.5 py-2.5 text-[13px] text-ink-2">
            <Trash2 size={16} className="shrink-0 text-ink-3" />
            <span>{goneWhat === 'project' ? 'โครงการนี้ถูกลบไปแล้ว' : goneWhat === 'task' ? 'งานนี้ถูกลบไปแล้ว' : 'การประชุมนี้ถูกยกเลิกไปแล้ว'} · เปิดดูไม่ได้แล้ว</span>
          </div>
        )}

        <div className="mt-5 space-y-3 text-[14.5px] leading-[1.8] text-[#272220]">
          {paragraphs.map((p, i) => <p key={i}>{p}</p>)}
        </div>

        {d.files.length > 0 && (
          <div className="mt-6 pt-4 border-t border-slate-100">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <p className="text-[13px] font-bold text-[#272220]">{d.files.length} ไฟล์แนบ</p>
              <button type="button" onClick={() => navigate('/docs')} className="text-xs font-medium text-[#6F6F6F] hover:text-[#272220] hover:underline underline-offset-2 cursor-pointer">ดูในเอกสาร Drive</button>
            </div>
            <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-3">
              {d.files.map((f) => {
                const tag = fileTag(f);
                const isImg = tag.label === 'IMG' && f.fileDataUrl;
                return (
                  <button key={f.id} type="button" onClick={() => openDoc(f)} className="group relative sm:w-[200px] text-left rounded-xl border border-slate-200 overflow-hidden bg-white cursor-pointer hover:shadow-md transition-shadow">
                    <span className="block h-28 bg-[#F1F5F9] relative">
                      {isImg ? <img src={f.fileDataUrl} alt="" className="w-full h-full object-cover" /> : (
                        <span className="absolute inset-x-8 top-3 bottom-0 bg-white rounded-t-md shadow-sm flex items-center justify-center">
                          <span className="px-2 py-0.5 rounded text-[11px] font-bold text-white" style={{ backgroundColor: tag.color }}>{tag.label}</span>
                        </span>
                      )}
                      <span className="absolute top-2 right-2 w-8 h-8 rounded-full bg-white/95 shadow flex items-center justify-center text-[#272220] opacity-0 group-hover:opacity-100 transition-opacity"><Download size={15} /></span>
                    </span>
                    <span className="flex items-center gap-2 px-2.5 py-2 border-t border-slate-100">
                      <FileText size={14} className="shrink-0" style={{ color: tag.color }} />
                      <span className="min-w-0">
                        <span className="block truncate text-xs font-semibold text-[#272220]">{f.name}</span>
                        {fileSize(f.fileSize) && <span className="block text-[11px] text-[#6F6F6F]">{fileSize(f.fileSize)}</span>}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {primary && (
          <div className="mt-6 flex flex-col sm:flex-row gap-2">
            <button type="button" onClick={openProject} className="h-10 px-5 rounded-xl bg-[#0066FF] hover:bg-[#0052D6] text-white text-[13px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer">
              {primary} <ArrowRight size={15} />
            </button>
          </div>
        )}
      </article>
    </div>
    </Slide>
  );
}


// One page component for both routes, so switching list ↔ message never suspends (no loading flash).
export default function NotificationsPage() {
  const { id } = useParams();
  return id ? <NotificationReader /> : <NotificationsList />;
}
