import { Bell, CheckCheck, ChevronDown, ChevronRight, Download, Layers, LogOut, Menu, X, Settings, Crown } from 'lucide-react';
import { useNavPendingTotal } from '../../lib/navPending';
import CommandSearch, { useCommandSearchHotkey } from './CommandSearch';
import { ReactNode, useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { useAppData } from '../../context/AppDataContext';
import { getAvatarColor } from '../../lib/avatarColor';
import { ACCOUNT_TYPE_LABELS } from '../../lib/permissions';
import LogoutConfirmModal from './LogoutConfirmModal';
import { BrandMark, Wordmark } from '../brand/Brand';
import { formatRelativeTimeTh } from '../../lib/datetime';
import { KIND_VISUAL, buildDetail, dayGroup, fileSize, fileTag, richParts } from '../../lib/notificationDetail';
import { useOpenNotification } from '../../lib/useOpenNotification';
import InstallAppButton from './InstallAppButton';

// Intl's 'short' weekday for th-TH falls back to the full name (e.g. "พุธ"), not the
// period-abbreviated form ("พ.") used elsewhere in the app, so it's mapped by hand here.
const THAI_WEEKDAY_SHORT = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];

function getThaiDateString() {
  const now = new Date();
  const weekday = THAI_WEEKDAY_SHORT[now.getDay()];
  const rest = new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'short', year: 'numeric' }).format(now);
  return `${weekday} ${rest}`;
}

const ROLE_MAX_CHARS = 13;

interface HeaderProps {
  title: ReactNode;
  subtitle?: ReactNode;
  // Optional orange tile in front of the title (calendar redesign).
  isMobileMenuOpen: boolean;
  /** Phones with the bottom bar (MobileTabBar) open the menu from its เมนู tab — no ☰ here then. */
  hasTabBar?: boolean;
  onToggleMobileMenu: () => void;
}

