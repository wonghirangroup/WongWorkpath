import { useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronLeft, ChevronRight, Download, X } from 'lucide-react';
import { LinkedDoc } from '../../types';

// รูปที่แนบ (ผู้ใช้ 11 ธ.ค. 2569: แนบรูปแล้วไม่ขึ้นรูป) — attached pictures show as thumbnails and open large in
// one shared viewer (ImageViewerHost, mounted once in App) instead of only a file-name row that downloads.
// Files live in our own DB as data URLs (document.file_data_url) — no Cloudinary/cloud storage involved.

type Img = Pick<LinkedDoc, 'id' | 'name' | 'fileDataUrl'>;

export const isImageDoc = (d: Pick<LinkedDoc, 'kind' | 'name' | 'fileDataUrl'> & Partial<Pick<LinkedDoc, 'fileMimeType'>>) =>
  d.kind === 'file' && !!d.fileDataUrl &&
  (d.fileMimeType ? d.fileMimeType.startsWith('image/') : /\.(png|jpe?g|gif|webp|bmp|heic|heif)$/i.test(d.name)) &&
  !/\.svg$/i.test(d.name); // an SVG can carry script — download it instead of showing it inline

let viewer: { images: Img[]; index: number } | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function openImageViewer(images: Img[], index = 0) {
  if (!images.length) return;
  viewer = { images, index: Math.max(0, Math.min(index, images.length - 1)) };
  emit();
}
const closeViewer = () => { viewer = null; emit(); };
const step = (d: number) => {
  if (!viewer) return;
  viewer = { ...viewer, index: (viewer.index + d + viewer.images.length) % viewer.images.length };
  emit();
};

function download(img: Img) {
  if (!img.fileDataUrl) return;
  const a = document.createElement('a');
  a.href = img.fileDataUrl;
  a.download = img.name;
  a.click();
}

/** Thumbnails of the pictures among `docs` (other files are ignored — list those yourself). */
export function ImageThumbs({ docs, className = '' }: { docs: LinkedDoc[]; className?: string }) {
  const images = docs.filter(isImageDoc);
  if (!images.length) return null;
  return (
    <div className={`flex flex-wrap gap-2 ${className}`}>
      {images.map((img, i) => (
        <button
          key={img.id}
          type="button"
          onClick={() => openImageViewer(images, i)}
          aria-label={`ดูรูป ${img.name}`}
          title={img.name}
          className="group relative w-24 h-24 max-sm:w-[84px] max-sm:h-[84px] shrink-0 overflow-hidden rounded-xl border border-line bg-soft cursor-zoom-in"
        >
          <img src={img.fileDataUrl} alt={img.name} loading="lazy" className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]" />
        </button>
      ))}
    </div>
  );
}

export function ImageViewerHost() {
  const v = useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, () => viewer, () => null);
  const [broken, setBroken] = useState(false);
  const img = v?.images[v.index];
  useEffect(() => setBroken(false), [img?.id]);

  // Capture phase on window: Escape / arrows go to the viewer only, so the task popup underneath stays open.
  useEffect(() => {
    if (!v) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); closeViewer(); }
      else if (e.key === 'ArrowRight') { e.stopPropagation(); step(1); }
      else if (e.key === 'ArrowLeft') { e.stopPropagation(); step(-1); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [v]);

  const many = (v?.images.length ?? 0) > 1;
  const navBtn = 'grid place-items-center w-10 h-10 rounded-full bg-white/15 text-white hover:bg-white/25 cursor-pointer';

  return createPortal(
    <AnimatePresence>
      {v && img && (
        <motion.div
          key="image-viewer"
          role="dialog"
          aria-modal="true"
          aria-label={`รูป ${img.name}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          onMouseDown={(e) => { if (e.target === e.currentTarget) closeViewer(); }}
          className="fixed inset-0 z-[90] bg-[rgba(8,14,28,.88)] flex flex-col"
        >
          <div className="flex items-center gap-2 px-4 py-3 text-white">
            <span className="min-w-0 flex-1 truncate text-[13px]">{img.name}{many && <span className="text-white/70"> · {v.index + 1}/{v.images.length}</span>}</span>
            <button type="button" onClick={() => download(img)} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-white/15 hover:bg-white/25 text-[13px] cursor-pointer">
              <Download size={15} /> ดาวน์โหลด
            </button>
            <button type="button" onClick={closeViewer} aria-label="ปิด" className="grid place-items-center w-9 h-9 rounded-lg bg-white/15 hover:bg-white/25 cursor-pointer"><X size={18} /></button>
          </div>
          <div onMouseDown={(e) => { if (e.target === e.currentTarget) closeViewer(); }} className="relative flex-1 min-h-0 flex items-center justify-center px-3 pb-6 sm:px-16">
            {broken ? (
              <p className="text-white/80 text-sm">แสดงรูปนี้ไม่ได้ — กดดาวน์โหลดเพื่อเปิดในเครื่อง</p>
            ) : (
              <img src={img.fileDataUrl} alt={img.name} onError={() => setBroken(true)} className="max-w-full max-h-full object-contain rounded-lg shadow-2xl select-none" />
            )}
            {many && (
              <>
                <button type="button" onClick={() => step(-1)} aria-label="รูปก่อนหน้า" className={`${navBtn} absolute left-3 top-1/2 -translate-y-1/2`}><ChevronLeft size={20} /></button>
                <button type="button" onClick={() => step(1)} aria-label="รูปถัดไป" className={`${navBtn} absolute right-3 top-1/2 -translate-y-1/2`}><ChevronRight size={20} /></button>
              </>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
