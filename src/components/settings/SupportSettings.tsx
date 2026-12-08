import { useEffect, useState } from 'react';
import { fetchSupportTickets, sendSupportTicket, SupportTicket } from '../../lib/api';
import { formatThaiDateTimeShort } from '../../lib/datetime';

// ตั้งค่า → ติดต่อแอดมิน (065): send a problem/question to the admins (they're notified), and see your earlier
// messages with the admin's answer. The answer also arrives as a notification (and LINE, topic "support").
export default function SupportSettings() {
  const [list, setList] = useState<SupportTicket[] | null>(null);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  useEffect(() => { fetchSupportTickets().then(setList).catch(() => setList([])); }, []);

  const send = async () => {
    setBusy(true); setNote('');
    try {
      const t = await sendSupportTicket({ subject: subject.trim(), body: body.trim() });
      setList((l) => [t, ...(l ?? [])]);
      setSubject(''); setBody(''); setNote('ส่งถึงแอดมินแล้ว · ได้คำตอบเมื่อไหร่จะมีแจ้งเตือน');
    } catch (e) { setNote(e instanceof Error ? e.message : 'ส่งข้อความไม่สำเร็จ'); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-5">
      <div className="space-y-2.5">
        <input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} placeholder="หัวข้อ เช่น เข้าเมนูเอกสารไม่ได้" aria-label="หัวข้อ"
          className="w-full h-11 rounded-xl border border-line-2 px-3.5 text-sm placeholder:text-[#767676] focus:outline-none focus:border-brand" />
        <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={4} placeholder="เล่ารายละเอียด เช่น ทำอะไรอยู่ แล้วเกิดอะไรขึ้น" aria-label="รายละเอียด"
          className="w-full rounded-xl border border-line-2 px-3.5 py-2.5 text-sm placeholder:text-[#767676] focus:outline-none focus:border-brand resize-y" />
        <div className="flex items-center justify-between gap-3">
          <p role="status" className="text-[12.5px] text-ink-3">{note}</p>
          <button type="button" disabled={busy || !subject.trim() || !body.trim()} onClick={send}
            className="shrink-0 h-10 px-5 rounded-xl bg-brand hover:bg-brand-hover text-white text-[13.5px] font-semibold cursor-pointer disabled:opacity-60">{busy ? 'กำลังส่ง…' : 'ส่งถึงแอดมิน'}</button>
        </div>
      </div>

      <div>
        <p className="text-[12.5px] text-ink-3 mb-1">ข้อความที่เคยส่ง</p>
        {list === null ? <p className="text-[13px] text-ink-3">กำลังโหลด…</p>
          : list.length === 0 ? <p className="text-[13px] text-ink-3 py-3">ยังไม่เคยส่งข้อความ</p>
          : (
            <ul className="divide-y divide-line border-y border-line">
              {list.map((t) => (
                <li key={t.id} className="py-3 space-y-1.5">
                  <div className="flex items-center gap-2">
                    <b className="min-w-0 flex-1 truncate text-[13.5px] font-semibold text-ink">{t.subject}</b>
                    {t.status === 'open'
                      ? <span className="shrink-0 rounded-md px-1.5 py-px text-[11px] font-medium bg-soft-2 text-ink-2">รอแอดมินตอบ</span>
                      : <span className="shrink-0 rounded-md px-1.5 py-px text-[11px] font-medium bg-[#E9F7EF] text-[#12753F]">{t.reply ? 'ตอบแล้ว' : 'ปิดแล้ว'}</span>}
                  </div>
                  <p className="text-[12px] text-ink-3 tabular-nums">{formatThaiDateTimeShort(t.createdAt)}</p>
                  <p className="text-[13px] text-ink-2 whitespace-pre-line break-words">{t.body}</p>
                  {t.reply && <p className="rounded-xl bg-soft-2 px-3.5 py-2.5 text-[13px] text-ink whitespace-pre-line break-words"><b className="block text-[12px] text-ink-3 font-medium mb-0.5">คำตอบจากแอดมิน</b>{t.reply}</p>}
                </li>
              ))}
            </ul>
          )}
      </div>
    </div>
  );
}
