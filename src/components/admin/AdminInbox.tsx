import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronRight, Inbox } from 'lucide-react';
import { useAppData } from '../../context/AppDataContext';
import { areaLabel, categoryOf, TicketImages } from '../settings/supportShared';
import { closeSupportTicket, fetchSupportTickets, replySupportTicket, SupportTicket } from '../../lib/api';
import RedCount from '../ui/RedCount';
import QuickReplies from './QuickReplies';
import { formatThaiDateTimeShort } from '../../lib/datetime';
import EmployeeAvatar from '../EmployeeAvatar';
import { CARD, CARD_H, CARD_TITLE, LINK } from '../ui/wp';

// ภาพรวมระบบ → ข้อความถึงแอดมิน (065, แทนกล่อง "ต้องจัดการ" เดิมที่ผู้ใช้บอกว่างง): what people sent in from
// ตั้งค่า → ติดต่อแอดมิน, waiting ones first. Click one → read it, type an answer (that closes it and notifies the
// sender) or just close it. Pending employee-info edit requests sit on top as one line when there are any.
// full = หน้า /inbox "ข้อความจากพนักงาน" (ผู้ใช้ 2569-12-15): every message with a status filter ·
// the overview card shows the latest SHOW and links there.
const SHOW = 5;
type Filter = 'open' | 'done' | 'all';
const FILTERS: { v: Filter; l: string }[] = [{ v: 'open', l: 'รอตอบ' }, { v: 'done', l: 'ตอบ/ปิดแล้ว' }, { v: 'all', l: 'ทั้งหมด' }];

