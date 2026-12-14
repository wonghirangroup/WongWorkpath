import type { ConfirmOptions } from '../components/ConfirmDialog';

// ยืนยันก่อนทุกขั้นตอนของงาน (ผู้ใช้ 11 ธ.ค. 2569: กดตรวจผ่านเผลอ ๆ ผ่านเลย) — every step button on the site asks
// once before it acts. One wording per action, so the same step reads the same everywhere.
// (ส่งกลับ / ไม่อนุมัติ already have their own reason box + "ยืนยัน…" button, so they aren't asked twice.)
export type ConfirmedStep =
  | 'submit' | 'pass' | 'pass_to_exec' | 'approve' | 'start' | 'close_self' | 'reopen_self' | 'accept' | 'withdraw'
  | 'ack' | 'ack_undo' | 'ack_rerequest' | 'exec_ok' | 'exec_rerequest' | 'flag' | 'unflag';

const TEXT: Record<ConfirmedStep, { title: string; label: string; message: (name: string) => string }> = {
  submit: { title: 'ส่งงานนี้?', label: 'ส่งงาน', message: (n) => `"${n}" จะถูกส่งให้ผู้ตรวจ` },
  pass: { title: 'ตรวจผ่านงานนี้?', label: 'ตรวจผ่าน', message: (n) => `"${n}" จะเปลี่ยนเป็นเสร็จแล้ว และแจ้งคนทำ` },
  pass_to_exec: { title: 'ตรวจผ่านงานนี้?', label: 'ตรวจผ่าน', message: (n) => `"${n}" จะถูกส่งต่อให้ผู้บริหารอนุมัติ` },
  approve: { title: 'อนุมัติงานนี้?', label: 'อนุมัติ', message: (n) => `"${n}" จะเปลี่ยนเป็นเสร็จแล้ว และแจ้งคนทำ` },
  start: { title: 'เริ่มทำงานนี้?', label: 'เริ่มทำงาน', message: (n) => `"${n}" จะเปลี่ยนเป็นกำลังทำ และเริ่มนับเวลาทำงาน` },
  close_self: { title: 'ปิดงานนี้ว่าเสร็จแล้ว?', label: 'เสร็จแล้ว', message: (n) => `"${n}" จะเปลี่ยนเป็นเสร็จแล้ว` },
  reopen_self: { title: 'กลับมาทำงานนี้ต่อ?', label: 'ทำต่อ', message: (n) => `"${n}" จะกลับเป็นกำลังทำ` },
  accept: { title: 'รับงานนี้?', label: 'รับงาน', message: (n) => `ผู้บริหารจะได้รับแจ้งว่าคุณรับ "${n}" แล้ว` },
  withdraw: { title: 'ดึงงานคืนไปแก้ไข?', label: 'ดึงงานคืน', message: (n) => `"${n}" จะกลับเป็นกำลังทำ ผู้ตรวจจะได้รับแจ้ง แล้วส่งใหม่ได้` },
  ack: { title: 'รับทราบงานนี้?', label: 'รับทราบ', message: (n) => `"${n}" · คนสร้างงานจะได้รับแจ้ง` },
  ack_undo: { title: 'ยกเลิกรับทราบ?', label: 'ยกเลิกรับทราบ', message: (n) => `"${n}" จะกลับไปรอคุณรับทราบ` },
  ack_rerequest: { title: 'ขอรับทราบอีกครั้ง?', label: 'ขออีกครั้ง', message: (n) => `"${n}" จะถูกส่งให้พิจารณาใหม่` },
  exec_ok: { title: 'อนุมัติให้เริ่มงานนี้?', label: 'อนุมัติ', message: (n) => `"${n}" · คนทำเริ่มงานได้ทันที` },
  exec_rerequest: { title: 'ขออนุมัติอีกครั้ง?', label: 'ขออีกครั้ง', message: (n) => `"${n}" จะถูกส่งให้ผู้บริหารพิจารณาใหม่` },
  flag: { title: 'ตั้งเป็นงานสำคัญ?', label: 'ตั้งเป็นงานสำคัญ', message: (n) => `"${n}" · หลังผู้ตรวจผ่านแล้วจะต้องให้ผู้บริหารอนุมัติอีกขั้น` },
  unflag: { title: 'เอาออกจากงานสำคัญ?', label: 'เอาออก', message: (n) => `"${n}" · ผู้ตรวจผ่านแล้วงานจะเสร็จเลย ไม่ต้องรอผู้บริหาร` },
};

export function stepConfirm(step: ConfirmedStep, taskTitle: string): ConfirmOptions {
  const t = TEXT[step];
  return { title: t.title, message: t.message(taskTitle), confirmLabel: t.label };
}
