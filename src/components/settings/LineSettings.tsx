import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { CalendarClock, CalendarDays, CheckCircle2, ClipboardCheck, FolderCheck, FolderPlus, Link2Off, PencilLine, LifeBuoy, Megaphone, MessageSquare, RotateCcw, Send, ThumbsUp, UserPlus } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { ApiError, fetchLineLoginUrl, fetchLineStatus, LineStatus, LineTopic, saveLineMutedTopics, sendLineTest, unlinkLine } from '../../lib/api';
import ToggleSwitch from '../ToggleSwitch';
import { useAppData } from '../../context/AppDataContext';
import { BTN, NOT_READY } from '../ui/wp';

// ตั้งค่า → แจ้งเตือนทาง LINE (3 ธ.ค. 2569): link once through LINE Login (it also offers to add the company OA, which
// the bot needs), then pick which of the 7 topics go to LINE. Everything still shows in the web bell too.

const TOPICS: [LineTopic, string, LucideIcon][] = [
  ['new_task', 'ได้งานใหม่', UserPlus],
  ['sent_back', 'งานถูกส่งกลับ หรือไม่ได้รับอนุมัติ', RotateCcw],
  ['to_review', 'มีงานหรือคำขอรอคุณ (ตรวจ รับทราบ อนุมัติ)', ClipboardCheck],
  ['approved', 'งาน คำขอ หรือโครงการได้รับอนุมัติ', ThumbsUp],
  ['meeting', 'นัดประชุม', CalendarDays],
  ['deadline', 'ใกล้ถึงวันส่งงาน', CalendarClock],
  ['comment', 'มีคนคอมเมนต์ในงาน / แท็กชื่อคุณ', MessageSquare],
  ['task_update', 'งานหรือโครงการของฉันมีการเปลี่ยนแปลง', PencilLine],
  ['project_added', 'ถูกเพิ่มเข้าโครงการ', FolderPlus],
  ['project_approval', 'โครงการรออนุมัติ · ขอปิด/เปิดอีกครั้ง', FolderCheck],
  ['announcement', 'ประกาศจากแอดมิน · วันหยุด', Megaphone],
  ['support', 'ข้อความถึงแอดมิน · คำตอบจากแอดมิน', LifeBuoy],
];
// โครงการรออนุมัติ goes to executives only — nobody else ever gets it, so only they see the switch.
const EXEC_ONLY: LineTopic[] = ['project_approval'];
const BACK_NOTE: Record<string, string> = {
  linked: 'เชื่อม LINE สำเร็จแล้ว · ลองกด "ส่งข้อความทดสอบ" ได้เลย',
  cancelled: 'ยกเลิกการเชื่อม LINE แล้ว',
  error: 'เชื่อม LINE ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง',
};