export default function Header({ title, subtitle, isMobileMenuOpen, onToggleMobileMenu, hasTabBar = false }: HeaderProps) {
  const pendingTotal = useNavPendingTotal();
  const { currentUser, notifications, unreadCount, handleLogout, handleMarkAllNotificationsRead, handleMarkNotificationRead, projects, projectTasks, employees, documents } = useAppData();
  const bellDetails = useMemo(
    () => [...notifications].sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, 30).map((n) => buildDetail(n, { projects, projectTasks, employees, documents })),
    [notifications, projects, projectTasks, employees, documents],
  );
  const navigate = useNavigate();
  const openNotification = useOpenNotification();
  const [showNotificationPane, setShowNotificationPane] = useState(false);
  const bellButtonRef = useRef<HTMLButtonElement>(null);
  const notificationPaneRef = useRef<HTMLDivElement>(null);

  // Outside click / Escape closes the bell panel. The bell button itself is excluded so its own
  // toggle click doesn't close-then-reopen the panel in the same press.
  useEffect(() => {
    if (!showNotificationPane) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (notificationPaneRef.current?.contains(target) || bellButtonRef.current?.contains(target)) return;
      setShowNotificationPane(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowNotificationPane(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showNotificationPane]);
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const openSearch = useCallback(() => setSearchOpen(true), []);
  useCommandSearchHotkey(openSearch);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);

  if (!currentUser) return null;

  const displayName = `คุณ${currentUser.nickname || currentUser.name}`;
  const displayRoleFull = currentUser.role;
  const displayRole = displayRoleFull.length > ROLE_MAX_CHARS
    ? `${displayRoleFull.slice(0, ROLE_MAX_CHARS)}...`
    : displayRoleFull;

  return (
    <header className="bg-transparent text-[#272220] h-16 sm:h-20 lg:h-auto px-4 sm:px-6 lg:px-8 flex items-center lg:items-start lg:pt-7 justify-between shrink-0 sticky top-0 z-40">
      <div className="flex items-center gap-2 sm:gap-3 min-w-0">
        <button
          onClick={onToggleMobileMenu}
          className={`relative p-1 hover:bg-blue-50 rounded-lg lg:hidden cursor-pointer shrink-0`}
          id="mobile-menu-toggle"
          aria-label={pendingTotal > 0 && !isMobileMenuOpen ? `เปิดเมนู · มีงานค้าง ${pendingTotal}` : isMobileMenuOpen ? 'ปิดเมนู' : 'เปิดเมนู'}
        >
          {isMobileMenuOpen ? <X size={24} /> : <Menu size={24} />}
          {/* red dot = something in the menu has a red count (ผู้ใช้ 2569-12-15) */}
          {pendingTotal > 0 && !isMobileMenuOpen && <span aria-hidden className="absolute top-0.5 right-0.5 w-2.5 h-2.5 rounded-full bg-[#E5484D] ring-2 ring-white" />}
        </button>

        <div className="flex items-center gap-2 sm:gap-3 min-w-0 lg:hidden">
          <BrandMark className="w-9 h-9 shrink-0" alt="SYNCZAG" />
          <Wordmark className="text-base truncate" />
        </div>

        {/* Page title as plain text (no icon tile) — user request 2569-11-23. */}
        <div className="hidden lg:block min-w-0">
          {title ? (
            <>
              <h1 className="text-[28px] font-bold text-[#272220] leading-tight truncate">{title}</h1>
              {subtitle && (
                <p className={`mt-0.5 text-[15px] font-normal text-[#6F6F6F] ${typeof subtitle === 'string' ? 'truncate' : ''}`}>
                  {subtitle}
                </p>
              )}
            </>
          ) : (
            subtitle && (
              <div className={`text-[28px] leading-tight ${typeof subtitle === 'string' ? 'truncate' : ''}`}>
                {subtitle}
              </div>
            )
          )}
        </div>
      </div>

      {/* Action icons & Notifications pane */}
      <div className="flex items-center gap-2 sm:gap-5 relative shrink-0 ml-auto">

        {/* ค้นหา: the box/icon in the header was removed (ผู้ใช้ขอ 3 ธ.ค. — it sat on every page) · Ctrl K still opens it. */}
        <CommandSearch open={searchOpen} onClose={() => setSearchOpen(false)} />

        {/* Current Date in Thai */}
        <div className="hidden lg:block text-right text-sm">
          <p className="font-normal text-[#272220] text-[16px]">{getThaiDateString()}</p>
        </div>

        <div className="hidden lg:block w-px h-8 bg-line-2" />

        {/* Unread count badge */}
        <button
          ref={bellButtonRef}
          onClick={() => { setShowNotificationPane(!showNotificationPane); setShowUserMenu(false); }}
          className="p-1.5 hover:bg-blue-50 rounded-xl relative cursor-pointer"
          id="btn-bell-toggle"
          aria-label={unreadCount > 0 ? `การแจ้งเตือน (ยังไม่อ่าน ${unreadCount} รายการ)` : 'การแจ้งเตือน'}
        >
          <Bell size={24} className="text-[#272220]" />
          {unreadCount > 0 && (
            <span className="absolute -top-1 -right-1 min-w-4.5 h-4.5 px-1 bg-[#F50C0C] text-[11px] font-bold text-white rounded-full flex items-center justify-center ring-2 ring-canvas">
              {unreadCount > 9 ? '9+' : unreadCount}
            </span>
          )}
        </button>

        {/* Current User & Logout */}
        <button
          onClick={() => { setShowUserMenu(!showUserMenu); setShowNotificationPane(false); }}
          aria-haspopup="menu"
          aria-expanded={showUserMenu}
          className={`flex items-center gap-2.5 cursor-pointer rounded-full border pl-1 pr-3 py-1 transition-colors ${showUserMenu ? 'border-slate-200 bg-white shadow-sm' : 'border-transparent hover:bg-white/70'}`}
          id="btn-user-menu"
        >
          {currentUser.avatar ? (
            <img
              src={currentUser.avatar}
              alt={currentUser.name}
              className="w-11 h-11 sm:w-12 sm:h-12 rounded-full object-cover"
            />
          ) : (
            <div
              className="w-11 h-11 sm:w-12 sm:h-12 rounded-full flex items-center justify-center text-white font-bold shrink-0"
              style={{ backgroundColor: getAvatarColor(currentUser.name) }}
            >
              {currentUser.name.trim().charAt(0).toUpperCase()}
            </div>
          )}
          <div className="hidden sm:block text-sm text-left">
            <p className="font-bold text-[#272220] text-[18px] whitespace-nowrap">{displayName}</p>
            <p className="text-[13px] text-[#6F6F6F] whitespace-nowrap">{displayRole}</p>
          </div>
          <ChevronDown
            size={20}
            className={`text-slate-500 hidden sm:block transition-transform duration-200 ${showUserMenu ? 'rotate-180' : ''}`}
          />
        </button>

        {/* User Dropdown Menu — profile header (avatar, name, role, แผนก) + การตั้งค่า / ออกจากระบบ rows. */}
        <AnimatePresence>
          {showUserMenu && (
            <motion.div
              role="menu"
              aria-label="เมนูผู้ใช้"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.16 }}
              className="absolute right-0 top-[4.25rem] w-80 max-w-[calc(100vw-2rem)] bg-white border border-slate-200 rounded-3xl shadow-[0_18px_40px_-14px_rgba(0,0,0,0.25)] overflow-hidden z-50"
            >
              <div className="flex items-center gap-4 px-5 py-5 bg-[#F8FAFC] border-b border-slate-200">
                {currentUser.avatar ? (
                  <img src={currentUser.avatar} alt="" className="w-16 h-16 rounded-full object-cover shrink-0" />
                ) : (
                  <div className="w-16 h-16 rounded-full flex items-center justify-center text-white text-2xl font-bold shrink-0" style={{ backgroundColor: getAvatarColor(currentUser.name) }}>
                    {currentUser.name.trim().charAt(0).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0">
                  <p className="text-xl font-bold text-[#272220] truncate leading-tight">{displayName}</p>
                  <p className="text-sm text-[#515151] truncate">{displayRoleFull}</p>
                  <div className="flex flex-wrap items-center gap-1.5 mt-2">
                    {currentUser.department && (
                      <span className="inline-flex items-center gap-1.5 max-w-full rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-[#334155]">
                        <Layers size={14} className="shrink-0" /><span className="truncate">{currentUser.department}</span>
                      </span>
                    )}
                    {currentUser.accountType !== 'employee' && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase px-2 py-1 rounded-full leading-none text-brand-ink bg-brand-soft">
                        <Crown size={9} className="fill-current" />
                        {ACCOUNT_TYPE_LABELS[currentUser.accountType]}
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <div className="px-2 py-1.5">
                {/* ติดตั้งแอป lives here on a computer (ผู้ใช้ 21 ธ.ค. 2569) — phones keep it in the menu drawer. */}
                <div className="hidden lg:block">
                  <InstallAppButton variant="menu" onDone={() => setShowUserMenu(false)} />
                </div>
                <button
                  role="menuitem"
                  onClick={() => { setShowUserMenu(false); navigate('/settings'); }}
                  className="w-full flex items-center gap-3.5 px-3 h-13 rounded-xl text-[15px] font-semibold text-[#272220] hover:bg-slate-50 cursor-pointer"
                  id="btn-settings"
                >
                  <Settings size={20} className="text-[#515151] shrink-0" />
                  <span className="flex-1 text-left">การตั้งค่า</span>
                  <ChevronRight size={18} className="text-slate-500" />
                </button>
                <div className="mx-3 border-t border-slate-100" />
                <button
                  role="menuitem"
                  onClick={() => { setShowUserMenu(false); setShowLogoutConfirm(true); }}
                  className="w-full flex items-center gap-3.5 px-3 h-13 rounded-xl text-[15px] font-semibold text-[#0041B8] hover:bg-[#F1F6FF] cursor-pointer"
                  id="btn-logout-header"
                >
                  <LogOut size={20} className="shrink-0" />
                  <span className="flex-1 text-left">ออกจากระบบ</span>
                  <ChevronRight size={18} className="text-slate-500" />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Notifications Dropdown Panel — grouped วันนี้ / เมื่อวาน / ก่อนหน้านี้; each row: unread dot, type
            icon, rich message (names in bold), attachments / quoted reason / due chip, time. A click marks
            it read and opens the reading page (/notifications/:id). */}
        <AnimatePresence>
          {showNotificationPane && (
            <motion.div
              ref={notificationPaneRef}
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18 }}
              className="absolute right-0 top-16 w-[400px] max-w-[calc(100vw-2rem)] bg-white border border-[#E6E7EA] rounded-[18px] shadow-[0_18px_40px_-14px_rgba(0,0,0,0.25)] z-50 overflow-hidden flex flex-col max-h-[min(560px,80vh)]"
            >
              <div className="shrink-0 flex items-center justify-between gap-3 px-4 py-3.5 border-b border-[#EDEEEF]">
                <h4 className="text-[17px] font-bold text-[#272220]">การแจ้งเตือน</h4>
                <button
                  type="button"
                  onClick={handleMarkAllNotificationsRead}
                  disabled={unreadCount === 0}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#334155] hover:text-[#272220] cursor-pointer disabled:text-[#6F6F6F] disabled:cursor-default"
                >
                  {unreadCount === 0 ? 'อ่านครบแล้ว' : <>อ่านทั้งหมด <CheckCheck size={14} /></>}
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto [scrollbar-width:thin]">
                {bellDetails.length === 0 ? (
                  <div className="flex flex-col items-center text-center px-6 py-10">
                    <div className="w-12 h-12 rounded-full bg-[#F4F4F5] flex items-center justify-center mb-3"><Bell size={20} className="text-[#6F6F6F]" /></div>
                    <p className="text-sm font-semibold text-[#272220]">ยังไม่มีการแจ้งเตือน</p>
                    <p className="text-xs text-[#6F6F6F] mt-1">งานที่ได้รับมอบหมาย ผลตรวจงาน และนัดประชุม จะแสดงที่นี่</p>
                  </div>
                ) : (['วันนี้', 'เมื่อวาน', 'ก่อนหน้านี้'] as const).map((group) => {
                  const rows = bellDetails.filter((d) => dayGroup(d.n.timestamp) === group);
                  if (!rows.length) return null;
                  return (
                    <div key={group}>
                      <p className="px-4 py-1.5 bg-[#F8FAFC] text-[11px] font-semibold text-[#515151]">{group}</p>
                      <ul className="divide-y divide-[#F1F2F4]">
                        {rows.map((d) => {
                          const v = KIND_VISUAL[d.kind];
                          const unread = !d.n.read;
                          return (
                            <li key={d.n.id}>
                              <button
                                type="button"
                                onClick={() => { setShowNotificationPane(false); openNotification(d.n); }}
                                className="relative w-full text-left flex items-start gap-3 pl-5 pr-4 py-3 cursor-pointer hover:bg-slate-50 transition-colors"
                              >
                                {unread && <span aria-label="ยังไม่อ่าน" className="absolute left-2 top-[22px] w-[7px] h-[7px] rounded-full bg-[#DC2626]" />}
                                <span className="w-[34px] h-[34px] rounded-[10px] flex items-center justify-center shrink-0" style={{ backgroundColor: v.bg, color: v.fg }}><v.Icon size={17} /></span>
                                <span className="flex-1 min-w-0">
                                  <span className={`block text-[13px] leading-snug line-clamp-2 ${unread ? 'text-[#272220]' : 'text-[#6F6F6F]'}`}>
                                    <span className="font-semibold">{d.n.title}</span>{' · '}
                                    {richParts(d.n.message).map((p, i) => p.bold ? <b key={i} className="font-semibold">{p.text}</b> : <span key={i}>{p.text}</span>)}
                                  </span>
                                  {d.files[0] && (() => {
                                    const tag = fileTag(d.files[0]);
                                    return (
                                      <span className="mt-1.5 flex items-center gap-2 rounded-xl border border-slate-200 px-2.5 py-1.5">
                                        <span className="px-1 rounded text-[9px] font-bold text-white shrink-0" style={{ backgroundColor: tag.color }}>{tag.label}</span>
                                        <span className="min-w-0 flex-1 truncate text-xs text-[#272220]">{d.files[0].name}</span>
                                        {fileSize(d.files[0].fileSize) && <span className="shrink-0 text-[11px] text-[#6F6F6F]">{fileSize(d.files[0].fileSize)}</span>}
                                        <Download size={13} className="shrink-0 text-slate-500" />
                                      </span>
                                    );
                                  })()}
                                  {d.quote && <span className="mt-1.5 block rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs text-[#515151] line-clamp-2">“{d.quote}”</span>}
                                  {!d.files[0] && !d.quote && (d.dueLabel || d.project) && (
                                    <span className="mt-1.5 inline-block max-w-full truncate rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-[#515151]">
                                      {[d.dueLabel, d.project && `โครงการ ${d.project.title}`].filter(Boolean).join(' · ')}
                                    </span>
                                  )}
                                  <span className="block text-[11px] text-[#6F6F6F] mt-1">{formatRelativeTimeTh(d.n.timestamp)}</span>
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  );
                })}
              </div>

              <button type="button" onClick={() => { setShowNotificationPane(false); navigate('/notifications'); }} className="shrink-0 h-11 border-t border-[#EDEEEF] text-[13px] font-medium text-[#6F6F6F] hover:text-[#272220] hover:bg-slate-50 inline-flex items-center justify-center gap-0.5 cursor-pointer">
                ดูการแจ้งเตือนทั้งหมด <ChevronRight size={15} />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

      </div>

      <LogoutConfirmModal
        open={showLogoutConfirm}
        onCancel={() => setShowLogoutConfirm(false)}
        onConfirm={() => { setShowLogoutConfirm(false); handleLogout(); }}
      />
    </header>
  );
}
