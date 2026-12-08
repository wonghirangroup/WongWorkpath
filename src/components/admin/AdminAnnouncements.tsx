import { useEffect, useState } from 'react';
import { Megaphone, Plus } from 'lucide-react';
import { Announcement, createAnnouncement, fetchAnnouncements, removeAnnouncement } from '../../lib/api';
import { formatThaiDateShort, formatThaiDateTimeShort } from '../../lib/datetime';
import ThaiDatePicker from '../ThaiDatePicker';
import { ANNOUNCEMENTS_CHANGED } from '../layout/AnnouncementBar';
import { CARD, CARD_H, CARD_TITLE } from '../ui/wp';

// ภาพรวมระบบ → ประกาศ (065): write one for everybody (bar on top of every page + a notification, LINE when ticked),
// optionally until a date; the running ones are listed with "เอาลง".
export default function AdminAnnouncements() {
  const [list, setList] = useState<Announcement[] | null>(null);
  const [form, setForm] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [until, setUntil] = useState('');
  const [line, setLine] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const load = () => fetchAnnouncements().then(setList).catch(() => setList([]));
  useEffect(() => { load(); }, []);
  const changed = () => { load(); window.dispatchEvent(new Event(ANNOUNCEMENTS_CHANGED)); };

  const post = async () => {
    if (!window.confirm(`ประกาศ "${title.trim()}" ถึงทุกคน${line ? ' และส่งเข้า LINE' : ''}?`)) return;
    setBusy(true); setErr('');
    try {
      await createAnnouncement({ title: title.trim(), body: body.trim(), expiresOn: until || null, sendLine: line });
      setTitle(''); setBody(''); setUntil(''); setLine(false); setForm(false); changed();
    } catch (e) { setErr(e instanceof Error ? e.message : 'ประกาศไม่สำเร็จ'); } finally { setBusy(false); }
  };
  const takeDown = async (a: Announcement) => {
    if (!window.confirm(`เอาประกาศ "${a.title}" ลง? (แจ้งเตือนที่ส่งไปแล้วยังอยู่)`)) return;
    try { await removeAnnouncement(a.id); changed(); } catch (e) { window.alert(e instanceof Error ? e.message : 'เอาประกาศลงไม่สำเร็จ'); }
  };

  return (
    <section className={`${CARD} overflow-hidden`}>
      <div className={CARD_H}>
        <h2 className={CARD_TITLE}>ประกาศ</h2>
        {!form && <button type="button" onClick={() => setForm(true)} className="shrink-0 inline-flex items-center gap-1 h-8 px-3 rounded-lg bg-brand hover:bg-brand-hover text-white text-[12.5px] font-semibold cursor-pointer"><Plus size={14} /> ประกาศใหม่</button>}
      </div>
      {form && (
        <div className="border-t border-line px-[18px] py-3.5 space-y-2.5">
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="หัวข้อ เช่น ปิดระบบปรับปรุงคืนวันศุกร์" aria-label="หัวข้อประกาศ"
            className="w-full h-10 rounded-xl border border-line-2 px-3 text-[13px] placeholder:text-[#767676] focus:outline-none focus:border-brand" />
          <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={3} placeholder="ข้อความประกาศ" aria-label="ข้อความประกาศ"
            className="w-full rounded-xl border border-line-2 px-3 py-2 text-[13px] placeholder:text-[#767676] focus:outline-none focus:border-brand resize-y" />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="flex items-center gap-2 text-[12.5px] text-ink-2">แสดงถึง<div className="w-40"><ThaiDatePicker value={until} onChange={setUntil} compact placeholder="ไม่กำหนด" /></div></div>
            <label className="flex items-center gap-2 text-[12.5px] text-ink-2 cursor-pointer"><input type="checkbox" checked={line} onChange={(e) => setLine(e.target.checked)} className="w-4 h-4 accent-[#0066FF]" /> ส่งเข้า LINE ด้วย</label>
          </div>
          {err && <p role="alert" className="text-[12.5px] text-[#B42318]">{err}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => { setForm(false); setErr(''); }} className="h-9 px-3.5 rounded-lg border border-line-2 bg-white text-[13px] font-semibold text-ink hover:bg-soft cursor-pointer">ยกเลิก</button>
            <button type="button" disabled={busy || !title.trim() || !body.trim()} onClick={post} className="h-9 px-4 rounded-lg bg-brand hover:bg-brand-hover text-white text-[13px] font-semibold cursor-pointer disabled:opacity-60">ประกาศถึงทุกคน</button>
          </div>
        </div>
      )}
      <ul className="divide-y divide-line border-t border-line">
        {list === null ? <li className="px-[18px] py-4 text-[13px] text-ink-3">กำลังโหลด…</li>
          : list.length === 0 ? <li className="px-[18px] py-4 text-[13px] text-ink-3 flex items-center gap-2"><Megaphone size={15} className="text-slate-500" />ไม่มีประกาศที่กำลังแสดง</li>
          : list.map((a) => (
            <li key={a.id} className="flex items-start gap-3 px-[18px] py-2.5">
              <span className="min-w-0 flex-1">
                <b className="block text-[13px] font-semibold text-ink truncate">{a.title}</b>
                <span className="block text-[11.5px] text-ink-3">{formatThaiDateTimeShort(a.createdAt)} · {a.expiresOn ? `ถึง ${formatThaiDateShort(a.expiresOn)}` : 'ไม่กำหนดวันหมด'}{a.sendLine ? ' · ส่ง LINE แล้ว' : ''}</span>
              </span>
              <button type="button" onClick={() => takeDown(a)} className="shrink-0 h-8 px-3 rounded-lg border border-line-2 bg-white text-[12.5px] font-semibold text-ink hover:bg-soft cursor-pointer">เอาลง</button>
            </li>
          ))}
      </ul>
    </section>
  );
}
