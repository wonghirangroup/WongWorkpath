import { ChevronLeft, ChevronRight } from 'lucide-react';
import { pageItems } from './Pagination';

interface PageFooterProps {
  page: number;
  totalPages: number;
  onPage: (page: number) => void;
  totalItems: number;
  pageSize: number;
  label?: string; // aria-label for the nav, e.g. "แบ่งหน้าโครงการ"
  prefix?: string; // text before the range, e.g. "แสดง "
}

const navButton =
  'h-9 px-3 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-[#272220] flex items-center gap-1 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0066FF] focus-visible:ring-offset-1';

// "แสดง 1–4 จาก 12 รายการ" on the left, "‹ ก่อนหน้า 1 2 3 ถัดไป ›" on the right — the redesign's
// list footer, shared by the dashboard's งานของฉัน and the project board's table.
export default function PageFooter({ page, totalPages, onPage, totalItems, pageSize, label = 'แบ่งหน้า', prefix = '' }: PageFooterProps) {
  const rangeStart = totalItems === 0 ? 0 : (page - 1) * pageSize + 1;
  const rangeEnd = Math.min(page * pageSize, totalItems);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-[#515151]">
        {prefix}{rangeStart}–{rangeEnd} จาก {totalItems} รายการ
      </p>
      {totalPages > 1 && (
        <nav aria-label={label} className="flex items-center gap-1.5">
          <button type="button" onClick={() => onPage(page - 1)} disabled={page <= 1} className={navButton}>
            <ChevronLeft size={15} /> ก่อนหน้า
          </button>
          {pageItems(page, totalPages).map((item) =>
            typeof item === 'number' ? (
              <button
                key={item}
                type="button"
                onClick={() => onPage(item)}
                aria-label={`ไปหน้า ${item}`}
                aria-current={item === page ? 'page' : undefined}
                className={`min-w-9 h-9 px-1 rounded-xl text-sm font-bold cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0066FF] focus-visible:ring-offset-1 ${
                  item === page ? 'bg-[#0066FF] text-white shadow-sm' : 'bg-white border border-slate-200 text-[#272220] hover:bg-slate-50'
                }`}
              >
                {item}
              </button>
            ) : (
              <span key={item} aria-hidden className="w-5 text-center text-slate-500 select-none">…</span>
            )
          )}
          <button type="button" onClick={() => onPage(page + 1)} disabled={page >= totalPages} className={navButton}>
            ถัดไป <ChevronRight size={15} />
          </button>
        </nav>
      )}
    </div>
  );
}