export default function AdminInbox({ pendingEdits = 0, onOpenEdits, onWaiting, full = false }: { pendingEdits?: number; onOpenEdits?: () => void; onWaiting?: (n: number) => void; full?: boolean }) {
  const { employees } = useAppData();
  const navigate = useNavigate();
  const [list, setList] = useState<SupportTicket[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [filter, setFilter] = useState<Filter>('open');
  useEffect(() => { fetchSupportTickets().then(setList).catch(() => setList([])); }, []);

  const waiting = (list ?? []).filter((t) => t.status === 'open').length;
  useEffect(() => { if (list) { onWaiting?.(waiting); window.dispatchEvent(new CustomEvent('sz:inbox-waiting', { detail: waiting })); } }, [list, waiting]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = list?.length ?? 0;
  const counts: Record<Filter, number> = { open: waiting, done: total - waiting, all: total };
  const rows = full
    ? (list ?? []).filter((t) => filter === 'all' || (filter === 'open') === (t.status === 'open'))
    : (list ?? []).slice(0, SHOW);
  const who = (id: string) => employees.find((e) => e.id === id);
  const act = async (t: SupportTicket, kind: 'reply' | 'close') => {
    setBusy(true); setErr('');
    try {
      const next = kind === 'reply' ? await replySupportTicket(t.id, reply) : await closeSupportTicket(t.id);
      setList((l) => (l ?? []).map((x) => (x.id === t.id ? next : x)));
      setReply(''); setOpenId(null);
    } catch (e) { setErr(e instanceof Error ? e.message : 'ทำรายการไม่สำเร็จ'); } finally { setBusy(false); }
  };

  return (
    <section className={`${CARD} overflow-hidden`}>
      {!full && (
        <div className={CARD_H}>
          <h2 className={CARD_TITLE}>ข้อความถึงแอดมิน{waiting > 0 && <span className="ml-2 align-middle inline-grid place-items-center min-w-[20px] h-5 px-1.5 rounded-full bg-[#FDEBEC] text-[#B42318] text-[11.5px] font-bold tabular-nums">{waiting}</span>}</h2>
          {total > 0 && <button type="button" onClick={() => navigate('/inbox')} className={LINK}>ดูทั้งหมด <ChevronRight size={14} /></button>}
        </div>
      )}
      {full && (
        <div role="tablist" className="flex gap-5 px-[18px]">
          {FILTERS.map((f) => (
            <button key={f.v} type="button" role="tab" aria-selected={filter === f.v} onClick={() => { setFilter(f.v); setOpenId(null); }}
              className={`-mb-px py-2.5 border-b-2 text-[13px] cursor-pointer ${filter === f.v ? 'border-brand text-ink font-semibold' : 'border-transparent text-ink-3 hover:text-ink'}`}>
              {f.l} {f.v === 'open' && counts.open > 0 ? <RedCount n={counts.open} label={`รอตอบ ${counts.open}`} className="ml-0.5" /> : <span className="tabular-nums font-normal text-ink-3">{counts[f.v]}</span>}
            </button>
          ))}
        </div>
      )}
      <ul className="divide-y divide-line border-t border-line">
        {pendingEdits > 0 && onOpenEdits && (
          <li className="flex items-center gap-3 px-[18px] py-3 text-[13.5px]">
            <span className="min-w-0 flex-1 text-ink">คำขอแก้ข้อมูลพนักงาน <b className="tabular-nums">{pendingEdits}</b> รายการ<small className="block text-[12px] text-ink-3">พนักงานขอแก้ข้อมูลของตัวเอง รออนุมัติ</small></span>
            <button type="button" onClick={onOpenEdits} className="shrink-0 inline-flex items-center gap-1 h-8 px-3 rounded-lg border border-line-2 bg-white text-[12.5px] font-semibold text-ink hover:bg-soft cursor-pointer">ดูคำขอ <ChevronRight size={14} /></button>
          </li>
        )}
        {list === null ? <li className="px-[18px] py-4 text-[13px] text-ink-3">กำลังโหลด…</li>
          : list.length === 0 ? (
            <li className="px-[18px] py-6 text-center text-[13px] text-ink-3">
              <Inbox size={22} className="mx-auto mb-1.5 text-slate-500" />
              ยังไม่มีข้อความ · พนักงานส่งเรื่องได้ที่ ตั้งค่า → ติดต่อแอดมิน
            </li>
          ) : rows.length === 0 ? <li className="px-[18px] py-6 text-center text-[13px] text-ink-3">ไม่มีข้อความในหมวดนี้</li>
          : rows.map((t) => {
            const e = who(t.employeeId);
            const isOpen = openId === t.id;
            return (
              <li key={t.id} className={isOpen ? 'bg-soft' : undefined}>
                <button type="button" onClick={() => { setOpenId(isOpen ? null : t.id); setReply(''); setErr(''); }} aria-expanded={isOpen}
                  className="w-full flex items-center gap-3 px-[18px] py-2.5 text-left cursor-pointer transition-colors hover:bg-soft">
                  {e?.avatar ? <img src={e.avatar} alt="" className="w-7 h-7 rounded-full object-cover shrink-0" /> : <EmployeeAvatar name={e?.name ?? t.employeeId} sizePx={28} />}
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] text-ink truncate"><b className="font-semibold">{e ? e.nickname || e.name : t.employeeId}</b> · {t.subject}</span>
                    <span className="block text-[11.5px] text-ink-3 truncate">{[categoryOf(t.category)?.label, areaLabel(t.area)].filter(Boolean).map((x) => `${x} · `).join('')}<span className="tabular-nums">{formatThaiDateTimeShort(t.createdAt)}</span></span>
                  </span>
                  {t.status === 'open'
                    ? <span className="shrink-0 rounded-md px-1.5 py-px text-[11px] font-semibold bg-[#FDEBEC] text-[#B42318]">รอตอบ</span>
                    : <span className="shrink-0 rounded-md px-1.5 py-px text-[11px] font-medium bg-[#E9F7EF] text-[#12753F]">{t.reply ? 'ตอบแล้ว' : 'ปิดแล้ว'}</span>}
                </button>
                {isOpen && (
                  <div className="px-[18px] pb-3.5 space-y-2.5">
                    <p className="rounded-xl bg-white border border-line px-3.5 py-2.5 text-[13px] text-ink whitespace-pre-line break-words">{t.body}</p>
                    <TicketImages id={t.id} count={t.imageCount} />
                    {t.reply && <p className="rounded-xl bg-white border border-line px-3.5 py-2.5 text-[13px] text-ink whitespace-pre-line break-words"><b className="block text-[12px] text-ink-3 font-medium mb-0.5">คำตอบ · {formatThaiDateTimeShort(t.repliedAt ?? '')}</b>{t.reply}</p>}
                    {t.status === 'open' && (
                      <>
                        <QuickReplies onPick={setReply} />
                        <textarea value={reply} onChange={(ev) => setReply(ev.target.value)} rows={3} placeholder="พิมพ์คำตอบ…" aria-label="คำตอบ"
                          className="w-full rounded-xl border border-line-2 bg-white px-3 py-2 text-[13px] placeholder:text-[#767676] focus:outline-none focus:border-brand resize-y" />
                        {err && <p role="alert" className="text-[12.5px] text-[#B42318]">{err}</p>}
                        <div className="flex items-center justify-end gap-2">
                          <button type="button" disabled={busy} onClick={() => act(t, 'close')} className="h-9 px-3.5 rounded-lg border border-line-2 bg-white text-[13px] font-semibold text-ink hover:bg-soft cursor-pointer disabled:opacity-60">ปิดเรื่อง (ไม่ตอบ)</button>
                          <button type="button" disabled={busy || !reply.trim()} onClick={() => act(t, 'reply')} className="h-9 px-4 rounded-lg bg-brand hover:bg-brand-hover text-white text-[13px] font-semibold cursor-pointer disabled:opacity-60">ตอบกลับ</button>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </li>
            );
          })}
      </ul>
      {!full && total > SHOW && (
        <button type="button" onClick={() => navigate('/inbox')} className="w-full border-t border-line py-2.5 text-[12.5px] text-ink-3 hover:text-ink hover:bg-soft cursor-pointer">อีก {total - SHOW} ข้อความ · ดูทั้งหมด</button>
      )}
    </section>
  );
}