export default function LineSettings() {
  const [st, setSt] = useState<LineStatus | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const { currentUser } = useAppData();
  const topics = TOPICS.filter(([id]) => currentUser?.accountType === 'executive' || !EXEC_ONLY.includes(id));
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    fetchLineStatus().then(setSt).catch(() => setNote('โหลดสถานะ LINE ไม่สำเร็จ'));
    // Back from LINE Login: ?line=linked|cancelled|error — say so once, then tidy the address bar.
    const back = new URLSearchParams(location.search).get('line');
    if (back) { setNote(BACK_NOTE[back] ?? ''); navigate(location.pathname, { replace: true }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    if (busy) return;
    setBusy(true); setNote('');
    try { await fn(); if (ok) setNote(ok); } catch (e) { setNote(e instanceof ApiError ? e.message : 'ทำรายการไม่สำเร็จ'); } finally { setBusy(false); }
  };
  const link = () => run(async () => { window.location.href = (await fetchLineLoginUrl()).url; });
  const unlink = () => run(async () => { await unlinkLine(); setSt((s) => (s ? { ...s, linked: false, linkedAt: null } : s)); }, 'ยกเลิกการเชื่อม LINE แล้ว');
  const toggle = (topic: LineTopic, on: boolean) => {
    if (!st) return;
    const muted = on ? st.mutedTopics.filter((t) => t !== topic) : [...st.mutedTopics, topic];
    setSt({ ...st, mutedTopics: muted });
    saveLineMutedTopics(muted).catch(() => { setNote('บันทึกไม่สำเร็จ กรุณาลองใหม่'); fetchLineStatus().then(setSt).catch(() => {}); });
  };

  if (!st) return <div className="px-6 pb-6 text-[13px] text-ink-3">{note || 'กำลังโหลด…'}</div>;
  const since = st.linkedAt ? new Date(st.linkedAt.replace(' ', 'T')).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' }) : '';

  return (
    <div className="flex-1 flex flex-col px-6 pb-6 gap-4">
      <div className="rounded-2xl border border-line p-5 flex flex-col sm:flex-row sm:items-center gap-4">
        {/* phones: the text sits beside the logo (ผู้ใช้ 23 ธ.ค.) · desktop: `sm:contents` keeps the old row */}
        <div className="flex items-center gap-3 sm:contents">
        <span className="w-12 h-12 rounded-xl bg-[#06C755] text-white flex items-center justify-center shrink-0 text-[13px] font-bold">LINE</span>
        <div className="min-w-0 flex-1">
          {st.linked ? (
            <>
              <p className="flex items-center gap-1.5 text-sm font-bold text-ink"><CheckCircle2 size={16} className="text-[#16A34A]" />เชื่อม LINE แล้ว</p>
              <p className="text-[12.5px] text-ink-3">{since ? `ตั้งแต่ ${since} · ` : ''}แจ้งเตือนเรื่องที่เปิดไว้ด้านล่างจะส่งเข้า LINE ของคุณ</p>
            </>
          ) : (
            <>
              <p className="text-sm font-bold text-ink">เชื่อมบัญชี LINE ของคุณ</p>
              <p className="text-[12.5px] text-ink-3">ล็อกอิน LINE ครั้งเดียว และกดเพิ่มเพื่อน LINE ของบริษัทเมื่อระบบถาม</p>
            </>
          )}
        </div>
        </div>
        <div className="flex max-sm:flex-nowrap flex-wrap gap-2">
          {!st.available ? <span className="text-[12.5px] text-ink-3">{NOT_READY}</span>
            : st.linked ? (
              <>
                <button type="button" className={`${BTN} max-sm:flex-1 max-sm:min-w-0 max-sm:px-2 whitespace-nowrap`} disabled={busy} onClick={() => run(sendLineTest, 'ส่งข้อความทดสอบแล้ว · เช็คใน LINE ได้เลย')}><Send size={15} /> ส่งข้อความทดสอบ</button>
                <button type="button" className={`${BTN} max-sm:flex-1 max-sm:min-w-0 max-sm:px-2 whitespace-nowrap`} disabled={busy} onClick={unlink}><Link2Off size={15} /> ยกเลิกการเชื่อม</button>
              </>
            ) : (
              <button type="button" disabled={busy} onClick={link} className="h-10 px-4 rounded-xl bg-[#06C755] hover:bg-[#05B34C] text-white text-sm font-semibold cursor-pointer disabled:opacity-60">เชื่อมต่อ LINE</button>
            )}
        </div>
      </div>
      {note && <p role="status" className="text-[12.5px] text-ink-2 bg-soft-2 rounded-lg px-3 py-2">{note}</p>}

      <div className={st.linked ? '' : 'opacity-60'}>
        <p className="text-[12.5px] text-ink-3 mb-1">{st.linked ? 'เลือกเรื่องที่จะส่งเข้า LINE · บันทึกอัตโนมัติ' : 'เชื่อม LINE ก่อน แล้วเลือกเรื่องที่จะส่งเข้า LINE ได้'}</p>
        <ul className="divide-y divide-line border-y border-line">
          {topics.map(([id, label, Icon]) => (
            <li key={id} className="flex items-center justify-between gap-4 py-3">
              <span className="flex items-center gap-3 text-sm text-ink"><span className="w-8 h-8 rounded-lg bg-[#E8F7EE] text-[#06A04A] flex items-center justify-center shrink-0"><Icon size={16} /></span>{label}</span>
              <ToggleSwitch checked={!st.mutedTopics.includes(id)} disabled={!st.linked} onChange={(on) => toggle(id, on)} label={`ส่ง${label}เข้า LINE`} />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
