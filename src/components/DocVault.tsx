import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { TabFade } from './Motion';
import { useNavigate } from 'react-router-dom';
import { LinkedDoc } from '../types';
import { nowTimestamp } from '../lib/datetime';
import { getDepartmentTagClass } from '../lib/departmentColors';
import { BTN, BTN_PRI, BTN_SM, CARD, LINK } from './ui/wp';
import { useAppData } from '../context/AppDataContext';
import { ProjectRow, ProjectTaskItem } from './projectBoard/types';
import {
  ChevronLeft, ChevronRight, Plus,
  Copy,
  ExternalLink,
  Link2,
  Check,
  Folder,
  FolderPlus,
  Upload,
  File as FileIcon,
  FileText,
  FileSpreadsheet,
  Image as ImageIcon,
  Monitor,
  Archive,
  ZoomIn,
  ZoomOut,
  Printer,
  Download,
  ChevronDown,
  
  
  MoreHorizontal,
  Trash2,
  CheckSquare,
  X,
  Search,
  HardDrive,
  
  User as UserIcon,
  Users,
  Briefcase
} from 'lucide-react';
import PageFooter from './PageFooter';
import EmployeeAvatar from './EmployeeAvatar';
import { formatThaiDateTimeShort } from '../lib/datetime';

type DriveTab = 'all' | 'mine' | 'shared' | 'project';
const FOLDERS_PER_GROUP = 8;
const DRIVE_TABS: { value: DriveTab; label: string; icon: typeof HardDrive }[] = [
  { value: 'all', label: 'ทั้งหมด', icon: HardDrive },
  { value: 'mine', label: 'ของฉัน', icon: UserIcon },
  { value: 'shared', label: 'แชร์กับฉัน', icon: Users },
  { value: 'project', label: 'ตามโครงการ', icon: Briefcase },
];
const FILES_PAGE_SIZE = 5;
import Dropdown from './Dropdown';
import { useEscapeToClose } from '../lib/useEscapeToClose';
import { useConfirm } from '../context/ConfirmContext';
import firstCreateDocIcon from '../../images/frist create doc icon.png';
import editIcon from '../../images/icon menu/edit.png';
import deleteIcon from '../../images/icon menu/delete.png';
import Tooltip from './Tooltip';

interface DocVaultProps {
  documents: LinkedDoc[];
  currentUserId: string;
  currentUserName: string;
  onAddDocument: (doc: Omit<LinkedDoc, 'id'>) => Promise<LinkedDoc>;
  onEditDocument: (docId: string, updates: { name: string; url?: string; scope: LinkedDoc['scope']; projectId?: string }) => Promise<void>;
  onDeleteDocument: (docId: string) => Promise<void>;
  onMoveDocument: (docId: string, newParentId: string) => Promise<void>;
  // Lifted to AppDataContext (not local state) so AppLayout can render the current folder as a
  // breadcrumb title in the shared Header, and navigate it from there too.
  currentFolderId: string | null;
  setCurrentFolderId: (id: string | null) => void;
  initialSelectedDocId?: string;
}

const SORT_OPTIONS: { value: 'latest' | 'oldest' | 'az'; label: string }[] = [
  { value: 'latest', label: 'ล่าสุด' },
  { value: 'oldest', label: 'เก่าสุด' },
  { value: 'az', label: 'ชื่อ A-Z' }
];

// Reuses the department-tag hash palette for a project's own tag — it colors any string
// consistently and distinctly, department name or project title alike.
const getProjectTagClass = (projectTitle?: string) => (projectTitle ? getDepartmentTagClass(projectTitle) : 'text-[#0066FF] bg-[#E8F1FF]');

// A folder/file/link's project (and, if it's specifically a task's own folder or lives inside
// one, its task) is never stored directly on most docs — it's derived by walking up the
// parentId chain until either a task-tagged folder (LinkedDoc.taskId, set only by AddTaskModal's
// "create folder" checkbox) or a project's own root folder (ProjectRow.docFolderId) turns up.
// This is what lets a plain file dropped inside a project's Drive folder inherit the same tag
// without ever having to write anything onto that file itself.
interface DocOwnership {
  project: ProjectRow;
  task?: ProjectTaskItem;
}

function resolveDocOwnership(
  doc: LinkedDoc,
  docsById: Map<string, LinkedDoc>,
  projectByFolderId: Map<string, ProjectRow>,
  projectById: Map<string, ProjectRow>,
  taskById: Map<string, ProjectTaskItem>
): DocOwnership | null {
  let current: LinkedDoc | undefined = doc;
  let task: ProjectTaskItem | undefined;
  const visited = new Set<string>();
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    if (!task && current.taskId) task = taskById.get(current.taskId);
    const project = projectByFolderId.get(current.id);
    if (project) return { project, task };
    current = current.parentId ? docsById.get(current.parentId) : undefined;
  }
  if (task) {
    const project = projectById.get(task.projectId);
    if (project) return { project, task };
  }
  return null;
}

// 3MB raw-file cap — base64 inflates ~33% on top of that, and everything shares one
// browser-wide localStorage budget (~5-10MB) with tasks/credentials/audit logs etc.
export const MAX_FILE_BYTES = 3 * 1024 * 1024;

export function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// Same silent auto-rename convention as CredentialVault's getUniqueLabel (and the project
// module's getUniqueTitle) — a collision within the same folder never blocks the save, it just
// gets a numeric suffix appended and the user is told so.
function getUniqueDocName(desiredName: string, existingNames: string[]): string {
  const trimmed = desiredName.trim();
  if (!trimmed) return trimmed;
  const lowerExisting = existingNames.map((n) => n.trim().toLowerCase());
  if (!lowerExisting.includes(trimmed.toLowerCase())) return trimmed;
  let suffix = 2;
  while (lowerExisting.includes(`${trimmed}${suffix}`.toLowerCase())) suffix++;
  return `${trimmed}${suffix}`;
}

