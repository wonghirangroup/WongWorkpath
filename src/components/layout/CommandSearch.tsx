import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { CornerDownLeft, Folder, ListChecks, Search, type LucideIcon } from 'lucide-react';
import { useAppData } from '../../context/AppDataContext';
import { canAccessNavItem } from '../../lib/permissions';
import { openTaskPopup } from '../../lib/taskPopup';
import { useTaskKeys } from '../../lib/useTaskKeys';
import { displayName } from '../projectBoard/CreateProjectModal';
import EmployeeAvatar from '../EmployeeAvatar';
import { NAV_ITEMS } from './Sidebar';

// ค้นหา (Ctrl K / ⌘K, mockup top bar): one box for menus, projects, tasks (by เลขงาน or title) and people.
// ↑ ↓ to move, Enter to open, Esc to close.

type Hit = { key: string; group: string; label: string; sub?: string; Icon?: LucideIcon; avatar?: { name: string; src?: string }; go: () => void };

export function useCommandSearchHotkey(open: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); open(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
}

export default function CommandSearch({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { currentUser, projects, projectTasks, employees, setTaskSelectedProjectId } = useAppData();
  const navigate = useNavigate();
  const keys = useTaskKeys();
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => { if (open) { setQ(''); setAt(0); } }, [open]);

  const hits = useMemo<Hit[]>(() => {
    if (!currentUser) return [];
    const t = q.trim().toLowerCase();
    const has = (...s: (string | undefined | null)[]) => !t || s.some((x) => x?.toLowerCase().includes(t));
    const done = (fn: () => void) => () => { onClose(); fn(); };
    const menus: Hit[] = NAV_ITEMS.filter((n) => canAccessNavItem(currentUser, n.id) && has(n.label))
      .map((n) => ({ key: 'm' + n.id, group: 'เมนู', label: n.label, Icon: n.icon, go: done(() => navigate(`/${n.id}`)) }));
    if (!t) return menus;
    const proj: Hit[] = projects.filter((p) => has(p.title, p.code)).slice(0, 5)
      .map((p) => ({ key: 'p' + p.id, group: 'โครงการ', label: p.title, sub: p.code ?? undefined, Icon: Folder, go: done(() => { setTaskSelectedProjectId(p.id); navigate('/tasks'); }) }));
    const tasks: Hit[] = projectTasks.filter((x) => has(x.title, keys.get(x.id))).slice(0, 6)
      .map((x) => ({ key: 't' + x.id, group: 'งาน', label: x.title, sub: [keys.get(x.id), projects.find((p) => p.id === x.projectId)?.title].filter(Boolean).join(' · '), Icon: ListChecks, go: done(() => openTaskPopup(x.id)) }));
    const people: Hit[] = employees.filter((e) => has(e.name, e.nickname, e.role)).slice(0, 5)
      .map((e) => ({ key: 'e' + e.id, group: 'คน', label: displayName(e), sub: e.role, avatar: { name: e.name, src: e.avatar }, go: done(() => navigate('/employees')) }));
    return [...menus, ...proj, ...tasks, ...people];
  }, [q, currentUser, projects, projectTasks, employees, keys]);

  useEffect(() => { setAt(0); }, [q]);
  useEffect(() => { listRef.current?.querySelector<HTMLElement>(`[data-i="${at}"]`)?.scrollIntoView({ block: 'nearest' }); }, [at]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setAt((i) => Math.min(hits.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => Math.max(0, i - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); hits[at]?.go(); }
  };

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[70] flex items-start justify-center px-4 pt-[12vh]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
          <div className="absolute inset-0 bg-[rgba(15,19,26,.42)]" onClick={onClose} />
          <motion.div role="dialog" aria-modal="true" aria-label="ค้นหา" initial={{ y: -8, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -6, opacity: 0 }} transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="relative w-full max-w-xl bg-white rounded-2xl shadow-2xl overflow-hidden">
            <div className="flex items-center gap-2.5 px-4 border-b border-line">
              <Search size={18} className="text-ink-3 shrink-0" />
              <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey}
                placeholder="ค้นหางาน โครงการ คน หรือเมนู" aria-label="ค้นหา" role="combobox" aria-expanded aria-controls="cmd-list" aria-activedescendant={hits[at] ? `cmd-${hits[at].key}` : undefined}
                className="flex-1 h-14 text-[15px] text-ink placeholder:text-[#767676] focus:outline-none bg-transparent" />
              <kbd className="text-[11px] text-ink-3 border border-line-2 rounded-md px-1.5 py-0.5">Esc</kbd>
            </div>
            <ul id="cmd-list" ref={listRef} role="listbox" className="max-h-[56vh] overflow-y-auto p-1.5">
              {hits.length === 0 && <li className="px-3 py-8 text-center text-[13px] text-ink-3">ไม่พบ “{q}”</li>}
              {hits.map((h, i) => (
                <li key={h.key} role="presentation">
                  {(i === 0 || hits[i - 1].group !== h.group) && <p className="px-3 pt-2.5 pb-1 text-[11.5px] font-semibold text-ink-3">{h.group}</p>}
                  <button type="button" id={`cmd-${h.key}`} role="option" aria-selected={i === at} data-i={i} onMouseMove={() => setAt(i)} onClick={h.go}
                    className={`w-full flex items-center gap-3 h-11 px-3 rounded-[10px] text-left cursor-pointer ${i === at ? 'bg-brand-soft' : ''}`}>
                    {h.avatar ? (h.avatar.src ? <img src={h.avatar.src} alt="" className="w-6 h-6 rounded-full object-cover shrink-0" /> : <EmployeeAvatar name={h.avatar.name} sizePx={24} />)
                      : h.Icon && <h.Icon size={17} className={i === at ? 'text-brand-ink shrink-0' : 'text-ink-3 shrink-0'} />}
                    <span className="min-w-0 flex-1 truncate text-[13.5px] text-ink">{h.label}{h.sub && <small className="ml-2 text-[12px] text-ink-3">{h.sub}</small>}</span>
                    {i === at && <CornerDownLeft size={14} className="text-ink-3 shrink-0" />}
                  </button>
                </li>
              ))}
            </ul>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
