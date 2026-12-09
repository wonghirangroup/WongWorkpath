import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bug, FileWarning, HelpCircle, KeyRound, Lightbulb, ShieldQuestion, X, type LucideIcon } from 'lucide-react';
import { fetchSupportImages } from '../../lib/api';

// ติดต่อแอดมิน (071): the kinds of problem and the menus they happen on. Ids must match SUPPORT_CATEGORIES /
// SUPPORT_AREAS in server/routes/support.ts.
export const SUPPORT_CATEGORIES: { id: string; label: string; icon: LucideIcon; example: string }[] = [
  { id: 'bug', label: 'ระบบใช้งานไม่ได้', icon: Bug, example: 'เช่น กดส่งงานแล้วขึ้นข้อผิดพลาด' },
  { id: 'login', label: 'เข้าสู่ระบบ / บัญชี', icon: KeyRound, example: 'เช่น ลืมรหัสผ่าน รับรหัส OTP ไม่ได้' },
  { id: 'access', label: 'สิทธิ์การเข้าถึง', icon: ShieldQuestion, example: 'เช่น เปิดโฟลเดอร์ของโครงการไม่ได้' },
  { id: 'data', label: 'ข้อมูลไม่ถูกต้อง', icon: FileWarning, example: 'เช่น ชื่อฝ่ายของฉันไม่ถูก' },
  { id: 'idea', label: 'ข้อเสนอแนะ', icon: Lightbulb, example: 'เช่น อยากให้เพิ่มการเรียงงานตามวันส่ง' },
  { id: 'other', label: 'อื่นๆ', icon: HelpCircle, example: 'เรื่องที่ต้องการสอบถาม' },
];
export const SUPPORT_AREAS: { id: string; label: string }[] = [
  { id: 'home', label: 'หน้าแรก / หน้าของฉัน' },
  { id: 'tasks', label: 'งานและโครงการ' },
  { id: 'calendar', label: 'ปฏิทินและนัดประชุม' },
  { id: 'docs', label: 'เอกสาร (Drive)' },
  { id: 'vault', label: 'คลังรหัสผ่าน' },
  { id: 'people', label: 'พนักงาน / โครงสร้างองค์กร' },
  { id: 'reports', label: 'รายงาน' },
  { id: 'notifications', label: 'การแจ้งเตือน' },
  { id: 'line', label: 'LINE' },
  { id: 'settings', label: 'การตั้งค่า / บัญชีของฉัน' },
  { id: 'other', label: 'อื่นๆ / ไม่แน่ใจ' },
];
export const categoryOf = (id: string | null) => SUPPORT_CATEGORIES.find((c) => c.id === id) ?? null;
export const areaLabel = (id: string | null) => SUPPORT_AREAS.find((a) => a.id === id)?.label ?? null;

export const MAX_SUPPORT_IMAGES = 3;

// Screenshots are shrunk in the browser (longest side 1600 px, JPEG) so a phone photo of several MB
// becomes a few hundred KB before it is sent.
export function shrinkImage(file: File, maxSide = 1600): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, maxSide / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      const g = c.getContext('2d');
      if (!g) { URL.revokeObjectURL(url); reject(new Error('อ่านรูปไม่ได้')); return; }
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('อ่านรูปไม่ได้')); };
    img.src = url;
  });
}

// Full-size view of one picture. Esc or a click anywhere closes it.
export function ImageViewer({ src, onClose }: { src: string; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="ดูรูป" onClick={onClose} className="fixed inset-0 z-[80] bg-black/75 flex items-center justify-center p-4 cursor-zoom-out">
      <img src={src} alt="" className="max-w-full max-h-full rounded-lg shadow-2xl" />
      <button type="button" aria-label="ปิด" onClick={onClose} className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"><X size={20} /></button>
    </div>,
    document.body,
  );
}

// The pictures attached to a sent ticket — fetched only when this is on screen.
export function TicketImages({ id, count }: { id: string; count: number }) {
  const [imgs, setImgs] = useState<string[] | null>(null);
  const [view, setView] = useState<string | null>(null);
  useEffect(() => {
    if (!count) return;
    let live = true;
    fetchSupportImages(id).then((l) => { if (live) setImgs(l); }).catch(() => { if (live) setImgs([]); });
    return () => { live = false; };
  }, [id, count]);
  if (!count) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {(imgs ?? Array.from({ length: count }, () => '')).map((src, i) => src
        ? <button key={i} type="button" onClick={() => setView(src)} aria-label={`ดูรูปที่ ${i + 1}`} className="w-20 h-20 rounded-lg overflow-hidden border border-line cursor-zoom-in hover:opacity-90"><img src={src} alt="" className="w-full h-full object-cover" /></button>
        : <span key={i} className="w-20 h-20 rounded-lg bg-soft-2 animate-pulse" />)}
      {view && <ImageViewer src={view} onClose={() => setView(null)} />}
    </div>
  );
}