// Suggests a starting name from a pasted URL so the field isn't blank — still editable.
export function suggestLinkName(url: string): string {
  try {
    const { hostname, pathname } = new URL(url);
    if (hostname.includes('docs.google.com') && pathname.includes('/spreadsheets')) return 'ชีตข้อมูล Google Sheets';
    if (hostname.includes('docs.google.com') && pathname.includes('/presentation')) return 'งานนำเสนอ Google Slides';
    if (hostname.includes('docs.google.com') && pathname.includes('/document')) return 'เอกสาร Google Docs';
    if (hostname.includes('figma.com')) return 'ไฟล์ Figma';
    return hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function readFileAsDataUrl(file: globalThis.File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

// Formats "2026-06-22 11:15" as the Thai short date "22/6/2569" (Buddhist Era year)
// Per-card "..." menu — portals to document.body (positioned from the trigger button's own rect)
// so it floats above the page instead of getting clipped by the table's horizontal-scroll wrapper.
// Each action is only rendered when its handler is supplied, so folder/file/link cards each show
// only the actions that make sense for that kind.
function DocCardMenu({ onOpenFolder, onEdit, onOpenFile, onOpenLink, onCopyLink, onDelete, copied }: {
  onOpenFolder?: () => void;
  onEdit?: () => void;
  onOpenFile?: () => void;
  onOpenLink?: () => void;
  onCopyLink?: () => void;
  onDelete: () => void;
  copied?: boolean;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; right: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (buttonRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setIsOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);

  const openMenu = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) setMenuPos({ top: rect.bottom + 8, right: window.innerWidth - rect.right });
    setIsOpen(true);
  };

  return (
    <div className="relative" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <Tooltip content="ตัวเลือกเพิ่มเติม">
        <button
          ref={buttonRef}
          onClick={() => (isOpen ? setIsOpen(false) : openMenu())}
          className="p-1.5 rounded-lg hover:bg-slate-50 cursor-pointer"
          aria-label="ตัวเลือกเพิ่มเติม"
        >
          <MoreHorizontal size={18} className="text-slate-500" />
        </button>
      </Tooltip>
      {createPortal(
        <AnimatePresence>
          {isOpen && menuPos && (
            <motion.div
              ref={menuRef}
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.15 }}
              style={{ position: 'fixed', top: menuPos.top, right: menuPos.right }}
              className="w-48 bg-white border border-slate-200 rounded-xl shadow-lg py-1 z-50"
            >
              {onOpenFolder && (
                <button
                  onClick={() => { setIsOpen(false); onOpenFolder(); }}
                  className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <Folder size={15} /> เปิดโฟลเดอร์
                </button>
              )}
              {onEdit && (
                <button
                  onClick={() => { setIsOpen(false); onEdit(); }}
                  className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <img src={editIcon} alt="" className="w-4 h-4" /> แก้ไข
                </button>
              )}
              {onOpenFile && (
                <button
                  onClick={() => { setIsOpen(false); onOpenFile(); }}
                  className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <ExternalLink size={15} /> เปิด/ดาวน์โหลด
                </button>
              )}
              {onOpenLink && (
                <button
                  onClick={() => { setIsOpen(false); onOpenLink(); }}
                  className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <ExternalLink size={15} /> เปิดลิงก์
                </button>
              )}
              {onCopyLink && (
                <button
                  onClick={() => { setIsOpen(false); onCopyLink(); }}
                  className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  {copied ? <Check size={15} className="text-emerald-600" /> : <Copy size={15} />} คัดลอกลิงก์
                </button>
              )}
              <div className="my-1 border-t border-slate-100" />
              <button
                onClick={() => { setIsOpen(false); onDelete(); }}
                className="w-full flex items-center gap-2 px-3 py-2 text-sm text-red-600 hover:bg-red-50 cursor-pointer"
              >
                <img src={deleteIcon} alt="" className="w-4 h-4" /> ลบ
              </button>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </div>
  );
}

export function getFileExtension(name: string): string {
  const match = name.match(/\.([a-zA-Z0-9]+)$/);
  return match ? match[1].toLowerCase() : '';
}

// Small icon + accent color per item, shared by grid cards and list rows — for files, matches
// the actual extension/mime type (PDF, image, Word, Excel, ...) rather than one generic icon,
// so the card gives a real hint of what's inside before you open it. Exported (and typed against
// just the fields it reads, not the full LinkedDoc) so SubmitTaskModal/ReviewTaskModal's compact
// attachment cards can reuse the exact same icon logic — including for a picked-but-not-yet-
// uploaded browser File, adapted to this minimal shape rather than a real LinkedDoc.
export function getItemVisual(doc: Pick<LinkedDoc, 'kind' | 'name'> & Partial<Pick<LinkedDoc, 'fileMimeType'>>) {
  if (doc.kind === 'folder') return { Icon: Folder, color: 'text-[#0066FF]', fill: true, isPdf: false, isImage: false };
  if (doc.kind === 'link') return { Icon: Link2, color: 'text-emerald-600', fill: false, isPdf: false, isImage: false };

  const mime = doc.fileMimeType || '';
  const ext = getFileExtension(doc.name);
  const isPdf = mime === 'application/pdf' || ext === 'pdf';
  const isImage = mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(ext);
  const isWord = mime.includes('word') || ['doc', 'docx'].includes(ext);
  const isExcel = mime.includes('sheet') || mime.includes('excel') || ['xls', 'xlsx', 'csv'].includes(ext);
  const isPpt = mime.includes('presentation') || ['ppt', 'pptx'].includes(ext);
  const isArchive = mime.includes('zip') || mime.includes('compressed') || ['zip', 'rar', '7z'].includes(ext);

  if (isPdf) return { Icon: FileText, color: 'text-red-500', fill: false, isPdf: true, isImage: false };
  if (isImage) return { Icon: ImageIcon, color: 'text-purple-500', fill: false, isPdf: false, isImage: true };
  if (isWord) return { Icon: FileText, color: 'text-blue-600', fill: false, isPdf: false, isImage: false };
  if (isExcel) return { Icon: FileSpreadsheet, color: 'text-emerald-600', fill: false, isPdf: false, isImage: false };
  if (isPpt) return { Icon: Monitor, color: 'text-orange-500', fill: false, isPdf: false, isImage: false };
  if (isArchive) return { Icon: Archive, color: 'text-amber-600', fill: false, isPdf: false, isImage: false };
  return { Icon: FileIcon, color: 'text-blue-500', fill: false, isPdf: false, isImage: false };
}

export default function DocVault({
  documents,
  currentUserId,
  currentUserName,
  onAddDocument,
  onEditDocument,
  onDeleteDocument,
  onMoveDocument,
  currentFolderId,
  setCurrentFolderId,
  initialSelectedDocId
}: DocVaultProps) {
  const { projects, projectTasks, setTaskSelectedProjectId, employees } = useAppData();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const goToProject = (projectId: string) => {
    setTaskSelectedProjectId(projectId);
    navigate('/tasks');
  };

  const docsById = useMemo(() => new Map(documents.map((d) => [d.id, d])), [documents]);
  const projectByFolderId = useMemo(
    () => new Map(projects.filter((p) => p.docFolderId).map((p) => [p.docFolderId as string, p])),
    [projects]
  );
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const taskById = useMemo(() => new Map(projectTasks.map((t) => [t.id, t])), [projectTasks]);
  const getOwnership = (doc: LinkedDoc) => resolveDocOwnership(doc, docsById, projectByFolderId, projectById, taskById);

  // The scope='โครงการ' tag already names the project for anything explicitly tagged that way —
  // showing the exact same project name again via this folder-derived ownership line right
  // underneath it (as happens for a project's own root Drive folder, which is both explicitly
  // tagged AND resolves to itself) is pure duplication. Only worth showing when it says something
  // the tag doesn't already: which task specifically owns it, or a different project (e.g. an
  // item nested inside a project's folder despite carrying its own separate/no tag).

  const [searchTerm, setSearchTerm] = useState('');
  const [folderGroupOpen, setFolderGroupOpen] = useState<Record<string, boolean>>({});
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [driveTab, setDriveTab] = useState<DriveTab>('all');
  // Single click on a folder card selects it (files card + right panel follow); double click opens it.
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [filesPage, setFilesPage] = useState(1);
  useEffect(() => { setSelectedFolderId(null); setFilesPage(1); }, [currentFolderId]);
  const [sortBy, setSortBy] = useState<'latest' | 'oldest' | 'az'>('latest');
  const [isSortOpen, setIsSortOpen] = useState(false);
  const sortRef = useRef<HTMLDivElement>(null);

  const goToFolder = (folderId: string | null) => {
    setCurrentFolderId(folderId);
    setSearchTerm('');
    setSelectionModeOn(false);
    setSelectedIds(new Set());
  };

  // Multi-select — a dedicated "เลือกหลายรายการ" toggle turns on selection mode (checkboxes appear
  // on every item, not just on hover), letting several items be deleted together instead of one at
  // a time. Both turn off/clear whenever the folder changes (see goToFolder above) so a selection
  // never silently carries over into a different folder's contents.
  const [selectionModeOn, setSelectionModeOn] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const toggleSelected = (id: string) =>
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const exitSelectionMode = () => {
    setSelectionModeOn(false);
    setSelectedIds(new Set());
  };

  // Drag-and-drop: any item can be dragged onto a folder card/row to move it inside that folder.
  // dragOverFolderId only drives the drop-target highlight; the actual cycle/no-op guard lives
  // in AppDataContext's handleMoveDocument.
  const [draggedDocId, setDraggedDocId] = useState<string | null>(null);
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);

  const handleDragStart = (e: React.DragEvent, doc: LinkedDoc) => {
    setDraggedDocId(doc.id);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', doc.id);
  };

  const handleDragEnd = () => {
    setDraggedDocId(null);
    setDragOverFolderId(null);
  };

  const isValidDropTarget = (folder: LinkedDoc) =>
    folder.kind === 'folder' && !!draggedDocId && draggedDocId !== folder.id;

  const handleFolderDragOver = (e: React.DragEvent, folder: LinkedDoc) => {
    const isOsFileDrag = e.dataTransfer.types.includes('Files');
    if (!isOsFileDrag && !isValidDropTarget(folder)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = isOsFileDrag ? 'copy' : 'move';
    setDragOverFolderId(folder.id);
  };

  const handleFolderDragLeave = (folder: LinkedDoc) => {
    setDragOverFolderId((prev) => (prev === folder.id ? null : prev));
  };

  const handleFolderDrop = async (e: React.DragEvent, folder: LinkedDoc) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverFolderId(null);
    if (e.dataTransfer.types.includes('Files') && e.dataTransfer.files.length > 0) {
      uploadFilesToFolder(Array.from(e.dataTransfer.files), folder.id);
      return;
    }
    if (draggedDocId && isValidDropTarget(folder)) {
      const movingId = draggedDocId;
      const movedDoc = documents.find((d) => d.id === movingId);
      // Moving a document changes where it lives, so a drop asks first (the drag state is cleared
      // up front so the row stops looking "held" while the popup is open).
      setDraggedDocId(null);
      const confirmed = await confirm({
        title: 'ยืนยันการย้าย?',
        message: movedDoc ? `ย้าย "${movedDoc.name}" ไปที่ "${folder.name}"` : `ย้ายรายการไปที่ "${folder.name}"`,
        confirmLabel: 'ย้าย',
      });
      if (!confirmed) return;
      onMoveDocument(movingId, folder.id);
      // Every other mutation in this file confirms itself with a toast — a drag-drop move stayed
      // silent, which read as "did that actually work?" since nothing else visibly changes at the
      // drop target (the item just vanishes from view into the folder).
      showActionToast(movedDoc ? `ย้าย "${movedDoc.name}" ไปที่ "${folder.name}" แล้ว` : 'ย้ายรายการสำเร็จแล้ว');
    }
    setDraggedDocId(null);
  };

  // Native OS drag-and-drop (files dragged in from Windows File Explorer etc.) — separate from
  // the internal item-move drag above, distinguished via dataTransfer.types including 'Files'.
  // A dragenter/dragleave counter is needed (not a plain boolean) since those events fire on
  // every child element the cursor crosses, not just the wrapper itself.
  const [isFileDragActive, setIsFileDragActive] = useState(false);
  const [dropUploadError, setDropUploadError] = useState('');
  const fileDragCounter = useRef(0);

  const uploadFilesToFolder = async (files: globalThis.File[], targetFolderId: string | null) => {
    const oversized: string[] = [];
    const valid = files.filter((file) => {
      if (file.size > MAX_FILE_BYTES) {
        oversized.push(file.name);
        return false;
      }
      return true;
    });

    // Dropped files inherit the target folder's scope/project, same as files added through the
    // create modal — the folder already establishes "this is a project/personal space".
    const targetFolder = documents.find(d => d.id === targetFolderId);
    const scope: LinkedDoc['scope'] = targetFolderId ? (targetFolder?.scope ?? 'ส่วนตัว') : 'ส่วนตัว';
    const projectId = targetFolderId ? targetFolder?.projectId : undefined;
    if (targetFolderId === currentFolderId) {
    }

    for (let i = 0; i < valid.length; i++) {
      const file = valid[i];
      const dataUrl = await readFileAsDataUrl(file);
      const date = nowStamp();
      const newDoc: Omit<LinkedDoc, 'id'> = {
        name: file.name.replace(/\.[^.]+$/, '') || file.name,
        kind: 'file',
        parentId: targetFolderId,
        fileDataUrl: dataUrl,
        fileMimeType: file.type || 'application/octet-stream',
        fileSize: file.size,
        scope,
        projectId,
        creatorEmployeeId: currentUserId,
        version: 1,
        lastUpdated: date,
        updatedBy: currentUserName,
        history: [{ version: 1, updatedBy: currentUserName, date, note: 'อัปโหลดไฟล์ครั้งแรก' }]
      };
      onAddDocument(newDoc);
    }

    if (oversized.length > 0) {
      setDropUploadError(`ไฟล์ใหญ่เกิน ${formatFileSize(MAX_FILE_BYTES)} ถูกข้าม: ${oversized.join(', ')}`);
      setTimeout(() => setDropUploadError(''), 5000);
    } else if (valid.length > 0) {
      showActionToast('บันทึกรายการสำเร็จแล้ว');
    }
  };

  const handleWorkspaceDragEnter = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    fileDragCounter.current += 1;
    setIsFileDragActive(true);
  };

  const handleWorkspaceDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleWorkspaceDragLeave = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    fileDragCounter.current = Math.max(0, fileDragCounter.current - 1);
    if (fileDragCounter.current === 0) setIsFileDragActive(false);
  };

  const handleWorkspaceDrop = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    fileDragCounter.current = 0;
    setIsFileDragActive(false);
    if (e.dataTransfer.files.length > 0) uploadFilesToFolder(Array.from(e.dataTransfer.files), currentFolderId);
  };

  // Quick state to notify link copy
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Click-to-mark a single card/row (purely visual — a persistent "hover-look" pin, not a
  // multi-select). Clicking a marked card/row again, or any interactive control inside one,
  // doesn't unmark it — only clicking outside every card/row does, via data-markable-id below.
  const [markedDocId, setMarkedDocId] = useState<string | null>(null);
  useEffect(() => {
    if (!markedDocId) return;
    const handleClickOutside = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest('[data-markable-id]')) return;
      setMarkedDocId(null);
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [markedDocId]);

  // "+ เพิ่มใหม่" split button — choosing an option opens the matching lightweight form below the toolbar
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [addMode, setAddMode] = useState<'folder' | 'file' | 'link' | null>(null);
  const addMenuRef = useRef<HTMLDivElement>(null);

  // Right-click on blank canvas (Google-Drive-style) — a second, independent entry point to the
  // same create options. Kept entirely separate from addMenuOpen/addMenuRef above: this one is
  // positioned at the cursor, not anchored to the "+ สร้าง / อัปโหลด" button.
  const [bgContextMenu, setBgContextMenu] = useState<{ x: number; y: number } | null>(null);
  const bgContextMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!bgContextMenu) return;
    const close = (e: MouseEvent) => {
      if (bgContextMenuRef.current?.contains(e.target as Node)) return;
      setBgContextMenu(null);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [bgContextMenu]);

  const openBgContextMenu = (e: React.MouseEvent) => {
    if (e.target !== e.currentTarget) return;
    e.preventDefault();
    const MENU_W = 192; // w-48
    const MENU_H = 124; // 3 options + padding
    const x = Math.min(e.clientX, window.innerWidth - MENU_W - 8);
    const y = Math.min(e.clientY, window.innerHeight - MENU_H - 8);
    setBgContextMenu({ x, y });
  };

  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newScope, setNewScope] = useState<LinkedDoc['scope']>('ส่วนตัว');
  const [newProjectId, setNewProjectId] = useState<string>('');
  const [nameTouched, setNameTouched] = useState(false);
  const [createRenameNotice, setCreateRenameNotice] = useState('');
  const [editRenameNotice, setEditRenameNotice] = useState('');

  // Duplicate names are only disallowed among siblings in the same folder — the same name in a
  // different folder is fine, same as a real filesystem.
  const siblingNames = documents.filter((d) => d.parentId === currentFolderId).map((d) => d.name);
  const handleNameBlur = () => {
    const unique = getUniqueDocName(newName, siblingNames);
    if (unique && unique !== newName.trim()) {
      setNewName(unique);
      setCreateRenameNotice(`ชื่อนี้ถูกใช้แล้วในโฟลเดอร์นี้ เปลี่ยนเป็น "${unique}" ให้อัตโนมัติ`);
      setTimeout(() => setCreateRenameNotice(''), 4000);
    }
  };
  const [pickedFile, setPickedFile] = useState<globalThis.File | null>(null);
  const [fileError, setFileError] = useState('');
  const [isSubmittingFile, setIsSubmittingFile] = useState(false);

  // Bottom-right action toast — one shared message slot for every "you just did X" confirmation
  // (create, edit, delete, open link, copy link) rather than a separate boolean+timeout per case.
  const [actionToast, setActionToast] = useState<string | null>(null);
  const showActionToast = (message: string) => {
    setActionToast(message);
    setTimeout(() => setActionToast((current) => (current === message ? null : current)), 3000);
  };

  // Edit modal — rename a folder/file, or rename + change the URL of a link
  const [editDocId, setEditDocId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editUrl, setEditUrl] = useState('');
  const [editScope, setEditScope] = useState<LinkedDoc['scope']>('ส่วนตัว');
  const [editProjectId, setEditProjectId] = useState<string>('');

  // Delete confirmation modal
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string; hasChildren: boolean } | null>(null);
  useEscapeToClose(Boolean(deleteTarget), () => setDeleteTarget(null));

  // Bulk delete confirmation — same idea as deleteTarget above, just for every currently-selected id
  const [bulkDeleteConfirmOpen, setBulkDeleteConfirmOpen] = useState(false);
  useEscapeToClose(bulkDeleteConfirmOpen, () => setBulkDeleteConfirmOpen(false));

  // Preview modal — real in-browser rendering for PDFs (printable) and images, with an
  // open/download fallback for other file types. Also what a deep-linked doc opens into.
  const [previewDocId, setPreviewDocId] = useState<string | null>(initialSelectedDocId || null);
  useEscapeToClose(Boolean(previewDocId), () => setPreviewDocId(null));
  const previewIframeRef = useRef<HTMLIFrameElement>(null);
  const previewDoc = documents.find(d => d.id === previewDocId);

  // Image zoom in the preview modal — scales up from the "fit to modal" size (1x). The container
  // switches to scrollable past 1x, and dragging the image pans it (see handlePreviewPanStart)
  // like a design tool rather than relying on scrollbars alone.
  const ZOOM_STEPS = [1, 1.5, 2, 2.5, 3, 4, 5];
  const [zoomLevel, setZoomLevel] = useState(1);
  useEffect(() => { setZoomLevel(1); }, [previewDocId]);
  const zoomIn = () => setZoomLevel((z) => ZOOM_STEPS[Math.min(ZOOM_STEPS.indexOf(z) + 1, ZOOM_STEPS.length - 1)]);
  const zoomOut = () => setZoomLevel((z) => ZOOM_STEPS[Math.max(ZOOM_STEPS.indexOf(z) - 1, 0)]);

  // Drag-to-pan the zoomed preview image (Photoshop/Figma-style) — scrolls the container
  // directly rather than tracking an offset in state, since the container is already the
  // scrollable element. Distinguishes a genuine drag from a plain click (which still toggles
  // zoom) by requiring a few pixels of movement before treating it as a pan; justDraggedRef
  // survives past mouseup (unlike previewPanRef, cleared there) so the click handler that
  // fires right after can tell "was this a drag" and skip toggling zoom for it.
  const previewPanRef = useRef<{ startX: number; startY: number; scrollLeft: number; scrollTop: number; dragged: boolean } | null>(null);
  const justDraggedRef = useRef(false);
  const handlePreviewPanStart = (e: React.MouseEvent<HTMLDivElement>) => {
    if (zoomLevel <= 1) return;
    const container = e.currentTarget;
    previewPanRef.current = { startX: e.clientX, startY: e.clientY, scrollLeft: container.scrollLeft, scrollTop: container.scrollTop, dragged: false };
  };
  useEffect(() => {
    const handleMove = (e: MouseEvent) => {
      const pan = previewPanRef.current;
      if (!pan) return;
      const dx = e.clientX - pan.startX;
      const dy = e.clientY - pan.startY;
      if (!pan.dragged && Math.hypot(dx, dy) < 4) return;
      pan.dragged = true;
      const container = document.getElementById('preview-image-scroll');
      if (container) {
        container.scrollLeft = pan.scrollLeft - dx;
        container.scrollTop = pan.scrollTop - dy;
      }
    };
    const handleUp = () => {
      justDraggedRef.current = previewPanRef.current?.dragged ?? false;
      previewPanRef.current = null;
    };
    document.addEventListener('mousemove', handleMove);
    document.addEventListener('mouseup', handleUp);
    return () => {
      document.removeEventListener('mousemove', handleMove);
      document.removeEventListener('mouseup', handleUp);
    };
  }, []);
  const handlePreviewImageClick = () => {
    if (justDraggedRef.current) { justDraggedRef.current = false; return; }
    setZoomLevel((z) => (z > 1 ? 1 : ZOOM_STEPS[1]));
  };

  // Print just the image (not the whole app chrome) via a throwaway blank tab. Built with DOM
  // APIs rather than a document.write template string so a filename containing markup can't
  // inject into the printed page.
  const handlePrintPreview = () => {
    if (!previewDoc?.fileDataUrl) return;
    const printWindow = window.open('', '_blank');
    if (!printWindow) return;
    const title = printWindow.document.createElement('title');
    title.textContent = previewDoc.name;
    printWindow.document.head.appendChild(title);
    Object.assign(printWindow.document.body.style, { margin: '0', display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh' });
    const img = printWindow.document.createElement('img');
    img.src = previewDoc.fileDataUrl;
    Object.assign(img.style, { maxWidth: '100%', maxHeight: '100%' });
    img.onload = () => { printWindow.print(); printWindow.close(); };
    printWindow.document.body.appendChild(img);
  };

  useEffect(() => {
    if (!isSortOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (sortRef.current && !sortRef.current.contains(e.target as Node)) setIsSortOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isSortOpen]);

  useEffect(() => {
    if (!addMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) setAddMenuOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [addMenuOpen]);

  useEscapeToClose(addMode !== null, () => closeAddForm());

  const closeAddForm = () => {
    setAddMode(null);
    setNewName('');
    setNewUrl('');
    setNewScope('ส่วนตัว');
    setNewProjectId('');
    setNameTouched(false);
    setPickedFile(null);
    setFileError('');
    setCreateRenameNotice('');
  };

  const openAddMode = (mode: 'folder' | 'file' | 'link') => {
    closeAddForm();
    setAddMode(mode);
    setAddMenuOpen(false);
  };

  const editDoc = documents.find(d => d.id === editDocId);
  // Renaming to the doc's own current name is never a "collision" with itself.
  const editSiblingNames = documents
    .filter((d) => d.parentId === editDoc?.parentId && d.id !== editDocId)
    .map((d) => d.name);

  useEscapeToClose(Boolean(editDoc), () => closeEdit());

  const closeEdit = () => {
    setEditDocId(null);
    setEditName('');
    setEditUrl('');
    setEditScope('ส่วนตัว');
    setEditProjectId('');
    setEditRenameNotice('');
  };

  const openEdit = (doc: LinkedDoc) => {
    setEditDocId(doc.id);
    setEditName(doc.name);
    setEditUrl(doc.url || '');
    setEditScope(doc.scope);
    setEditProjectId(doc.projectId || '');
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editDocId || !editName.trim()) return;
    const finalName = getUniqueDocName(editName, editSiblingNames);
    const confirmed = await confirm({
      title: 'ยืนยันการบันทึกการแก้ไข?',
      message: `บันทึกการแก้ไข "${finalName}"`,
      confirmLabel: 'บันทึก',
    });
    if (!confirmed) return;
    onEditDocument(editDocId, {
      name: finalName,
      ...(editDoc?.kind === 'link' ? { url: editUrl.trim() } : {}),
      scope: editScope,
      projectId: editScope === 'โครงการ' ? (editProjectId || undefined) : undefined
    });
    closeEdit();
    showActionToast('บันทึกการแก้ไขสำเร็จแล้ว');
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    onDeleteDocument(deleteTarget.id);
    if (editDocId === deleteTarget.id) closeEdit();
    if (previewDocId === deleteTarget.id) setPreviewDocId(null);
    if (currentFolderId === deleteTarget.id) goToFolder(null);
    setDeleteTarget(null);
    showActionToast('ลบรายการสำเร็จแล้ว');
  };

  const askDelete = (doc: LinkedDoc) => {
    const hasChildren = doc.kind === 'folder' && documents.some(d => d.parentId === doc.id);
    setDeleteTarget({ id: doc.id, name: doc.name, hasChildren });
  };

  const confirmBulkDelete = () => {
    const ids = Array.from(selectedIds);
    ids.forEach((id) => {
      onDeleteDocument(id);
      if (editDocId === id) closeEdit();
      if (previewDocId === id) setPreviewDocId(null);
      if (currentFolderId === id) goToFolder(null);
    });
    exitSelectionMode();
    setBulkDeleteConfirmOpen(false);
    showActionToast(`ลบ ${ids.length} รายการสำเร็จแล้ว`);
  };

  // Double-click to open: folders navigate in, links jump straight to a new tab, everything
  // else opens the preview modal (renaming/editing lives only in the "..." menu via openEdit).
  const openDoc = (doc: LinkedDoc) => {
    if (doc.kind === 'folder') return goToFolder(doc.id);
    if (doc.kind === 'link') {
      if (doc.url) {
        window.open(doc.url, '_blank', 'noopener,noreferrer');
        showActionToast('เปิดลิงก์แล้ว');
      }
      return;
    }
    setPreviewDocId(doc.id);
  };

  // The open folder itself (if any) — items created inside it inherit its scope/project rather
  // than asking again, since the folder already established "this is a project/personal space".
  const currentFolder = documents.find(d => d.id === currentFolderId);
  const resolveCreateScope = (): { scope: LinkedDoc['scope']; projectId?: string } =>
    currentFolderId
      ? { scope: currentFolder?.scope ?? 'ส่วนตัว', projectId: currentFolder?.projectId }
      : { scope: newScope, projectId: newScope === 'โครงการ' ? (newProjectId || undefined) : undefined };

  // "โครงการ" scope drives real visibility now (see server/routes/documents.ts) — a project must
  // actually be picked, not left as a decorative maybe-tag, so every create/edit form blocks
  // submit until one is chosen whenever that scope is selected.
  const newProjectPickMissing = !currentFolderId && newScope === 'โครงการ' && !newProjectId.trim();
  const editProjectPickMissing = editScope === 'โครงการ' && !editProjectId.trim();

  // Items inside the current folder, then search + kind filter on top of that
  const itemsHere = documents.filter(doc => doc.parentId === currentFolderId);
  // Scope/project narrowing now comes from the tabs (matchesTab below), so only search applies here.
  const filteredDocs = itemsHere.filter(doc => doc.name.toLowerCase().includes(searchTerm.toLowerCase()));

  const sortDocs = (list: LinkedDoc[]) => [...list].sort((a, b) => {
    // Folders always float to the top, like a real file browser — the chosen sort only orders within each group
    if (a.kind === 'folder' && b.kind !== 'folder') return -1;
    if (a.kind !== 'folder' && b.kind === 'folder') return 1;
    if (sortBy === 'az') return a.name.localeCompare(b.name, 'th');
    const diff = new Date(b.lastUpdated.replace(' ', 'T')).getTime() - new Date(a.lastUpdated.replace(' ', 'T')).getTime();
    return sortBy === 'latest' ? diff : -diff;
  });
  const sortedDocs = sortDocs(filteredDocs);


  // ── Redesign: tabs, folder/file split and folder-detail panel ──
  const employeeById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  // `updatedBy` is a display name, so match it against both the real name and the nickname.
  const employeeByName = useMemo(() => {
    const map = new Map<string, (typeof employees)[number]>();
    employees.forEach((e) => { map.set(e.name, e); if (e.nickname) map.set(e.nickname, e); });
    return map;
  }, [employees]);
  const matchesTab = (doc: LinkedDoc) => {
    if (driveTab === 'mine') return doc.creatorEmployeeId === currentUserId;
    if (driveTab === 'shared') return doc.scope === 'โครงการ' && doc.creatorEmployeeId !== currentUserId;
    if (driveTab === 'project') return doc.scope === 'โครงการ';
    return true;
  };
  const visibleFolders = sortedDocs.filter((d) => d.kind === 'folder' && matchesTab(d));
  // Top-level folder groups (see the folder grid): mine → by department → finished → personal.
  const folderGroups = useMemo(() => {
    const mine: LinkedDoc[] = [], done: LinkedDoc[] = [], personal: LinkedDoc[] = [];
    const byDept = new Map<string, LinkedDoc[]>();
    for (const fo of visibleFolders) {
      const p = fo.projectId ? projectById.get(fo.projectId) : undefined;
      if (fo.scope !== 'โครงการ' || !p) { personal.push(fo); continue; }
      if (p.status === 'completed' || p.status === 'cancelled') { done.push(fo); continue; }
      if (p.ownerEmployeeIds.includes(currentUserId) || (p.memberEmployeeIds ?? []).includes(currentUserId) || fo.creatorEmployeeId === currentUserId) { mine.push(fo); continue; }
      const d = p.department || 'ไม่ระบุฝ่าย';
      byDept.set(d, [...(byDept.get(d) ?? []), fo]);
    }
    const groups: { key: string; label: string; folders: LinkedDoc[]; defaultOpen: boolean }[] = [];
    if (mine.length) groups.push({ key: 'mine', label: 'โครงการของฉัน', folders: mine, defaultOpen: true });
    [...byDept.entries()].sort((x, y) => y[1].length - x[1].length).forEach(([d, list], k) => groups.push({ key: `d:${d}`, label: d, folders: list, defaultOpen: !mine.length && k === 0 }));
    if (personal.length) groups.push({ key: 'personal', label: 'ส่วนตัว / ไม่ผูกโครงการ', folders: personal, defaultOpen: groups.length === 0 });
    if (done.length) groups.push({ key: 'done', label: 'โครงการที่จบแล้ว', folders: done, defaultOpen: false });
    if (groups.length && !groups.some((g) => g.defaultOpen)) groups[0].defaultOpen = true;
    return groups;
  }, [visibleFolders, projectById, currentUserId]);
  const visibleFiles = selectedFolderId
    ? sortDocs(documents.filter((d) => d.parentId === selectedFolderId && d.kind !== 'folder' && d.name.toLowerCase().includes(searchTerm.toLowerCase())))
    : sortedDocs.filter((d) => d.kind !== 'folder' && matchesTab(d));
  const filesTotalPages = Math.max(1, Math.ceil(visibleFiles.length / FILES_PAGE_SIZE));
  const safeFilesPage = Math.min(filesPage, filesTotalPages);
  const pagedFiles = visibleFiles.slice((safeFilesPage - 1) * FILES_PAGE_SIZE, safeFilesPage * FILES_PAGE_SIZE);
  const childCount = (folderId: string) => documents.filter((d) => d.parentId === folderId).length;
  // Direct-children count, plus total size / latest edit across everything nested underneath.
  const accessPeople = (doc: LinkedDoc) => {
    if (doc.scope === 'โครงการ' && doc.projectId) {
      const p = projectById.get(doc.projectId);
      const ids = Array.from(new Set([...(p?.ownerEmployeeIds ?? []), ...(p?.memberEmployeeIds ?? [])]));
      return ids.map((id) => employeeById.get(id)).filter((e): e is NonNullable<typeof e> => !!e);
    }
    const creator = doc.creatorEmployeeId ? employeeById.get(doc.creatorEmployeeId) : undefined;
    return creator ? [creator] : [];
  };
  const nowStamp = () => nowTimestamp();

  const handleCreateFolder = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    // Safety net alongside the name field's own onBlur (see the project module's identical note).
    const finalName = getUniqueDocName(newName, siblingNames);
    const date = nowStamp();
    const { scope, projectId } = resolveCreateScope();
    const newDoc: Omit<LinkedDoc, 'id'> = {
      name: finalName,
      kind: 'folder',
      parentId: currentFolderId,
      scope,
      projectId,
      creatorEmployeeId: currentUserId,
      version: 1,
      lastUpdated: date,
      updatedBy: currentUserName,
      history: [{ version: 1, updatedBy: currentUserName, date, note: 'สร้างโฟลเดอร์' }]
    };
    onAddDocument(newDoc);
    closeAddForm();
    showActionToast('บันทึกรายการสำเร็จแล้ว');
  };

  const handleFilePicked = (file: globalThis.File | null) => {
    setFileError('');
    if (file && file.size > MAX_FILE_BYTES) {
      setFileError(`ไฟล์ใหญ่เกินไป (${formatFileSize(file.size)}) — อัปโหลดได้ไม่เกิน ${formatFileSize(MAX_FILE_BYTES)}`);
      setPickedFile(null);
      return;
    }
    setPickedFile(file);
    if (file && !nameTouched) {
      setNewName(file.name.replace(/\.[^.]+$/, ''));
    }
  };

  const handleUploadFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !pickedFile) return;
    const finalName = getUniqueDocName(newName, siblingNames);
    setIsSubmittingFile(true);
    try {
      const dataUrl = await readFileAsDataUrl(pickedFile);
      const date = nowStamp();
      const { scope, projectId } = resolveCreateScope();
      const newDoc: Omit<LinkedDoc, 'id'> = {
        name: finalName,
        kind: 'file',
        parentId: currentFolderId,
        fileDataUrl: dataUrl,
        fileMimeType: pickedFile.type || 'application/octet-stream',
        fileSize: pickedFile.size,
        scope,
        projectId,
        creatorEmployeeId: currentUserId,
        version: 1,
        lastUpdated: date,
        updatedBy: currentUserName,
        history: [{ version: 1, updatedBy: currentUserName, date, note: 'อัปโหลดไฟล์ครั้งแรก' }]
      };
      onAddDocument(newDoc);
      closeAddForm();
      showActionToast('บันทึกรายการสำเร็จแล้ว');
    } finally {
      setIsSubmittingFile(false);
    }
  };

  const handleAttachLink = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newUrl.trim()) return;
    const finalName = getUniqueDocName(newName, siblingNames);
    const date = nowStamp();
    const { scope, projectId } = resolveCreateScope();
    const newDoc: Omit<LinkedDoc, 'id'> = {
      name: finalName,
      kind: 'link',
      parentId: currentFolderId,
      url: newUrl.trim(),
      scope,
      projectId,
      creatorEmployeeId: currentUserId,
      version: 1,
      lastUpdated: date,
      updatedBy: currentUserName,
      history: [{ version: 1, updatedBy: currentUserName, date, note: 'แนบลิงก์ครั้งแรก' }]
    };
    onAddDocument(newDoc);
    closeAddForm();
    showActionToast('บันทึกรายการสำเร็จแล้ว');
  };

  const handleUrlChange = (value: string) => {
    setNewUrl(value);
    if (!nameTouched) setNewName(value.trim() ? suggestLinkName(value) : '');
  };

  const copyToClipboard = (url: string, docId: string) => {
    navigator.clipboard.writeText(url);
    setCopiedId(docId);
    setTimeout(() => setCopiedId(null), 2000);
    showActionToast('คัดลอกลิงก์แล้ว');
  };

  const openFile = (doc: LinkedDoc) => {
    if (!doc.fileDataUrl) return;
    const a = document.createElement('a');
    a.href = doc.fileDataUrl;
    a.download = doc.name;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.click();
  };

  return (
    <div
      className="space-y-6 relative"
      id="doc-vault-tab"
      onDragEnter={handleWorkspaceDragEnter}
      onDragOver={handleWorkspaceDragOver}
      onDragLeave={handleWorkspaceDragLeave}
      onDrop={handleWorkspaceDrop}
    >
      {isFileDragActive && (
        <div className="fixed inset-0 z-40 bg-white/80 backdrop-blur-[1px] pointer-events-none flex items-center justify-center">
          <div className="border-2 border-dashed border-[#0066FF] rounded-2xl bg-[#F5F9FF] px-12 py-10 flex flex-col items-center gap-2">
            <Upload size={32} className="text-[#0066FF]" />
            <p className="text-sm font-bold text-[#272220]">วางไฟล์ที่นี่เพื่ออัปโหลด</p>
            <p className="text-xs text-[#6F6F6F]">ไฟล์จะถูกเพิ่มใน{currentFolderId ? 'โฟลเดอร์นี้' : 'เอกสาร Drive'}</p>
          </div>
        </div>
      )}

      {dropUploadError && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-[84px] sm:bottom-auto sm:top-4 z-50 bg-red-50 border border-red-200 text-red-600 text-xs font-semibold px-4 py-2.5 rounded-xl shadow-lg max-w-lg text-center">
          {dropUploadError}
        </div>
      )}

      {documents.length === 0 ? (
        /* Nothing linked yet — big centered empty state, no search/filter controls */
        <div className="flex flex-col items-center justify-center py-20 text-center">
          <img src={firstCreateDocIcon} alt="" className="w-62.5 h-62.5 object-contain" />
          <p className="text-sm text-[#6F6F6F] -mt-12 mb-6">ยังไม่มีเอกสารในระบบ เริ่มต้นสร้างรายการแรกได้เลย</p>
          <div className="relative" ref={addMenuRef}>
            <button
              onClick={() => setAddMenuOpen((prev) => !prev)}
              className="bg-[#0066FF] hover:opacity-90 text-white text-sm font-bold px-6 h-11 rounded-xl flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus size={16} /> สร้างเอกสาร
              <ChevronDown size={14} className={`transition-transform duration-150 ease-out ${addMenuOpen ? 'rotate-180' : ''}`} />
            </button>
            <AnimatePresence>
              {addMenuOpen && (
                <motion.div
                  initial={{ opacity: 0, y: -6, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -6, scale: 0.98 }}
                  transition={{ duration: 0.15 }}
                  className="absolute left-1/2 -translate-x-1/2 top-full mt-1.5 w-48 bg-white border border-slate-200 rounded-xl shadow-lg py-1 z-20 origin-top text-left"
                >
                  <button onClick={() => openAddMode('folder')} className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 cursor-pointer">
                    <FolderPlus size={15} className="text-[#0066FF]" /> สร้างโฟลเดอร์
                  </button>
                  <button onClick={() => openAddMode('file')} className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 cursor-pointer">
                    <Upload size={15} className="text-blue-500" /> อัปโหลดไฟล์
                  </button>
                  <button onClick={() => openAddMode('link')} className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 cursor-pointer">
                    <Link2 size={15} className="text-emerald-600" /> แนบลิงก์
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      ) : (
      <>

      {/* ── เอกสาร Drive (mockup 2569-11-24): one card — underline tabs · path · folder cards · file table ── */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13.5px] text-ink-3">ไฟล์ทุกโครงการอยู่ที่เดียว เห็นเฉพาะไฟล์ที่คุณมีสิทธิ์</p>
        <div className="flex flex-wrap gap-2" ref={addMenuRef}>
          <button type="button" onClick={() => openAddMode('folder')} className={BTN}><FolderPlus size={16} /> สร้างโฟลเดอร์</button>
          <button type="button" onClick={() => openAddMode('link')} className={BTN}><Link2 size={16} /> แนบลิงก์</button>
          <button type="button" onClick={() => openAddMode('file')} className={BTN_PRI}><Upload size={16} /> อัปโหลดไฟล์</button>
        </div>
      </div>

      <section className={`${CARD} overflow-hidden`} onContextMenu={openBgContextMenu}>
        {/* Tabs (underline) + search / sort / multi-select on the same row */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-2 border-b border-line">
          <select
            aria-label="มุมมองเอกสาร"
            value={driveTab}
            onChange={(e) => { setDriveTab(e.target.value as DriveTab); setSelectedFolderId(null); setFilesPage(1); goToFolder(null); }}
            className="sm:hidden my-2 mx-1 min-w-0 flex-1 h-10 pl-3 pr-1 rounded-[10px] border border-line-2 bg-white text-[13px] font-semibold text-ink focus:outline-none focus:border-ink"
          >
            {DRIVE_TABS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </select>
          <div role="tablist" aria-label="มุมมองเอกสาร" className="hidden sm:flex items-end gap-1 overflow-x-auto scrollbar-none">
            {DRIVE_TABS.map(({ value, label }) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={driveTab === value}
                onClick={() => { setDriveTab(value); setSelectedFolderId(null); setFilesPage(1); goToFolder(null); }}
                className={`px-3.5 py-3 text-[13.5px] font-semibold whitespace-nowrap cursor-pointer border-b-2 -mb-px transition-colors ${driveTab === value ? 'border-ink text-ink' : 'border-transparent text-ink-3 hover:text-ink'}`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2 py-2 px-1 w-full sm:w-auto">
            <div className="relative flex-1 sm:flex-none sm:w-56">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-3 pointer-events-none" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => { setSearchTerm(e.target.value); setFilesPage(1); }}
                placeholder="ค้นหาโฟลเดอร์หรือไฟล์..."
                aria-label="ค้นหาโฟลเดอร์หรือไฟล์"
                className="w-full h-9 pl-9 pr-8 bg-white border border-line-2 rounded-[10px] text-[13px] placeholder:text-[#767676] focus:outline-none focus:border-ink"
              />
              {searchTerm && (
                <button type="button" onClick={() => setSearchTerm('')} aria-label="ล้างคำค้นหา" className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-3 hover:text-ink cursor-pointer"><X size={14} /></button>
              )}
            </div>
            <div className="w-32 shrink-0">
              <Dropdown<'latest' | 'oldest' | 'az'>
                value={sortBy}
                onChange={setSortBy}
                size="compact"
                options={SORT_OPTIONS.map((o) => ({ value: o.value, label: `เรียง: ${o.label}` }))}
              />
            </div>
            {selectionModeOn ? (
              <>
                <span className="text-[12.5px] font-semibold text-ink" aria-live="polite">เลือกแล้ว {selectedIds.size}</span>
                <button type="button" onClick={exitSelectionMode} className={BTN_SM}>ยกเลิก</button>
                <button type="button" onClick={() => setBulkDeleteConfirmOpen(true)} disabled={selectedIds.size === 0} className={`${BTN_SM} text-[#B42318] border-[#F5B5AE] hover:bg-[#FDECEC]`}>
                  <Trash2 size={14} /> ลบที่เลือก
                </button>
              </>
            ) : (
              <Tooltip content="เลือกหลายรายการ">
                <button type="button" onClick={() => setSelectionModeOn(true)} aria-label="เลือกหลายรายการ" className={`${BTN_SM} w-9 px-0`}><CheckSquare size={15} /></button>
              </Tooltip>
            )}
          </div>
        </div>

        {/* Path: Drive › ที่อยู่ปัจจุบัน */}
        <div className="flex flex-wrap items-center gap-1.5 px-4 pt-3 text-[12.5px] text-ink-3">
          <button type="button" onClick={() => goToFolder(null)} className="hover:text-ink cursor-pointer">Drive</button>
          <ChevronRight size={14} />
          <b className="text-ink font-semibold">{currentFolder ? currentFolder.name : DRIVE_TABS.find((t) => t.value === driveTab)?.label}</b>
          {currentFolder && (() => {
            const project = currentFolder.projectId ? projectById.get(currentFolder.projectId) : undefined;
            const people = accessPeople(currentFolder);
            const ownership = getOwnership(currentFolder);
            const linkedProjectId = ownership?.project.id ?? (currentFolder.scope === 'โครงการ' ? currentFolder.projectId : undefined);
            return (
              <span className="ml-auto flex flex-wrap items-center gap-2">
                <span className="rounded-md bg-soft-2 px-2 py-0.5 text-[11.5px] text-ink-2">{currentFolder.scope === 'โครงการ' ? (project?.title || 'โครงการ') : 'ส่วนตัว'}</span>
                <Tooltip content={people.map((p) => p.nickname || p.name).join(', ') || 'เห็นเฉพาะผู้สร้าง'}>
                  <span className="flex -space-x-1.5">{people.slice(0, 4).map((p) => (
                    <span key={p.id} className="rounded-full ring-2 ring-white">{p.avatar ? <img src={p.avatar} alt="" className="w-6 h-6 rounded-full object-cover" /> : <EmployeeAvatar name={p.name} sizePx={24} />}</span>
                  ))}</span>
                </Tooltip>
                {linkedProjectId && <button type="button" onClick={() => goToProject(linkedProjectId)} className={LINK}>ไปที่โครงการ <ChevronRight size={14} /></button>}
                <button type="button" onClick={() => goToFolder(currentFolder.parentId)} className={LINK}><ChevronLeft size={14} /> กลับ</button>
              </span>
            );
          })()}
        </div>

        {/* Folders — click to open (mockup), ⋯ for rename & delete, drag to move. At the top level they
            come in groups (user 2569-11-24: one long wall of folders was hard to scan): my projects first,
            then other projects by department, finished projects (folded), personal. Searching shows one flat list. */}
        {visibleFolders.length > 0 && (() => {
          const folderCard = (folder: LinkedDoc, i: number) => {
            const count = childCount(folder.id);
            const picked = selectionModeOn && selectedIds.has(folder.id);
            return (
                <div
                  key={folder.id}
                  data-markable-id={folder.id}
                  draggable
                  onDragStart={(e) => handleDragStart(e, folder)}
                  onDragEnd={handleDragEnd}
                  onDragOver={(e) => handleFolderDragOver(e, folder)}
                  onDragLeave={() => handleFolderDragLeave(folder)}
                  onDrop={(e) => handleFolderDrop(e, folder)}
                  onClick={() => (selectionModeOn ? toggleSelected(folder.id) : goToFolder(folder.id))}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => { if (e.key === 'Enter') goToFolder(folder.id); }}
                  style={{ animationDelay: `${Math.min(i, 8) * 30}ms` }}
                  className={`relative flex items-center gap-2.5 px-2.5 py-2 rounded-xl border cursor-pointer select-none transition-colors animate-[rise_.35s_both] ${
                    picked ? 'border-brand bg-brand-soft shadow-[inset_0_0_0_1px_var(--color-brand)]' : 'border-line bg-white hover:bg-soft'
                  } ${draggedDocId === folder.id ? 'opacity-40' : ''} ${dragOverFolderId === folder.id ? 'outline outline-2 outline-ink -outline-offset-2' : ''}`}
                >
                  {selectionModeOn && (
                    <input type="checkbox" checked={selectedIds.has(folder.id)} onChange={() => toggleSelected(folder.id)} onClick={(e) => e.stopPropagation()} aria-label={`เลือก ${folder.name}`} className="w-4 h-4 accent-[#1B2230] cursor-pointer shrink-0" />
                  )}
                  <span className="w-8 h-8 rounded-lg bg-soft-2 text-ink-2 flex items-center justify-center shrink-0"><Folder size={17} /></span>
                  <span className="min-w-0 flex-1">
                    <b className="block text-[13.5px] font-semibold text-ink truncate">{folder.name}</b>
                    <small className={`block text-[11.5px] ${count ? 'text-ink-3' : 'text-ink-3/70'}`}>{count ? `${count} รายการ` : 'ว่าง'}</small>
                  </span>
                  <span className="self-start -mr-1 -mt-1" onClick={(e) => e.stopPropagation()}>
                    <DocCardMenu onOpenFolder={() => goToFolder(folder.id)} onEdit={() => openEdit(folder)} onDelete={() => askDelete(folder)} />
                  </span>
                </div>

            );
          };
          const grid = 'grid grid-cols-2 md:grid-cols-3 2xl:grid-cols-4 gap-2';
          if (currentFolderId || searchTerm.trim()) {
            return <TabFade swapKey={`${currentFolderId ?? 'root'}-${driveTab}`} className={`${grid} p-4`}>{visibleFolders.map(folderCard)}</TabFade>;
          }
          return (
            <TabFade swapKey={`root-${driveTab}`} className="px-4 pt-2 pb-3 space-y-1">
              {folderGroups.map((g) => {
                const open = folderGroupOpen[g.key] ?? g.defaultOpen;
                const all = expandedGroups.has(g.key);
                const shown = all ? g.folders : g.folders.slice(0, FOLDERS_PER_GROUP);
                return (
                  <section key={g.key} aria-label={g.label}>
                    <button type="button" aria-expanded={open} onClick={() => setFolderGroupOpen((prev) => ({ ...prev, [g.key]: !open }))}
                      className="w-full flex items-center gap-2 py-2 text-left cursor-pointer group">
                      <ChevronRight size={15} className={`text-ink-3 transition-transform ${open ? 'rotate-90' : ''}`} />
                      <b className="text-[13.5px] font-semibold text-ink">{g.label}</b>
                      <span className="tabular-nums rounded-full bg-soft-2 px-1.5 text-[11.5px] text-ink-2">{g.folders.length}</span>
                      <span className="flex-1 h-px bg-line ml-1" />
                    </button>
                    {open && (
                      <div className="pb-2">
                        <div className={grid}>{shown.map(folderCard)}</div>
                        {g.folders.length > FOLDERS_PER_GROUP && (
                          <button type="button" onClick={() => setExpandedGroups((prev) => { const n = new Set(prev); if (all) n.delete(g.key); else n.add(g.key); return n; })} className={`${LINK} mt-2`}>
                            {all ? 'แสดงน้อยลง' : `ดูอีก ${g.folders.length - FOLDERS_PER_GROUP} โฟลเดอร์`} <ChevronRight size={14} className={all ? '-rotate-90' : 'rotate-90'} />
                          </button>
                        )}
                      </div>
                    )}
                  </section>
                );
              })}
            </TabFade>
          );
        })()}

        {/* Files */}
        {visibleFiles.length === 0 ? (
          <div className="mx-4 mb-4 mt-3 rounded-xl border border-dashed border-line-2 py-10 text-center text-[13px] text-ink-3">
            {searchTerm ? 'ไม่พบไฟล์ที่ตรงกับการค้นหา' : visibleFolders.length ? 'เลือกโฟลเดอร์เพื่อดูไฟล์ หรือกด “อัปโหลดไฟล์”' : 'ยังไม่มีไฟล์ในที่นี้ กด “อัปโหลดไฟล์” หรือลากไฟล์มาวาง'}
          </div>
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden md:block overflow-x-auto border-t border-line">
              <table className="w-full table-fixed text-left text-[13px] min-w-[720px]">
                <colgroup>
                  {selectionModeOn && <col style={{ width: 44 }} />}
                  <col style={{ width: '38%' }} /><col style={{ width: '20%' }} /><col style={{ width: '15%' }} /><col style={{ width: '15%' }} /><col style={{ width: '8%' }} /><col style={{ width: 48 }} />
                </colgroup>
                <thead>
                  <tr className="text-[12.5px] font-semibold text-ink-3 bg-soft">
                    {selectionModeOn && <th className="px-3 py-2.5"><span className="sr-only">เลือก</span></th>}
                    <th className="px-4 py-2.5">ชื่อไฟล์</th>
                    <th className="px-3 py-2.5">โครงการ</th>
                    <th className="px-3 py-2.5">เจ้าของ</th>
                    <th className="px-3 py-2.5">แก้ไขล่าสุด</th>
                    <th className="px-3 py-2.5">ขนาด</th>
                    <th className="px-2 py-2.5"><span className="sr-only">การกระทำ</span></th>
                  </tr>
                </thead>
                <tbody>
                  {pagedFiles.map((doc) => {
                    const { Icon, color } = getItemVisual(doc);
                    const editor = employeeByName.get(doc.updatedBy);
                    const project = doc.projectId ? projectById.get(doc.projectId) : undefined;
                    return (
                      <tr
                        key={doc.id}
                        data-markable-id={doc.id}
                        draggable
                        onDragStart={(e) => handleDragStart(e, doc)}
                        onDragEnd={handleDragEnd}
                        onClick={() => setMarkedDocId(doc.id)}
                        onDoubleClick={() => openDoc(doc)}
                        className={`border-t border-line cursor-pointer select-none ${markedDocId === doc.id ? 'bg-soft' : 'hover:bg-soft'} ${draggedDocId === doc.id ? 'opacity-40' : ''}`}
                      >
                        {selectionModeOn && (
                          <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                            <input type="checkbox" checked={selectedIds.has(doc.id)} onChange={() => toggleSelected(doc.id)} aria-label={`เลือก ${doc.name}`} className="w-4 h-4 accent-[#1B2230] cursor-pointer" />
                          </td>
                        )}
                        <td className="px-4 py-2.5">
                          <span className="flex items-center gap-2.5 min-w-0">
                            <Icon size={20} className={`${color} shrink-0`} />
                            <button type="button" onClick={(e) => { e.stopPropagation(); openDoc(doc); }} className="font-semibold text-ink truncate text-left hover:underline underline-offset-2 cursor-pointer">{doc.name}</button>
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-ink-3 truncate">{project?.title ?? 'ส่วนตัว'}</td>
                        <td className="px-3 py-2.5">
                          <span className="flex items-center gap-1.5 min-w-0">
                            {editor?.avatar ? <img src={editor.avatar} alt="" className="w-6 h-6 rounded-full object-cover" /> : <EmployeeAvatar name={editor ? editor.name : doc.updatedBy || '?'} sizePx={24} />}
                            <span className="text-ink truncate">{editor ? (editor.id === currentUserId ? 'คุณ' : editor.nickname || editor.name) : doc.updatedBy}</span>
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-ink-3 whitespace-nowrap">{formatThaiDateTimeShort(doc.lastUpdated)}</td>
                        <td className="px-3 py-2.5 text-ink-3 tabular-nums whitespace-nowrap">{doc.kind === 'file' && doc.fileSize ? formatFileSize(doc.fileSize) : doc.kind === 'link' ? 'ลิงก์' : '—'}</td>
                        <td className="px-2 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                          <DocCardMenu
                            onEdit={() => openEdit(doc)}
                            onOpenFile={doc.kind === 'file' ? () => openFile(doc) : undefined}
                            onOpenLink={doc.kind === 'link' && doc.url ? () => openDoc(doc) : undefined}
                            onCopyLink={doc.kind === 'link' && doc.url ? () => copyToClipboard(doc.url!, doc.id) : undefined}
                            onDelete={() => askDelete(doc)}
                            copied={copiedId === doc.id}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {/* Phone: one short row per file */}
            <ul className="md:hidden border-t border-line divide-y divide-line">
              {pagedFiles.map((doc) => {
                const { Icon, color } = getItemVisual(doc);
                const project = doc.projectId ? projectById.get(doc.projectId) : undefined;
                return (
                  <li key={doc.id} className="flex items-center gap-3 px-4 py-3">
                    {selectionModeOn && <input type="checkbox" checked={selectedIds.has(doc.id)} onChange={() => toggleSelected(doc.id)} aria-label={`เลือก ${doc.name}`} className="w-4 h-4 accent-[#1B2230]" />}
                    <Icon size={22} className={`${color} shrink-0`} />
                    <button type="button" onClick={() => openDoc(doc)} className="min-w-0 flex-1 text-left cursor-pointer">
                      <b className="block text-[13.5px] font-semibold text-ink truncate">{doc.name}</b>
                      <small className="block text-[12px] text-ink-3 truncate">{project?.title ?? 'ส่วนตัว'} · {doc.kind === 'file' && doc.fileSize ? formatFileSize(doc.fileSize) : doc.kind === 'link' ? 'ลิงก์' : '—'}</small>
                    </button>
                    <DocCardMenu
                      onEdit={() => openEdit(doc)}
                      onOpenFile={doc.kind === 'file' ? () => openFile(doc) : undefined}
                      onOpenLink={doc.kind === 'link' && doc.url ? () => openDoc(doc) : undefined}
                      onCopyLink={doc.kind === 'link' && doc.url ? () => copyToClipboard(doc.url!, doc.id) : undefined}
                      onDelete={() => askDelete(doc)}
                      copied={copiedId === doc.id}
                    />
                  </li>
                );
              })}
            </ul>
            <div className="px-4 py-3 border-t border-line">
              <PageFooter page={safeFilesPage} totalPages={filesTotalPages} onPage={setFilesPage} totalItems={visibleFiles.length} pageSize={FILES_PAGE_SIZE} prefix="แสดง " label="แบ่งหน้าไฟล์" />
            </div>
          </>
        )}
      </section>

      </>
      )}

      {/* Right-click-on-blank-canvas menu — same 3 create options as the "+" button, but
          positioned at the cursor instead of anchored to the button (a second, independent
          entry point; see openBgContextMenu). */}
      {createPortal(
        <AnimatePresence>
          {bgContextMenu && (
            <motion.div
              ref={bgContextMenuRef}
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.98 }}
              transition={{ duration: 0.12 }}
              style={{ position: 'fixed', top: bgContextMenu.y, left: bgContextMenu.x }}
              className="w-48 bg-white border border-slate-200 rounded-xl shadow-lg py-1 z-50 origin-top-left"
            >
              <button onClick={() => { setBgContextMenu(null); openAddMode('folder'); }} className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 cursor-pointer">
                <FolderPlus size={15} className="text-[#0066FF]" /> สร้างโฟลเดอร์
              </button>
              <button onClick={() => { setBgContextMenu(null); openAddMode('file'); }} className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 cursor-pointer">
                <Upload size={15} className="text-blue-500" /> อัปโหลดไฟล์
              </button>
              <button onClick={() => { setBgContextMenu(null); openAddMode('link'); }} className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 cursor-pointer">
                <Link2 size={15} className="text-emerald-600" /> แนบลิงก์
              </button>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}

      {/* Create modal — folder / file-upload / link, whichever "+" option was picked */}
      {createPortal(
        <AnimatePresence>
          {addMode && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
              <motion.div
                className="absolute inset-0 bg-black/15 backdrop-blur-sm"
                onClick={closeAddForm}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
              />
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                transition={{ duration: 0.2 }}
                role="dialog" aria-modal="true" aria-label="สร้างหรือแก้ไขโฟลเดอร์" className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[85vh] overflow-y-auto p-5 space-y-4"
              >
                <div className="flex justify-between items-center pb-2 border-b border-slate-100">
                  <h3 className="text-sm font-bold text-slate-800">
                    {addMode === 'folder' ? 'สร้างโฟลเดอร์ใหม่' : addMode === 'file' ? 'อัปโหลดไฟล์' : 'แนบลิงก์เอกสาร Google Workspace, Figma หรือไฟล์อื่นๆ'}
                  </h3>
                  <button type="button" onClick={closeAddForm} className="text-slate-500 hover:text-slate-800 cursor-pointer"><X size={18} /></button>
                </div>

                {addMode === 'folder' && (
                  <form onSubmit={handleCreateFolder} className="space-y-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 mb-1">ชื่อโฟลเดอร์ *</label>
                      <input
                        type="text"
                        required
                        autoFocus
                        placeholder="เช่น เอกสารฝ่ายการตลาด"
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        onBlur={handleNameBlur}
                        className="w-full p-2.5 border border-slate-200 rounded-lg text-sm focus:outline-none focus:border-[#0066FF]"
                      />
                      {createRenameNotice && (
                        <p className="text-xs font-semibold text-[#0066FF] mt-1.5">ℹ️ {createRenameNotice}</p>
                      )}
                    </div>
                    {!currentFolderId ? (
                      <>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-500 mb-1">ประเภทสิทธิ์</label>
                          <Dropdown<LinkedDoc['scope']>
                            value={newScope}
                            onChange={setNewScope}
                            size="compact"
                            options={[
                              { value: 'ส่วนตัว', label: 'ส่วนตัว' },
                              { value: 'โครงการ', label: 'โครงการ' }
                            ]}
                          />
                        </div>
                        {newScope === 'โครงการ' && (
                          <div>
                            <label className="block text-[11px] font-bold text-slate-500 mb-1">เลือกโครงการ *</label>
                            <Dropdown<string>
                              value={newProjectId}
                              onChange={setNewProjectId}
                              placeholder="เลือกโครงการ"
                              size="compact"
                              options={projects.map((p) => ({ value: p.id, label: p.title }))}
                            />
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-500 bg-slate-50 border border-slate-100 rounded-lg px-2.5 py-2">
                        <span>สิทธิ์:</span>
                        <span className={`font-semibold px-1.5 py-0.5 rounded-full text-[11px] ${currentFolder?.scope === 'โครงการ' ? getProjectTagClass(projectById.get(currentFolder?.projectId ?? '')?.title) : 'text-slate-600 bg-slate-200'}`}>
                          {currentFolder?.scope === 'โครงการ' ? (projectById.get(currentFolder?.projectId ?? '')?.title || 'โครงการ') : 'ส่วนตัว'}
                        </span>
                        <span className="text-slate-500">(สืบทอดจากโฟลเดอร์นี้)</span>
                      </div>
                    )}
                    <div className="flex justify-end gap-2 pt-1">
                      <button type="button" onClick={closeAddForm} className="px-4 py-2 border border-slate-200 text-slate-600 rounded-lg text-xs font-semibold cursor-pointer hover:bg-slate-50">ยกเลิก</button>
                      <button
                        type="submit"
                        disabled={!newName.trim() || newProjectPickMissing}
                        className={`px-5 py-2 rounded-lg text-xs font-bold transition-colors ${newName.trim() && !newProjectPickMissing ? 'bg-[#0066FF] text-white hover:bg-[#0052d6] cursor-pointer' : 'bg-[#5AA8FF] text-white cursor-not-allowed'}`}
                      >
                        สร้างโฟลเดอร์
                      </button>
                    </div>
                  </form>
                )}

                {addMode === 'file' && (
                  <form onSubmit={handleUploadFile} className="space-y-4 text-xs">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 mb-1">เลือกไฟล์ * <span className="font-normal text-slate-500">(ไม่เกิน {formatFileSize(MAX_FILE_BYTES)})</span></label>
                      <input
                        type="file"
                        required
                        onChange={(e) => handleFilePicked(e.target.files?.[0] || null)}
                        className="w-full text-xs file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-[#E8F1FF] file:text-[#0066FF] file:font-bold file:cursor-pointer cursor-pointer"
                      />
                      {fileError && <p className="text-red-500 mt-1">{fileError}</p>}
                      {pickedFile && !fileError && <p className="text-slate-500 mt-1">{formatFileSize(pickedFile.size)}</p>}
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 mb-1">ชื่อไฟล์ * <span className="font-normal text-slate-500">(เติมให้อัตโนมัติ แก้ไขได้)</span></label>
                      <input
                        type="text"
                        required
                        placeholder="เช่น สัญญาว่าจ้างพนักงาน"
                        value={newName}
                        onChange={(e) => { setNewName(e.target.value); setNameTouched(true); }}
                        onBlur={handleNameBlur}
                        className="w-full p-2.5 border border-slate-200 rounded-lg text-xs focus:outline-none focus:border-[#0066FF]"
                      />
                      {createRenameNotice && (
                        <p className="text-xs font-semibold text-[#0066FF] mt-1.5">ℹ️ {createRenameNotice}</p>
                      )}
                    </div>
                    {!currentFolderId ? (
                      <>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-500 mb-1">ประเภทสิทธิ์</label>
                          <Dropdown<LinkedDoc['scope']>
                            value={newScope}
                            onChange={setNewScope}
                            size="compact"
                            options={[
                              { value: 'ส่วนตัว', label: 'ส่วนตัว' },
                              { value: 'โครงการ', label: 'โครงการ' }
                            ]}
                          />
                        </div>
                        {newScope === 'โครงการ' && (
                          <div>
                            <label className="block text-[11px] font-bold text-slate-500 mb-1">เลือกโครงการ *</label>
                            <Dropdown<string>
                              value={newProjectId}
                              onChange={setNewProjectId}
                              placeholder="เลือกโครงการ"
                              size="compact"
                              options={projects.map((p) => ({ value: p.id, label: p.title }))}
                            />
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-500 bg-slate-50 border border-slate-100 rounded-lg px-2.5 py-2">
                        <span>สิทธิ์:</span>
                        <span className={`font-semibold px-1.5 py-0.5 rounded-full text-[11px] ${currentFolder?.scope === 'โครงการ' ? getProjectTagClass(projectById.get(currentFolder?.projectId ?? '')?.title) : 'text-slate-600 bg-slate-200'}`}>
                          {currentFolder?.scope === 'โครงการ' ? (projectById.get(currentFolder?.projectId ?? '')?.title || 'โครงการ') : 'ส่วนตัว'}
                        </span>
                        <span className="text-slate-500">(สืบทอดจากโฟลเดอร์นี้)</span>
                      </div>
                    )}
                    <div className="flex justify-end gap-2 pt-1">
                      <button type="button" onClick={closeAddForm} className="px-4 py-2 border border-slate-200 text-slate-600 rounded-lg text-xs font-semibold cursor-pointer hover:bg-slate-50">ยกเลิก</button>
                      <button
                        type="submit"
                        disabled={!newName.trim() || !pickedFile || isSubmittingFile || newProjectPickMissing}
                        className={`px-5 py-2 rounded-lg text-xs font-bold transition-colors ${newName.trim() && pickedFile && !isSubmittingFile && !newProjectPickMissing ? 'bg-[#0066FF] text-white hover:bg-[#0052d6] cursor-pointer' : 'bg-[#5AA8FF] text-white cursor-not-allowed'}`}
                      >
                        {isSubmittingFile ? 'กำลังอัปโหลด...' : 'อัปโหลดไฟล์'}
                      </button>
                    </div>
                  </form>
                )}

                {addMode === 'link' && (
                  <form onSubmit={handleAttachLink} className="space-y-4 text-xs">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 mb-1">ลิงก์ URL *</label>
                      <input
                        type="url"
                        required
                        autoFocus
                        placeholder="https://docs.google.com/... หรือวางลิงก์ไฟล์ใดๆ"
                        value={newUrl}
                        onChange={(e) => handleUrlChange(e.target.value)}
                        className="w-full p-2.5 border border-slate-200 rounded-lg text-sm focus:outline-none focus:border-[#0066FF]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 mb-1">ชื่อเรียกเอกสาร * <span className="font-normal text-slate-500">(เติมให้อัตโนมัติ แก้ไขได้)</span></label>
                      <input
                        type="text"
                        required
                        placeholder="เช่น ข้อมูลแผนงบการตลาด Q3"
                        value={newName}
                        onChange={(e) => { setNewName(e.target.value); setNameTouched(true); }}
                        onBlur={handleNameBlur}
                        className="w-full p-2.5 border border-slate-200 rounded-lg text-xs focus:outline-none focus:border-[#0066FF]"
                      />
                      {createRenameNotice && (
                        <p className="text-xs font-semibold text-[#0066FF] mt-1.5">ℹ️ {createRenameNotice}</p>
                      )}
                    </div>
                    {!currentFolderId ? (
                      <>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-500 mb-1">ประเภทสิทธิ์</label>
                          <Dropdown<LinkedDoc['scope']>
                            value={newScope}
                            onChange={setNewScope}
                            size="compact"
                            options={[
                              { value: 'ส่วนตัว', label: 'ส่วนตัว' },
                              { value: 'โครงการ', label: 'โครงการ' }
                            ]}
                          />
                        </div>
                        {newScope === 'โครงการ' && (
                          <div>
                            <label className="block text-[11px] font-bold text-slate-500 mb-1">เลือกโครงการ *</label>
                            <Dropdown<string>
                              value={newProjectId}
                              onChange={setNewProjectId}
                              placeholder="เลือกโครงการ"
                              size="compact"
                              options={projects.map((p) => ({ value: p.id, label: p.title }))}
                            />
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-500 bg-slate-50 border border-slate-100 rounded-lg px-2.5 py-2">
                        <span>สิทธิ์:</span>
                        <span className={`font-semibold px-1.5 py-0.5 rounded-full text-[11px] ${currentFolder?.scope === 'โครงการ' ? getProjectTagClass(projectById.get(currentFolder?.projectId ?? '')?.title) : 'text-slate-600 bg-slate-200'}`}>
                          {currentFolder?.scope === 'โครงการ' ? (projectById.get(currentFolder?.projectId ?? '')?.title || 'โครงการ') : 'ส่วนตัว'}
                        </span>
                        <span className="text-slate-500">(สืบทอดจากโฟลเดอร์นี้)</span>
                      </div>
                    )}
                    <div className="flex justify-end gap-2 pt-1">
                      <button type="button" onClick={closeAddForm} className="px-4 py-2 border border-slate-200 text-slate-600 rounded-lg text-xs font-semibold cursor-pointer hover:bg-slate-50">ยกเลิก</button>
                      <button
                        type="submit"
                        disabled={!newName.trim() || !newUrl.trim() || newProjectPickMissing}
                        className={`px-5 py-2 rounded-lg text-xs font-bold transition-colors ${newName.trim() && newUrl.trim() && !newProjectPickMissing ? 'bg-[#0066FF] text-white hover:bg-[#0052d6] cursor-pointer' : 'bg-[#5AA8FF] text-white cursor-not-allowed'}`}
                      >
                        แนบลิงก์
                      </button>
                    </div>
                  </form>
                )}
              </motion.div>
            </div>
          )}
        </AnimatePresence>,
        document.body
      )}

      {/* Edit modal — rename a folder/file, or rename + change the URL of a link */}
      {createPortal(
        <AnimatePresence>
          {editDoc && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
              <motion.div
                className="absolute inset-0 bg-black/15 backdrop-blur-sm"
                onClick={closeEdit}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
              />
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                transition={{ duration: 0.2 }}
                role="dialog" aria-modal="true" aria-label="เพิ่มหรือแก้ไขไฟล์และลิงก์" className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md p-5 space-y-4"
              >
                <div className="flex justify-between items-center pb-2 border-b border-slate-100">
                  <h3 className="text-sm font-bold text-slate-800">
                    แก้ไข{editDoc.kind === 'folder' ? 'โฟลเดอร์' : editDoc.kind === 'file' ? 'ไฟล์' : 'ลิงก์'}
                  </h3>
                  <button type="button" onClick={closeEdit} className="text-slate-500 hover:text-slate-800 cursor-pointer"><X size={18} /></button>
                </div>

                <form onSubmit={handleSaveEdit} className="space-y-4 text-xs">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-500 mb-1">ชื่อ *</label>
                    <input
                      type="text"
                      required
                      autoFocus
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      onBlur={() => {
                        const unique = getUniqueDocName(editName, editSiblingNames);
                        if (unique && unique !== editName.trim()) {
                          setEditName(unique);
                          setEditRenameNotice(`ชื่อนี้ถูกใช้แล้วในโฟลเดอร์นี้ เปลี่ยนเป็น "${unique}" ให้อัตโนมัติ`);
                          setTimeout(() => setEditRenameNotice(''), 4000);
                        }
                      }}
                      className="w-full p-2.5 border border-slate-200 rounded-lg text-sm focus:outline-none focus:border-[#0066FF]"
                    />
                    {editRenameNotice && (
                      <p className="text-xs font-semibold text-[#0066FF] mt-1.5">ℹ️ {editRenameNotice}</p>
                    )}
                  </div>

                  {editDoc.kind === 'link' && (
                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 mb-1">ลิงก์ URL</label>
                      <input
                        type="url"
                        value={editUrl}
                        onChange={(e) => setEditUrl(e.target.value)}
                        className="w-full p-2.5 border border-slate-200 rounded-lg text-sm focus:outline-none focus:border-[#0066FF]"
                      />
                    </div>
                  )}

                  {editDoc.kind === 'file' && (
                    <button
                      type="button"
                      onClick={() => openFile(editDoc)}
                      className="text-[12px] text-slate-500 hover:underline hover:text-[#0066FF] flex items-center gap-1 cursor-pointer"
                    >
                      <ExternalLink size={12} className="shrink-0" />
                      <span>เปิด/ดาวน์โหลดไฟล์ {editDoc.fileSize ? `(${formatFileSize(editDoc.fileSize)})` : ''}</span>
                    </button>
                  )}

                  <div>
                    <label className="block text-[11px] font-bold text-slate-500 mb-1">ประเภทสิทธิ์</label>
                    <Dropdown<LinkedDoc['scope']>
                      value={editScope}
                      onChange={setEditScope}
                      size="compact"
                      options={[
                        { value: 'ส่วนตัว', label: 'ส่วนตัว' },
                        { value: 'โครงการ', label: 'โครงการ' }
                      ]}
                    />
                  </div>

                  {editScope === 'โครงการ' && (
                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 mb-1">เลือกโครงการ *</label>
                      <Dropdown<string>
                        value={editProjectId}
                        onChange={setEditProjectId}
                        placeholder="เลือกโครงการ"
                        size="compact"
                        options={projects.map((p) => ({ value: p.id, label: p.title }))}
                      />
                    </div>
                  )}

                  <div className="flex justify-end gap-2 pt-1">
                    <button type="button" onClick={closeEdit} className="px-4 py-2 border border-slate-200 text-slate-600 rounded-lg text-xs font-semibold cursor-pointer hover:bg-slate-50">ยกเลิก</button>
                    <button
                      type="submit"
                      disabled={!editName.trim() || editProjectPickMissing}
                      className={`px-5 py-2 rounded-lg text-xs font-bold transition-colors ${editName.trim() && !editProjectPickMissing ? 'bg-[#0066FF] text-white hover:bg-[#0052d6] cursor-pointer' : 'bg-[#5AA8FF] text-white cursor-not-allowed'}`}
                    >
                      บันทึก
                    </button>
                  </div>
                </form>
              </motion.div>
            </div>
          )}
        </AnimatePresence>,
        document.body
      )}

      {/* Preview modal for any card — real in-browser rendering for PDFs (printable) and images,
          an "open/download" fallback for everything else that can't render inline in a browser */}
      {createPortal(
        <AnimatePresence>
          {previewDoc && (() => {
            const { Icon: PreviewIcon, color: previewColor, isPdf: previewIsPdf, isImage: previewIsImage } = getItemVisual(previewDoc);
            return (
            <div className={`fixed inset-0 z-50 flex items-center justify-center ${previewIsPdf ? '' : 'p-4'}`}>
              <motion.div
                className="absolute inset-0 bg-black/40 backdrop-blur-sm"
                onClick={() => setPreviewDocId(null)}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
              />
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                transition={{ duration: 0.2 }}
                className={`relative bg-white shadow-2xl flex flex-col overflow-hidden ${
                  previewIsPdf ? 'w-full h-full max-w-none max-h-none rounded-none' : 'w-full max-w-4xl max-h-[88vh] rounded-2xl'
                }`}
              >
                <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-100 shrink-0">
                  <h3 className="text-sm font-bold text-slate-800 truncate min-w-0">{previewDoc.name}</h3>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {previewIsImage && previewDoc.fileDataUrl && (
                      <>
                        <Tooltip content="ย่อ">
                          <button
                            onClick={zoomOut}
                            disabled={zoomLevel === ZOOM_STEPS[0]}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-700 hover:bg-slate-100 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                            aria-label="ย่อ"
                          >
                            <ZoomOut size={18} />
                          </button>
                        </Tooltip>
                        <Tooltip content="ขยาย">
                          <button
                            onClick={zoomIn}
                            disabled={zoomLevel === ZOOM_STEPS[ZOOM_STEPS.length - 1]}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-700 hover:bg-slate-100 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                            aria-label="ขยาย"
                          >
                            <ZoomIn size={18} />
                          </button>
                        </Tooltip>
                        <div className="w-px h-5 bg-slate-200 mx-0.5" />
                        <Tooltip content="พิมพ์">
                          <button
                            onClick={handlePrintPreview}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                            aria-label="พิมพ์"
                          >
                            <Printer size={18} />
                          </button>
                        </Tooltip>
                        <Tooltip content="ดาวน์โหลด">
                          <button
                            onClick={() => openFile(previewDoc)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                            aria-label="ดาวน์โหลด"
                          >
                            <Download size={18} />
                          </button>
                        </Tooltip>
                      </>
                    )}
                    <Tooltip content="ปิด">
                      <button
                        onClick={() => setPreviewDocId(null)}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 cursor-pointer"
                        aria-label="ปิด"
                      >
                        <X size={18} />
                      </button>
                    </Tooltip>
                  </div>
                </div>

                {previewIsPdf && previewDoc.fileDataUrl ? (
                  <iframe
                    ref={previewIframeRef}
                    src={previewDoc.fileDataUrl}
                    title={previewDoc.name}
                    className="flex-1 w-full"
                  />
                ) : previewIsImage && previewDoc.fileDataUrl ? (
                  <div
                    id="preview-image-scroll"
                    onMouseDown={handlePreviewPanStart}
                    className={`flex-1 min-h-0 flex items-center justify-center bg-slate-50 p-4 ${
                      zoomLevel > 1 ? 'overflow-auto' : 'overflow-hidden'
                    }`}
                  >
                    <img
                      src={previewDoc.fileDataUrl}
                      alt=""
                      draggable={false}
                      onClick={handlePreviewImageClick}
                      className={`max-w-full max-h-full object-contain transition-transform duration-150 select-none ${
                        zoomLevel > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'
                      }`}
                      style={{ transform: `scale(${zoomLevel})`, WebkitUserDrag: 'none' } as React.CSSProperties}
                    />
                  </div>
                ) : previewDoc.kind === 'link' ? (
                  <div className="flex-1 min-h-[300px] flex flex-col items-center justify-center gap-4 p-8 text-center">
                    <Link2 size={56} className="text-emerald-600" />
                    <p className="text-sm text-slate-500 break-all max-w-md">{previewDoc.url}</p>
                    <a
                      href={previewDoc.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0066FF] text-white rounded-lg text-sm font-bold hover:bg-[#0052d6] cursor-pointer"
                    >
                      <ExternalLink size={16} /> เปิดลิงก์
                    </a>
                  </div>
                ) : (
                  <div className="flex-1 min-h-[300px] flex flex-col items-center justify-center gap-4 p-8 text-center">
                    <PreviewIcon size={56} className={previewColor} />
                    <p className="text-sm text-slate-500">ไม่สามารถแสดงตัวอย่างไฟล์ประเภทนี้ในเบราว์เซอร์ได้</p>
                    <button
                      onClick={() => openFile(previewDoc)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0066FF] text-white rounded-lg text-sm font-bold hover:bg-[#0052d6] cursor-pointer"
                    >
                      <ExternalLink size={16} /> เปิด/ดาวน์โหลด {previewDoc.fileSize ? `(${formatFileSize(previewDoc.fileSize)})` : ''}
                    </button>
                  </div>
                )}
              </motion.div>
            </div>
            );
          })()}
        </AnimatePresence>,
        document.body
      )}

      {/* Delete confirmation modal */}
      {createPortal(
        <AnimatePresence>
          {deleteTarget && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
              <motion.div
                className="absolute inset-0 bg-black/15 backdrop-blur-sm"
                onClick={() => setDeleteTarget(null)}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
              />
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                transition={{ duration: 0.2 }}
                role="dialog" aria-modal="true" aria-label="ลบรายการนี้?" className="relative bg-white rounded-2xl shadow-2xl w-full max-w-sm p-5 space-y-4"
              >
                <h3 className="text-base font-bold text-slate-900">ลบรายการนี้?</h3>
                <p className="text-sm text-slate-500">
                  ต้องการลบ "{deleteTarget.name}" ออกจากระบบใช่หรือไม่
                  {deleteTarget.hasChildren && ' รวมถึงไฟล์/ลิงก์/โฟลเดอร์ย่อยทั้งหมดที่อยู่ข้างในด้วย'} การลบไม่สามารถย้อนกลับได้
                </p>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    onClick={() => setDeleteTarget(null)}
                    className="px-4 py-2 border border-slate-200 text-slate-600 rounded-lg text-sm font-semibold cursor-pointer hover:bg-slate-50"
                  >
                    ยกเลิก
                  </button>
                  <button
                    onClick={confirmDelete}
                    className="px-4 py-2 bg-red-600 text-white rounded-lg text-sm font-bold cursor-pointer hover:bg-red-700"
                  >
                    ลบ
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>,
        document.body
      )}

      {/* Bulk delete confirmation modal — same shape as the single-item one above */}
      {createPortal(
        <AnimatePresence>
          {bulkDeleteConfirmOpen && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
              <motion.div
                className="absolute inset-0 bg-black/15 backdrop-blur-sm"
                onClick={() => setBulkDeleteConfirmOpen(false)}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
              />
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                transition={{ duration: 0.2 }}
                role="dialog" aria-modal="true" aria-label="ลบรายการที่เลือก" className="relative bg-white rounded-2xl shadow-2xl w-full max-w-sm p-5 space-y-4"
              >
                <h3 className="text-base font-bold text-slate-900">ลบ {selectedIds.size} รายการที่เลือก?</h3>
                <p className="text-sm text-slate-500">
                  ต้องการลบทั้ง {selectedIds.size} รายการที่เลือกไว้ออกจากระบบใช่หรือไม่ รวมถึงไฟล์/ลิงก์/โฟลเดอร์ย่อยทั้งหมดที่อยู่ข้างใน (ถ้ามี) การลบไม่สามารถย้อนกลับได้
                </p>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    onClick={() => setBulkDeleteConfirmOpen(false)}
                    className="px-4 py-2 border border-slate-200 text-slate-600 rounded-lg text-sm font-semibold cursor-pointer hover:bg-slate-50"
                  >
                    ยกเลิก
                  </button>
                  <button
                    onClick={confirmBulkDelete}
                    className="px-4 py-2 bg-red-600 text-white rounded-lg text-sm font-bold cursor-pointer hover:bg-red-700"
                  >
                    ลบ
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>,
        document.body
      )}

      {/* Action toast — one shared slot for every "you just did X" confirmation */}
      {actionToast && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-[84px] sm:bottom-auto sm:top-4 z-50 max-w-[calc(100vw-2rem)]">
          <div className="bg-slate-900 text-white rounded-xl shadow-xl px-5 py-3.5 flex items-center gap-4">
            <span className="text-sm">{actionToast}</span>
            <button
              onClick={() => setActionToast(null)}
              className="text-[#7FB0FF] font-semibold text-sm hover:underline cursor-pointer shrink-0"
            >
              ปิด
            </button>
          </div>
        </div>
      )}

    </div>
  );
}
