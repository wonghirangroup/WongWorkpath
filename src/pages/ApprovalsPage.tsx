import { useSyncExternalStore } from 'react';
import ApprovalQueue from '../components/approvals/ApprovalQueue';
import ChangeRequestQueue from '../components/approvals/ChangeRequestQueue';
import { getDecisions, subscribeDecisions } from '../lib/approvalQueue';
import { CARD, CARD_H, CARD_TITLE, PILL, TONE } from '../components/ui/wp';

// รออนุมัติ (executive) — mockup: the queue, then "ตัดสินใจแล้ววันนี้" (only once something was decided), then edit/delete requests.
export default function ApprovalsPage() {
  const decisions = useSyncExternalStore(subscribeDecisions, getDecisions);
  return (
    <div className="space-y-3.5">
      <ApprovalQueue />
      {decisions.length > 0 && <section className={CARD}>
        <div className={CARD_H}><h2 className={CARD_TITLE}>ตัดสินใจแล้ววันนี้</h2><span className="text-[12px] text-ink-3 tabular-nums">{decisions.length} รายการ</span></div>
        <div className="px-[18px] pb-3">
          {decisions.map((d, i) => (
            <div key={i} className="grid grid-cols-[4px_minmax(0,1fr)_auto] gap-3 items-center py-[11px] border-t border-line first:border-t-0">
              <span className="self-stretch rounded-[3px]" style={{ backgroundColor: d.ok ? TONE.done.fg : TONE.revise.fg }} />
              <span className="min-w-0">
                <b className="block text-[13.5px] font-semibold text-ink truncate">{d.title}</b>
                <small className="block text-[12px] text-ink-3 truncate">{d.ok ? 'อนุมัติแล้ว' : `ส่งกลับแก้ไข: ${d.reason ?? ''}`} · {d.at}</small>
              </span>
              <span className={PILL} style={{ backgroundColor: d.ok ? TONE.done.bg : TONE.revise.bg, color: d.ok ? TONE.done.fg : TONE.revise.fg }}>{d.ok ? 'อนุมัติ' : 'ส่งกลับ'}</span>
            </div>
          ))}
        </div>
      </section>}
      <ChangeRequestQueue />
    </div>
  );
}
