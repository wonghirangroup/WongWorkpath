import { useAppData } from '../../context/AppDataContext';
import { newsReasons } from '../../lib/taskNews';

// จุดแดงของงาน — "มีเรื่องใหม่ที่คุณยังไม่ได้เปิดดู" (อัปเดตงาน + แจ้งเตือนของงานนั้น). Opening the task clears it.
export function NewsDot({ taskId, className = '' }: { taskId: string; className?: string }) {
  const { taskNews } = useAppData();
  const why = newsReasons(taskNews[taskId]);
  if (!why.length) return null;
  return <span role="img" title={why.join(' · ')} aria-label={`มีเรื่องใหม่: ${why.join(', ')}`} className={`inline-block w-2 h-2 rounded-full bg-[#E5484D] shrink-0 ${className}`} />;
}

/** The red words under a task name — why it has a dot. */
export function NewsWhy({ taskId, className = '' }: { taskId: string; className?: string }) {
  const { taskNews } = useAppData();
  const why = newsReasons(taskNews[taskId]);
  if (!why.length) return null;
  return <span className={`text-[11.5px] font-semibold text-[#C4323A] ${className}`}>{why.join(' · ')}</span>;
}
