import { useNavigate } from 'react-router-dom';
import { useAppData } from '../context/AppDataContext';
import { Notification } from '../types';

// กดแจ้งเตือน (กระดิ่ง / หน้าของฉัน / กล่องแจ้งเตือน) = เปิดหน้ารายละเอียดของแจ้งเตือนก่อน แบบอีเมล — เหมือนปุ่มในการ์ด LINE
// (ผู้ใช้ 2569-12-08) · ปุ่มน้ำเงินในหน้านั้นค่อยพาไปงาน / นัด / โครงการ
export function useOpenNotification() {
  const navigate = useNavigate();
  const { handleMarkNotificationRead } = useAppData();
  return (n: Notification) => {
    if (!n.read) handleMarkNotificationRead(n.id);
    // มือถือ = เข้างาน / นัด / โครงการเลย เหมือนการ์ด LINE (ผู้ใช้ 11 ธ.ค. 2569) · หาไม่เจอ = อยู่หน้ารายละเอียดเดิม
    // จอคอม = หน้ารายละเอียดก่อนเหมือนเดิม
    const direct = typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches;
    navigate(`/notifications/${encodeURIComponent(n.id)}${direct ? '?go=1' : ''}`, { state: { dir: 'forward' } });
  };
}
