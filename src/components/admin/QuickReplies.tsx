import { useEffect, useState } from 'react';
import { Pencil, Plus, X } from 'lucide-react';
import { fetchQuickReplies, saveQuickReplies } from '../../lib/api';

// คำตอบสำเร็จรูป (ผู้ใช้ 2569-12-15): ชิปข้อความสั้นๆ เหนือช่องตอบ กดแล้วใส่ข้อความลงช่อง (แก้ต่อได้ก่อนกดตอบกลับ)
// "แก้ไขข้อความ" = แอดมินเพิ่ม/แก้/ลบชุดข้อความเอง เก็บที่เซิร์ฟเวอร์ (ใช้ร่วมกันทุกแอดมิน)
// ชุดข้อความโหลดครั้งเดียวต่อหน้า (ทุกเรื่องที่กางใช้ชุดเดียวกัน)
let cache: string[] | null = null;
let loading: Promise<string[]> | null = null;
const load = () => (cache ? Promise.resolve(cache) : (loading ??= fetchQuickReplies().then((l) => (cache = l)).finally(() => { loading = null; })));

const MAX = 12;

export default function QuickReplies({ onPick }: { onPick: (text: string) => void }) {
  const [list, setList] = useState<string[] | null>(cache);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { if (!cache) load().then(setList).catch(() => setList([])); }, []);

  const startEdit = () => { setDraft(list && list.length ? [...list] : ['']); setErr(''); setEditing(true); };
  const save = async () => {
    setBusy(true); setErr('');
    try {
      const next = await saveQuickReplies(draft.map((x) => x.trim()).filter(Boolean));
      cache = next; setList(next); setEditing(false);
    } catch (e) { setErr(e instanceof Error ? e.message : 'บันทึกไม่สำเร็จ'); } finally { setBusy(false); }
  };

  if (list === null) return null;

  if (editing) {
    return (
      <div className="rounded-xl border border-line bg-white p-3 space-y-2">
        <p className="text-[12.5px] font-semibold text-ink">คำตอบสำเร็จรูป <span className="font-normal text-ink-3">· ใช้ร่วมกันทุกแอดมิน</span></p>
        {draft.map((d, i) => (
          <div key={i} className="flex items-center gap-1.5">
            <input value={d} onChange={(ev) => setDraft((l) => l.map((x, j) => (j === i ? ev.target.value : x)))} maxLength={500}
              aria-label={`ข้อความที่ ${i + 1}`} placeholder="พิมพ์ข้อความ…"
              className="flex-1 min-w-0 h-9 rounded-lg border border-line-2 bg-white px-3 text-[13px] placeholder:text-[#767676] focus:outline-none focus:border-brand" />
            <button type="button" onClick={() => setDraft((l) => l.filter((_, j) => j !== i))} aria-label="ลบข้อความนี้"
              className="shrink-0 w-9 h-9 grid place-items-center rounded-lg text-ink-3 hover:text-[#B42318] hover:bg-soft cursor-pointer"><X size={15} /></button>
          </div>
        ))}
        {draft.length < MAX && (
          <button type="button" onClick={() => setDraft((l) => [...l, ''])} className="inline-flex items-center gap-1 text-[12.5px] text-ink-3 hover:text-ink cursor-pointer"><Plus size={14} /> เพิ่มข้อความ</button>
        )}
        {err && <p role="alert" className="text-[12.5px] text-[#B42318]">{err}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" disabled={busy} onClick={() => setEditing(false)} className="h-8 px-3 rounded-lg border border-line-2 bg-white text-[12.5px] font-semibold text-ink hover:bg-soft cursor-pointer disabled:opacity-60">ยกเลิก</button>
          <button type="button" disabled={busy} onClick={save} className="h-8 px-3.5 rounded-lg bg-brand hover:bg-brand-hover text-white text-[12.5px] font-semibold cursor-pointer disabled:opacity-60">บันทึก</button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {list.map((q) => (
        <button key={q} type="button" onClick={() => onPick(q)} title={q}
          className="max-w-full truncate h-7 px-2.5 rounded-full border border-line-2 bg-white text-[12px] text-ink hover:bg-soft hover:border-ink-3 cursor-pointer">{q}</button>
      ))}
      <button type="button" onClick={startEdit} className="inline-flex items-center gap-1 h-7 px-1.5 text-[12px] text-ink-3 hover:text-ink cursor-pointer">
        <Pencil size={12} /> {list.length ? 'แก้ไขข้อความ' : 'ตั้งคำตอบสำเร็จรูป'}
      </button>
    </div>
  );
}
