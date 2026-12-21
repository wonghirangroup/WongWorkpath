import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { TabFade } from './Motion';
import { useNavigate } from 'react-router-dom';
import { LinkedDoc } from '../types';
import { nowTimestamp, formatThaiDateTimeShort } from '../lib/datetime';
import { getDepartmentTagClass } from '../lib/departmentColors';
import { BTN_PRI, BTN_SM, CARD } from './ui/wp';
import { useAppData } from '../context/AppDataContext';
import { isResponsibleForProject } from '../lib/ownership';
import { canSeeAllProjects } from '../lib/permissions';
import { ProjectRow, ProjectTaskItem } from './projectBoard/types';
import {
  ArrowUpRight,
  Briefcase,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Folder,
  FolderOpen,
  FolderPlus,
  Link2,
  Lock,
  MoreHorizontal,
  Plus,
  Printer,
  Search,
  Trash2,
  Upload,
  Users,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import PageFooter from './PageFooter';
import { MAX_FILE_BYTES, formatFileSize, getFileExtension, getItemVisual, readFileAsDataUrl, suggestLinkName } from '../lib/docFiles';
export { MAX_FILE_BYTES, formatFileSize, getFileExtension, getItemVisual, readFileAsDataUrl, suggestLinkName };
import EmployeeAvatar from './EmployeeAvatar';
import Dropdown from './Dropdown';
import { useEscapeToClose } from '../lib/useEscapeToClose';
import { setHeaderBackOverride } from '../lib/headerBack';
import { useConfirm } from '../context/ConfirmContext';
import editIcon from '../../images/icon menu/edit.png';
import deleteIcon from '../../images/icon menu/delete.png';
import Tooltip from './Tooltip';

// Google-Drive-inspired layout (2569-12-21):
//  1. โครงการ     — 1 shared drive per project; empty projects stay tucked away until first used
//  2. ไดรฟ์ของฉัน  — strictly personal folders & files (seen only by me)
//  3. แชร์กับฉัน   — files from standalone/delegated tasks & meetings outside projects
//  4. ล่าสุด       — chronological feed across everything I can access, with clickable location pills
type DriveTab = 'projects' | 'mine' | 'shared' | 'recent';

const DRIVE_TABS: { value: DriveTab; label: string; icon: typeof Briefcase }[] = [
  { value: 'projects', label: 'โครงการ', icon: Briefcase },
  { value: 'mine', label: 'ไดรฟ์ของฉัน', icon: Lock },
  { value: 'shared', label: 'แชร์กับฉัน', icon: Users },
  { value: 'recent', label: 'ล่าสุด', icon: Clock },
];

const FILES_PAGE_SIZE = 10;

export interface DocVaultProps {
  documents: LinkedDoc[];
  currentUserId: string;
  currentUserName: string;
  onAddDocument: (doc: Omit<LinkedDoc, 'id'>) => Promise<LinkedDoc>;
  onEditDocument: (docId: string, updates: { name: string; url?: string; scope: LinkedDoc['scope']; projectId?: string }) => Promise<void>;
  onDeleteDocument: (docId: string) => Promise<void>;
  onMoveDocument: (docId: string, newParentId: string) => Promise<void>;
  currentFolderId: string | null;
  setCurrentFolderId: (id: string | null) => void;
  initialSelectedDocId?: string;
}

const SORT_OPTIONS: { value: 'latest' | 'oldest' | 'az'; label: string }[] = [
  { value: 'latest', label: 'ล่าสุด' },
  { value: 'oldest', label: 'เก่าสุด' },
  { value: 'az', label: 'ชื่อ A-Z' },
];

const getProjectTagClass = (projectTitle?: string) =>
  projectTitle ? getDepartmentTagClass(projectTitle) : 'text-[#0066FF] bg-[#E8F1FF]';

interface DocOwnership {
  project?: ProjectRow;
  task?: ProjectTaskItem;
}

function resolveDocOwnership(
  doc: LinkedDoc,
  docsById: Map<string, LinkedDoc>,
  projectByFolderId: Map<string, ProjectRow>,
  projectById: Map<string, ProjectRow>,
  taskById: Map<string, ProjectTaskItem>,
): DocOwnership {
  let current: LinkedDoc | undefined = doc;
  let task: ProjectTaskItem | undefined;
  let project: ProjectRow | undefined = doc.projectId ? projectById.get(doc.projectId) : undefined;
  const visited = new Set<string>();
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    if (!task && current.taskId) task = taskById.get(current.taskId);
    if (!project) {
      project = projectByFolderId.get(current.id) ?? (current.projectId ? projectById.get(current.projectId) : undefined);
    }
    current = current.parentId ? docsById.get(current.parentId) : undefined;
  }
  if (!project && task?.projectId) {
    project = projectById.get(task.projectId);
  }
  return { project, task };
}

function getUniqueDocName(desiredName: string, existingNames: string[]): string {
  const trimmed = desiredName.trim();
  if (!trimmed) return trimmed;
  const lowerExisting = existingNames.map((n) => n.trim().toLowerCase());
  if (!lowerExisting.includes(trimmed.toLowerCase())) return trimmed;
  let suffix = 2;
  while (lowerExisting.includes(`${trimmed}${suffix}`.toLowerCase())) suffix++;
  return `${trimmed}${suffix}`;
}

function DocCardMenu({
  onOpenFolder,
  onEdit,
  onOpenFile,
  onOpenLink,
  onCopyLink,
  onDelete,
  copied,
}: {
  onOpenFolder?: () => void;
  onEdit?: () => void;
  onOpenFile?: () => void;
  onOpenLink?: () => void;
  onCopyLink?: () => void;
  onDelete?: () => void;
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
          type="button"
          onClick={() => (isOpen ? setIsOpen(false) : openMenu())}
          className="p-1.5 rounded-lg hover:bg-slate-100 cursor-pointer"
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
                  type="button"
                  onClick={() => { setIsOpen(false); onOpenFolder(); }}
                  className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <Folder size={15} /> เปิดโฟลเดอร์
                </button>
              )}
              {onEdit && (
                <button
                  type="button"
                  onClick={() => { setIsOpen(false); onEdit(); }}
                  className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <img src={editIcon} alt="" className="w-4 h-4" /> เปลี่ยนชื่อ{onCopyLink ? ' / ลิงก์' : ''}
                </button>
              )}
              {onOpenFile && (
                <button
                  type="button"
                  onClick={() => { setIsOpen(false); onOpenFile(); }}
                  className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <ExternalLink size={15} /> ดาวน์โหลด
                </button>
              )}
              {onOpenLink && (
                <button
                  type="button"
                  onClick={() => { setIsOpen(false); onOpenLink(); }}
                  className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <ExternalLink size={15} /> เปิดลิงก์
                </button>
              )}
              {onCopyLink && (
                <button
                  type="button"
                  onClick={() => { setIsOpen(false); onCopyLink(); }}
                  className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  {copied ? <Check size={15} className="text-emerald-600" /> : <Copy size={15} />} คัดลอกลิงก์
                </button>
              )}
              {onDelete && (
                <>
                  <div className="my-1 border-t border-slate-100" />
                  <button
                    type="button"
                    onClick={() => { setIsOpen(false); onDelete(); }}
                    className="w-full flex items-center gap-2 px-3 py-2 text-sm text-red-600 hover:bg-red-50 cursor-pointer"
                  >
                    <img src={deleteIcon} alt="" className="w-4 h-4" /> ลบ
                  </button>
                </>
              )}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </div>
  );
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
  initialSelectedDocId,
}: DocVaultProps) {
  const { projects, projectTasks, setTaskSelectedProjectId, employees, currentUser, handleEnsureProjectFolder } = useAppData();
  const isSuperadmin = currentUser?.accountType === 'superadmin';
  const isExecutive = currentUser ? canSeeAllProjects(currentUser) : false;

  const docsById = useMemo(() => new Map(documents.map((d) => [d.id, d])), [documents]);
  const projectByFolderId = useMemo(
    () => new Map(projects.filter((p) => p.docFolderId).map((p) => [p.docFolderId as string, p])),
    [projects],
  );
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const taskById = useMemo(() => new Map(projectTasks.map((t) => [t.id, t])), [projectTasks]);
  const employeeById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const employeeByName = useMemo(() => {
    const map = new Map<string, (typeof employees)[number]>();
    employees.forEach((e) => {
      map.set(e.name, e);
      if (e.nickname) map.set(e.nickname, e);
    });
    return map;
  }, [employees]);

  const isProjectRootFolder = (doc: LinkedDoc) => doc.kind === 'folder' && projectByFolderId.has(doc.id);
  const canWrite = (doc: LinkedDoc) =>
    !isProjectRootFolder(doc) && (doc.creatorEmployeeId === currentUserId || Boolean(doc.projectId && isSuperadmin));

  const getOwnership = (doc: LinkedDoc) =>
    resolveDocOwnership(doc, docsById, projectByFolderId, projectById, taskById);

  const confirm = useConfirm();
  const navigate = useNavigate();
  const goToProject = (projectId: string) => {
    setTaskSelectedProjectId(projectId);
    navigate('/tasks');
  };

  const [driveTab, setDriveTab] = useState<DriveTab>('projects');
  const [searchTerm, setSearchTerm] = useState('');
  const [sortBy, setSortBy] = useState<'latest' | 'oldest' | 'az'>('latest');
  const [filesPage, setFilesPage] = useState(1);
  const [showEmptyProjects, setShowEmptyProjects] = useState(false);
  const [showDoneProjects, setShowDoneProjects] = useState(false);
  const [openingProjectId, setOpeningProjectId] = useState<string | null>(null);

  const currentFolder = currentFolderId ? docsById.get(currentFolderId) : undefined;
  const currentOwnership = currentFolder ? getOwnership(currentFolder) : undefined;
  const currentProject = currentOwnership?.project;

  // Keep the active tab aligned when jumping into a folder (e.g. from ProjectDetail's "เอกสารโครงการ").
  useEffect(() => {
    setFilesPage(1);
    if (!currentFolder) return;
    if (currentFolder.scope === 'โครงการ' || currentProject) {
      setDriveTab('projects');
    } else {
      setDriveTab('mine');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentFolderId]);

  const goToFolder = (folderId: string | null) => {
    setCurrentFolderId(folderId);
    setSearchTerm('');
    setSelectionModeOn(false);
    setSelectedIds(new Set());
  };

  // Multi-level breadcrumb chain from root → currentFolder
  const breadcrumbChain = useMemo(() => {
    if (!currentFolder) return [];
    const chain: LinkedDoc[] = [];
    let cur: LinkedDoc | undefined = currentFolder;
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      chain.unshift(cur);
      cur = cur.parentId ? docsById.get(cur.parentId) : undefined;
    }
    return chain;
  }, [currentFolder, docsById]);

  // Mobile header back button override inside folders
  const parentOfOpen = currentFolder ? (currentFolder.parentId ?? null) : undefined;
  useEffect(() => {
    if (parentOfOpen === undefined) return;
    const parent = parentOfOpen ? docsById.get(parentOfOpen) : undefined;
    setHeaderBackOverride({
      label: parent ? `กลับไป ${parent.name}` : 'กลับไปเอกสาร Drive',
      onBack: () => goToFolder(parentOfOpen),
    });
    return () => setHeaderBackOverride(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parentOfOpen, currentFolderId]);

  // Multi-select
  const [selectionModeOn, setSelectionModeOn] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const toggleSelected = (id: string) => {
    const doc = docsById.get(id);
    if (!doc || !canWrite(doc)) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const exitSelectionMode = () => {
    setSelectionModeOn(false);
    setSelectedIds(new Set());
  };

  // Drag & drop (internal item move + native OS file drop)
  const [draggedDocId, setDraggedDocId] = useState<string | null>(null);
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);
  const [isFileDragActive, setIsFileDragActive] = useState(false);
  const [dropUploadError, setDropUploadError] = useState('');
  const fileDragCounter = useRef(0);

  const [actionToast, setActionToast] = useState<string | null>(null);
  const showActionToast = (message: string) => {
    setActionToast(message);
    setTimeout(() => setActionToast((cur) => (cur === message ? null : cur)), 3000);
  };

  const nowStamp = () => nowTimestamp();

  const handleDragStart = (e: React.DragEvent, doc: LinkedDoc) => {
    if (!canWrite(doc)) {
      e.preventDefault();
      return;
    }
    setDraggedDocId(doc.id);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', doc.id);
  };
  const handleDragEnd = () => {
    setDraggedDocId(null);
    setDragOverFolderId(null);
  };
  const isValidDropTarget = (folder: LinkedDoc) =>
    folder.kind === 'folder' && Boolean(draggedDocId) && draggedDocId !== folder.id;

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

  const uploadFilesToTarget = async (
    files: globalThis.File[],
    target: { parentId: string | null; scope: LinkedDoc['scope']; projectId?: string },
  ) => {
    const oversized: string[] = [];
    const valid = files.filter((file) => {
      if (file.size > MAX_FILE_BYTES) {
        oversized.push(file.name);
        return false;
      }
      return true;
    });

    for (const file of valid) {
      const dataUrl = await readFileAsDataUrl(file);
      const date = nowStamp();
      await onAddDocument({
        name: file.name.replace(/\.[^.]+$/, '') || file.name,
        kind: 'file',
        parentId: target.parentId,
        fileDataUrl: dataUrl,
        fileMimeType: file.type || 'application/octet-stream',
        fileSize: file.size,
        scope: target.scope,
        projectId: target.projectId,
        creatorEmployeeId: currentUserId,
        version: 1,
        lastUpdated: date,
        updatedBy: currentUserName,
        history: [{ version: 1, updatedBy: currentUserName, date, note: 'อัปโหลดไฟล์ครั้งแรก' }],
      });
    }

    if (oversized.length > 0) {
      setDropUploadError(`ไฟล์ใหญ่เกิน ${formatFileSize(MAX_FILE_BYTES)} ถูกข้าม: ${oversized.join(', ')}`);
      setTimeout(() => setDropUploadError(''), 5000);
    } else if (valid.length > 0) {
      showActionToast(`อัปโหลด ${valid.length} ไฟล์แล้ว`);
    }
  };

  const handleFolderDrop = async (e: React.DragEvent, folder: LinkedDoc) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverFolderId(null);
    const folderOwn = getOwnership(folder);
    if (e.dataTransfer.types.includes('Files') && e.dataTransfer.files.length > 0) {
      await uploadFilesToTarget(Array.from(e.dataTransfer.files), {
        parentId: folder.id,
        scope: folder.scope,
        projectId: folderOwn.project?.id ?? folder.projectId,
      });
      return;
    }
    if (draggedDocId && isValidDropTarget(folder)) {
      const movingId = draggedDocId;
      const movedDoc = docsById.get(movingId);
      setDraggedDocId(null);
      const confirmed = await confirm({
        title: 'ยืนยันการย้าย?',
        message: movedDoc ? `ย้าย "${movedDoc.name}" ไปที่ "${folder.name}"` : `ย้ายรายการไปที่ "${folder.name}"`,
        confirmLabel: 'ย้าย',
      });
      if (!confirmed) return;
      await onMoveDocument(movingId, folder.id);
      showActionToast(movedDoc ? `ย้าย "${movedDoc.name}" ไปที่ "${folder.name}" แล้ว` : 'ย้ายรายการสำเร็จแล้ว');
    }
    setDraggedDocId(null);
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
  const handleWorkspaceDrop = async (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    fileDragCounter.current = 0;
    setIsFileDragActive(false);
    if (e.dataTransfer.files.length === 0) return;

    if (currentFolder) {
      await uploadFilesToTarget(Array.from(e.dataTransfer.files), {
        parentId: currentFolder.id,
        scope: currentFolder.scope,
        projectId: currentProject?.id ?? currentFolder.projectId,
      });
    } else if (driveTab === 'projects') {
      // At the project list root without an open project, prompt through the upload modal so user picks which project.
      const first = e.dataTransfer.files[0];
      openAddMode('file');
      handleFilePicked(first);
    } else {
      await uploadFilesToTarget(Array.from(e.dataTransfer.files), {
        parentId: null,
        scope: 'ส่วนตัว',
      });
    }
  };

  const [copiedId, setCopiedId] = useState<string | null>(null);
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

  // "+ ใหม่" menu & create modal
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [addMode, setAddMode] = useState<'folder' | 'file' | 'link' | null>(null);
  const addMenuRef = useRef<HTMLDivElement>(null);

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
    const x = Math.min(e.clientX, window.innerWidth - 200);
    const y = Math.min(e.clientY, window.innerHeight - 132);
    setBgContextMenu({ x, y });
  };

  // Accessible projects for this user (active first)
  const accessibleProjects = useMemo(
    () =>
      projects.filter(
        (p) =>
          p.status !== 'cancelled' &&
          (isExecutive || isSuperadmin || isResponsibleForProject(p, currentUserId)),
      ),
    [projects, isExecutive, isSuperadmin, currentUserId],
  );

  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [targetSpace, setTargetSpace] = useState<'personal' | 'project'>('personal');
  const [targetProjectId, setTargetProjectId] = useState<string>('');
  const [nameTouched, setNameTouched] = useState(false);
  const [createRenameNotice, setCreateRenameNotice] = useState('');
  const [pickedFile, setPickedFile] = useState<globalThis.File | null>(null);
  const [fileError, setFileError] = useState('');
  const [isSubmittingCreate, setIsSubmittingCreate] = useState(false);

  // Edit / Delete / Preview states
  const [editDocId, setEditDocId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editUrl, setEditUrl] = useState('');
  const [editRenameNotice, setEditRenameNotice] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string; hasChildren: boolean } | null>(null);
  const [bulkDeleteConfirmOpen, setBulkDeleteConfirmOpen] = useState(false);
  const [previewDocId, setPreviewDocId] = useState<string | null>(initialSelectedDocId || null);

  useEscapeToClose(Boolean(deleteTarget), () => setDeleteTarget(null));
  useEscapeToClose(bulkDeleteConfirmOpen, () => setBulkDeleteConfirmOpen(false));
  useEscapeToClose(Boolean(previewDocId), () => setPreviewDocId(null));
  useEscapeToClose(addMode !== null, () => closeAddForm());

  const previewDoc = documents.find((d) => d.id === previewDocId);
  const ZOOM_STEPS = [1, 1.5, 2, 2.5, 3, 4, 5];
  const [zoomLevel, setZoomLevel] = useState(1);
  useEffect(() => { setZoomLevel(1); }, [previewDocId]);
  const zoomIn = () => setZoomLevel((z) => ZOOM_STEPS[Math.min(ZOOM_STEPS.indexOf(z) + 1, ZOOM_STEPS.length - 1)]);
  const zoomOut = () => setZoomLevel((z) => ZOOM_STEPS[Math.max(ZOOM_STEPS.indexOf(z) - 1, 0)]);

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
    if (justDraggedRef.current) {
      justDraggedRef.current = false;
      return;
    }
    setZoomLevel((z) => (z > 1 ? 1 : ZOOM_STEPS[1]));
  };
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
    img.onload = () => {
      printWindow.print();
      printWindow.close();
    };
    printWindow.document.body.appendChild(img);
  };

  useEffect(() => {
    if (!addMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) setAddMenuOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [addMenuOpen]);

  const closeAddForm = () => {
    setAddMode(null);
    setNewName('');
    setNewUrl('');
    setNameTouched(false);
    setPickedFile(null);
    setFileError('');
    setCreateRenameNotice('');
  };

  const openAddMode = (mode: 'folder' | 'file' | 'link') => {
    closeAddForm();
    if (!currentFolder) {
      if (driveTab === 'projects' && accessibleProjects.length > 0) {
        setTargetSpace('project');
        const activeProj = accessibleProjects.filter((p) => p.status !== 'completed');
        setTargetProjectId(activeProj.length === 1 ? activeProj[0].id : '');
      } else {
        setTargetSpace('personal');
        setTargetProjectId('');
      }
    }
    setAddMode(mode);
    setAddMenuOpen(false);
  };

  // Destination folder for creating a new item
  const effectiveCreateParentId = useMemo(() => {
    if (currentFolder) return currentFolder.id;
    if (targetSpace === 'project' && targetProjectId) {
      const p = projectById.get(targetProjectId);
      return p?.docFolderId && docsById.has(p.docFolderId) ? p.docFolderId : null;
    }
    return null;
  }, [currentFolder, targetSpace, targetProjectId, projectById, docsById]);

  const siblingNames = useMemo(
    () => documents.filter((d) => d.parentId === effectiveCreateParentId).map((d) => d.name),
    [documents, effectiveCreateParentId],
  );

  const handleNameBlur = () => {
    const unique = getUniqueDocName(newName, siblingNames);
    if (unique && unique !== newName.trim()) {
      setNewName(unique);
      setCreateRenameNotice(`ชื่อนี้มีอยู่แล้ว เปลี่ยนเป็น "${unique}" ให้อัตโนมัติ`);
      setTimeout(() => setCreateRenameNotice(''), 4000);
    }
  };

  const resolveNewItemTarget = (): { parentId: string | null; scope: LinkedDoc['scope']; projectId?: string } => {
    if (currentFolder) {
      const pid = currentProject?.id ?? currentFolder.projectId;
      return {
        parentId: currentFolder.id,
        scope: pid ? 'โครงการ' : currentFolder.scope,
        projectId: pid,
      };
    }
    if (targetSpace === 'project' && targetProjectId) {
      const p = projectById.get(targetProjectId);
      const folderId = p?.docFolderId && docsById.has(p.docFolderId) ? p.docFolderId : null;
      return { parentId: folderId, scope: 'โครงการ', projectId: targetProjectId };
    }
    return { parentId: null, scope: 'ส่วนตัว' };
  };

  const createMissingProject = !currentFolder && targetSpace === 'project' && !targetProjectId;

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || createMissingProject || isSubmittingCreate) return;
    setIsSubmittingCreate(true);
    try {
      const finalName = getUniqueDocName(newName, siblingNames);
      const date = nowStamp();
      const target = resolveNewItemTarget();
      await onAddDocument({
        name: finalName,
        kind: 'folder',
        parentId: target.parentId,
        scope: target.scope,
        projectId: target.projectId,
        creatorEmployeeId: currentUserId,
        version: 1,
        lastUpdated: date,
        updatedBy: currentUserName,
        history: [{ version: 1, updatedBy: currentUserName, date, note: 'สร้างโฟลเดอร์' }],
      });
      closeAddForm();
      showActionToast('สร้างโฟลเดอร์แล้ว');
    } finally {
      setIsSubmittingCreate(false);
    }
  };

  const handleFilePicked = (file: globalThis.File | null) => {
    setFileError('');
    if (file && file.size > MAX_FILE_BYTES) {
      setFileError(`ไฟล์ใหญ่เกินไป (${formatFileSize(file.size)}) — ไม่เกิน ${formatFileSize(MAX_FILE_BYTES)}`);
      setPickedFile(null);
      return;
    }
    setPickedFile(file);
    if (file && !nameTouched) {
      setNewName(file.name.replace(/\.[^.]+$/, '') || file.name);
    }
  };

  const handleUploadFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !pickedFile || createMissingProject || isSubmittingCreate) return;
    setIsSubmittingCreate(true);
    try {
      const finalName = getUniqueDocName(newName, siblingNames);
      const dataUrl = await readFileAsDataUrl(pickedFile);
      const date = nowStamp();
      const target = resolveNewItemTarget();
      await onAddDocument({
        name: finalName,
        kind: 'file',
        parentId: target.parentId,
        fileDataUrl: dataUrl,
        fileMimeType: pickedFile.type || 'application/octet-stream',
        fileSize: pickedFile.size,
        scope: target.scope,
        projectId: target.projectId,
        creatorEmployeeId: currentUserId,
        version: 1,
        lastUpdated: date,
        updatedBy: currentUserName,
        history: [{ version: 1, updatedBy: currentUserName, date, note: 'อัปโหลดไฟล์ครั้งแรก' }],
      });
      closeAddForm();
      showActionToast('อัปโหลดไฟล์แล้ว');
    } finally {
      setIsSubmittingCreate(false);
    }
  };

  const handleAttachLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newUrl.trim() || createMissingProject || isSubmittingCreate) return;
    setIsSubmittingCreate(true);
    try {
      const finalName = getUniqueDocName(newName, siblingNames);
      const date = nowStamp();
      const target = resolveNewItemTarget();
      await onAddDocument({
        name: finalName,
        kind: 'link',
        parentId: target.parentId,
        url: newUrl.trim(),
        scope: target.scope,
        projectId: target.projectId,
        creatorEmployeeId: currentUserId,
        version: 1,
        lastUpdated: date,
        updatedBy: currentUserName,
        history: [{ version: 1, updatedBy: currentUserName, date, note: 'แนบลิงก์ครั้งแรก' }],
      });
      closeAddForm();
      showActionToast('แนบลิงก์แล้ว');
    } finally {
      setIsSubmittingCreate(false);
    }
  };

  const handleUrlChange = (value: string) => {
    setNewUrl(value);
    if (!nameTouched) setNewName(value.trim() ? suggestLinkName(value) : '');
  };

  // Rename / edit link
  const editDoc = documents.find((d) => d.id === editDocId);
  const editSiblingNames = documents
    .filter((d) => d.parentId === editDoc?.parentId && d.id !== editDocId)
    .map((d) => d.name);
  useEscapeToClose(Boolean(editDoc), () => closeEdit());

  const closeEdit = () => {
    setEditDocId(null);
    setEditName('');
    setEditUrl('');
    setEditRenameNotice('');
  };
  const openEdit = (doc: LinkedDoc) => {
    setEditDocId(doc.id);
    setEditName(doc.name);
    setEditUrl(doc.url || '');
  };
  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editDoc || !editName.trim()) return;
    const finalName = getUniqueDocName(editName, editSiblingNames);
    await onEditDocument(editDoc.id, {
      name: finalName,
      ...(editDoc.kind === 'link' ? { url: editUrl.trim() } : {}),
      scope: editDoc.scope,
      projectId: editDoc.projectId,
    });
    closeEdit();
    showActionToast('บันทึกการแก้ไขแล้ว');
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
    const hasChildren = doc.kind === 'folder' && documents.some((d) => d.parentId === doc.id);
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

  // Recursive descendant count for folders (so nested files never show "ว่าง")
  const childrenByParent = useMemo(() => {
    const map = new Map<string, LinkedDoc[]>();
    for (const d of documents) {
      if (!d.parentId) continue;
      const arr = map.get(d.parentId);
      if (arr) arr.push(d);
      else map.set(d.parentId, [d]);
    }
    return map;
  }, [documents]);

  const countFolderContents = (folderId: string, extraOrphanProjectId?: string): { files: number; folders: number } => {
    let files = 0;
    let folders = 0;
    const visited = new Set<string>([folderId]);
    const queue = [...(childrenByParent.get(folderId) ?? [])];
    while (queue.length > 0) {
      const cur = queue.pop()!;
      if (visited.has(cur.id)) continue;
      visited.add(cur.id);
      if (cur.kind === 'folder') {
        folders += 1;
        const kids = childrenByParent.get(cur.id);
        if (kids) queue.push(...kids);
      } else {
        files += 1;
      }
    }
    if (extraOrphanProjectId) {
      for (const d of documents) {
        if (!d.parentId && d.projectId === extraOrphanProjectId && d.id !== folderId) {
          if (d.kind === 'folder') folders += 1;
          else files += 1;
        }
      }
    }
    return { files, folders };
  };

  const sortDocs = (list: LinkedDoc[]) =>
    [...list].sort((a, b) => {
      if (a.kind === 'folder' && b.kind !== 'folder') return -1;
      if (a.kind !== 'folder' && b.kind === 'folder') return 1;
      if (sortBy === 'az') return a.name.localeCompare(b.name, 'th');
      const diff =
        new Date(b.lastUpdated.replace(' ', 'T')).getTime() -
        new Date(a.lastUpdated.replace(' ', 'T')).getTime();
      return sortBy === 'latest' ? diff : -diff;
    });

  // Check if a doc is inside currentFolder's subtree (for scoped search when inside a folder)
  const isInsideSubtree = (doc: LinkedDoc, rootId: string): boolean => {
    let cur = doc.parentId ? docsById.get(doc.parentId) : undefined;
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      if (cur.id === rootId) return true;
      seen.add(cur.id);
      cur = cur.parentId ? docsById.get(cur.parentId) : undefined;
    }
    return false;
  };

  // Build project Drive entries for the "โครงการ" tab root
  interface ProjectDriveCard {
    project: ProjectRow;
    folder?: LinkedDoc;
    fileCount: number;
    subfolderCount: number;
    isFinished: boolean;
  }

  const projectDrives = useMemo(() => {
    const cards: ProjectDriveCard[] = [];
    const coveredFolderIds = new Set<string>();

    for (const p of accessibleProjects) {
      const folder = p.docFolderId ? docsById.get(p.docFolderId) : undefined;
      if (folder) coveredFolderIds.add(folder.id);
      const counts = folder
        ? countFolderContents(folder.id, p.id)
        : {
            files: documents.filter((d) => !d.parentId && d.projectId === p.id && d.kind !== 'folder').length,
            folders: documents.filter((d) => !d.parentId && d.projectId === p.id && d.kind === 'folder').length,
          };
      cards.push({
        project: p,
        folder,
        fileCount: counts.files,
        subfolderCount: counts.folders,
        isFinished: p.status === 'completed' || p.status === 'cancelled',
      });
    }

    cards.sort((a, b) => {
      const aTotal = a.fileCount + a.subfolderCount;
      const bTotal = b.fileCount + b.subfolderCount;
      if ((aTotal > 0) !== (bTotal > 0)) return bTotal > 0 ? 1 : -1;
      return bTotal - aTotal || a.project.title.localeCompare(b.project.title, 'th');
    });

    const activeWithDocs = cards.filter((c) => !c.isFinished && c.fileCount + c.subfolderCount > 0);
    const activeEmpty = cards.filter((c) => !c.isFinished && c.fileCount + c.subfolderCount === 0);
    const finishedWithDocs = cards.filter((c) => c.isFinished && c.fileCount + c.subfolderCount > 0);

    // Legacy root project folders whose project isn't in accessibleProjects or wasn't linked via docFolderId
    const orphanProjectFolders = documents.filter(
      (d) =>
        d.kind === 'folder' &&
        !d.parentId &&
        d.scope === 'โครงการ' &&
        !coveredFolderIds.has(d.id) &&
        !projectByFolderId.has(d.id),
    );

    return { activeWithDocs, activeEmpty, finishedWithDocs, orphanProjectFolders };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessibleProjects, documents, docsById, projectByFolderId]);

  const openProjectDrive = async (card: ProjectDriveCard) => {
    if (card.folder) {
      goToFolder(card.folder.id);
      return;
    }
    if (openingProjectId) return;
    setOpeningProjectId(card.project.id);
    try {
      const id = await handleEnsureProjectFolder(card.project.id);
      goToFolder(id);
    } catch (err) {
      showActionToast(err instanceof Error ? err.message : 'เปิดโฟลเดอร์โครงการไม่สำเร็จ');
    } finally {
      setOpeningProjectId(null);
    }
  };

  // Classification helpers for tabs (strictly disjoint at root!)
  const isPersonalRootDoc = (doc: LinkedDoc) => {
    if (doc.parentId) return false;
    if (projectByFolderId.has(doc.id)) return false;
    if (doc.projectId || doc.scope === 'โครงการ') {
      // Standalone task file uploaded by me has scope='โครงการ' & projectId=undefined on legacy rows
      return !doc.projectId && doc.creatorEmployeeId === currentUserId && !doc.taskId;
    }
    return doc.creatorEmployeeId === currentUserId;
  };

  const isSharedWithMeDoc = (doc: LinkedDoc) => {
    if (doc.kind === 'folder') return false;
    const own = getOwnership(doc);
    if (own.project || doc.projectId) return false;
    // Standalone task attachments/submissions or meeting files outside projects
    if (doc.creatorEmployeeId !== currentUserId) return true;
    return doc.scope !== 'ส่วนตัว' && Boolean(doc.taskId);
  };

  const isSearching = searchTerm.trim().length > 0;
  const q = searchTerm.trim().toLowerCase();

  // Folders and files to display in the current view
  const { shownFolders, shownFiles } = useMemo(() => {
    // 1. Global / Subtree Search
    if (isSearching) {
      const pool = currentFolder
        ? documents.filter(
            (d) =>
              isInsideSubtree(d, currentFolder.id) ||
              (isProjectRootFolder(currentFolder) && !d.parentId && d.projectId === currentProject?.id && d.id !== currentFolder.id),
          )
        : documents;
      const matched = sortDocs(pool.filter((d) => d.name.toLowerCase().includes(q)));
      return {
        shownFolders: matched.filter((d) => d.kind === 'folder'),
        shownFiles: matched.filter((d) => d.kind !== 'folder'),
      };
    }

    // 2. Inside an open folder
    if (currentFolder) {
      const direct = documents.filter((d) => d.parentId === currentFolder.id);
      // Include any legacy root-level project docs that belonged to this project before auto-parenting
      const legacyOrphans =
        isProjectRootFolder(currentFolder) && currentProject
          ? documents.filter((d) => !d.parentId && d.projectId === currentProject.id && d.id !== currentFolder.id)
          : [];
      const combined = sortDocs([...direct, ...legacyOrphans]);
      return {
        shownFolders: combined.filter((d) => d.kind === 'folder'),
        shownFiles: combined.filter((d) => d.kind !== 'folder'),
      };
    }

    // 3. Root tabs
    if (driveTab === 'projects') {
      return { shownFolders: projectDrives.orphanProjectFolders, shownFiles: [] };
    }
    if (driveTab === 'mine') {
      const mine = sortDocs(documents.filter(isPersonalRootDoc));
      return {
        shownFolders: mine.filter((d) => d.kind === 'folder'),
        shownFiles: mine.filter((d) => d.kind !== 'folder'),
      };
    }
    if (driveTab === 'shared') {
      return {
        shownFolders: [],
        shownFiles: sortDocs(documents.filter(isSharedWithMeDoc)),
      };
    }
    // 'recent' — every file & link across the user's accessible Drive
    return {
      shownFolders: [],
      shownFiles: sortDocs(documents.filter((d) => d.kind !== 'folder')),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSearching, q, currentFolder, currentProject, documents, driveTab, sortBy, projectDrives]);

  const filesTotalPages = Math.max(1, Math.ceil(shownFiles.length / FILES_PAGE_SIZE));
  const safeFilesPage = Math.min(filesPage, filesTotalPages);
  const pagedFiles = shownFiles.slice((safeFilesPage - 1) * FILES_PAGE_SIZE, safeFilesPage * FILES_PAGE_SIZE);

  // Tab counts for quick orientation
  const tabCounts: Record<DriveTab, number> = useMemo(
    () => ({
      projects: projectDrives.activeWithDocs.length,
      mine: documents.filter(isPersonalRootDoc).length,
      shared: documents.filter(isSharedWithMeDoc).length,
      recent: documents.filter((d) => d.kind !== 'folder').length,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [projectDrives, documents, currentUserId],
  );

  // Human-readable location/context badge for a file row
  const describeContext = (doc: LinkedDoc): { label: string; folderId?: string; isProject?: boolean } => {
    const own = getOwnership(doc);
    const parent = doc.parentId ? docsById.get(doc.parentId) : undefined;

    // Inside a folder right now: show which task it came from (if any), or subfolder when searching
    if (currentFolder) {
      if (isSearching && parent && parent.id !== currentFolder.id) {
        return { label: parent.name, folderId: parent.id };
      }
      if (own.task) return { label: `งาน: ${own.task.title}` };
      return { label: currentProject ? 'ไฟล์ในโครงการ' : 'ไดรฟ์ของฉัน' };
    }

    // At root (Recent / Shared / Mine / Search)
    if (own.project) {
      const targetFolderId = parent?.id ?? own.project.docFolderId ?? undefined;
      const suffix = own.task ? ` · ${own.task.title}` : parent && parent.id !== own.project.docFolderId ? ` / ${parent.name}` : '';
      return { label: `${own.project.title}${suffix}`, folderId: targetFolderId, isProject: true };
    }
    if (doc.scope !== 'ส่วนตัว' && doc.taskId) {
      const t = taskById.get(doc.taskId);
      return { label: t ? `งานเดี่ยว: ${t.title}` : 'งานเดี่ยว' };
    }
    if (parent) {
      return { label: `ไดรฟ์ของฉัน / ${parent.name}`, folderId: parent.id };
    }
    return { label: doc.creatorEmployeeId === currentUserId ? 'ไดรฟ์ของฉัน' : 'แชร์กับฉัน' };
  };

  const accessPeople = (doc: LinkedDoc) => {
    const own = getOwnership(doc);
    const p = own.project ?? (doc.projectId ? projectById.get(doc.projectId) : undefined);
    if (p) {
      const ids = Array.from(new Set([...(p.ownerEmployeeIds ?? []), ...(p.memberEmployeeIds ?? [])]));
      return ids.map((id) => employeeById.get(id)).filter((e): e is NonNullable<typeof e> => Boolean(e));
    }
    const creator = doc.creatorEmployeeId ? employeeById.get(doc.creatorEmployeeId) : undefined;
    return creator ? [creator] : [];
  };

  const renderFolderCard = (folder: LinkedDoc, i: number) => {
    const counts = countFolderContents(folder.id);
    const total = counts.files + counts.folders;
    const picked = selectionModeOn && selectedIds.has(folder.id);
    const writable = canWrite(folder);
    return (
      <div
        key={folder.id}
        data-markable-id={folder.id}
        draggable={writable}
        onDragStart={(e) => handleDragStart(e, folder)}
        onDragEnd={handleDragEnd}
        onDragOver={(e) => handleFolderDragOver(e, folder)}
        onDragLeave={() => handleFolderDragLeave(folder)}
        onDrop={(e) => void handleFolderDrop(e, folder)}
        onClick={() => (selectionModeOn && writable ? toggleSelected(folder.id) : goToFolder(folder.id))}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => { if (e.key === 'Enter') goToFolder(folder.id); }}
        style={{ animationDelay: `${Math.min(i, 8) * 25}ms` }}
        className={`relative flex items-center gap-2.5 px-3 py-2.5 rounded-xl border cursor-pointer select-none transition-colors animate-[rise_.3s_both] ${
          picked ? 'border-brand bg-brand-soft shadow-[inset_0_0_0_1px_var(--color-brand)]' : 'border-line bg-white hover:bg-soft'
        } ${draggedDocId === folder.id ? 'opacity-40' : ''} ${dragOverFolderId === folder.id ? 'outline outline-2 outline-brand -outline-offset-2 bg-brand-soft/40' : ''}`}
      >
        {selectionModeOn && writable && (
          <input
            type="checkbox"
            checked={selectedIds.has(folder.id)}
            onChange={() => toggleSelected(folder.id)}
            onClick={(e) => e.stopPropagation()}
            aria-label={`เลือก ${folder.name}`}
            className="w-4 h-4 accent-[#0066FF] cursor-pointer shrink-0"
          />
        )}
        <span className="w-9 h-9 rounded-lg bg-[#EBF3FF] text-[#0066FF] flex items-center justify-center shrink-0">
          <Folder size={18} />
        </span>
        <span className="min-w-0 flex-1">
          <b className="block text-[13.5px] font-semibold text-ink truncate">{folder.name}</b>
          <small className="block text-[11.5px] text-ink-3">
            {total > 0 ? `${total} รายการ` : 'โฟลเดอร์ว่าง'}
          </small>
        </span>
        <span className="self-center -mr-1" onClick={(e) => e.stopPropagation()}>
          <DocCardMenu
            onOpenFolder={() => goToFolder(folder.id)}
            onEdit={writable ? () => openEdit(folder) : undefined}
            onDelete={writable ? () => askDelete(folder) : undefined}
          />
        </span>
      </div>
    );
  };

  const renderProjectDriveCard = (card: ProjectDriveCard, i: number) => {
    const total = card.fileCount + card.subfolderCount;
    const isOpening = openingProjectId === card.project.id;
    const folder = card.folder;
    return (
      <div
        key={card.project.id}
        onDragOver={folder ? (e) => handleFolderDragOver(e, folder) : undefined}
        onDragLeave={folder ? () => handleFolderDragLeave(folder) : undefined}
        onDrop={folder ? (e) => void handleFolderDrop(e, folder) : undefined}
        onClick={() => void openProjectDrive(card)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => { if (e.key === 'Enter') void openProjectDrive(card); }}
        style={{ animationDelay: `${Math.min(i, 8) * 25}ms` }}
        className={`group relative flex items-center gap-3 px-3.5 py-3 rounded-xl border border-line bg-white hover:border-brand/40 hover:bg-[#F8FBFF] cursor-pointer select-none transition-all animate-[rise_.3s_both] ${
          folder && dragOverFolderId === folder.id ? 'outline outline-2 outline-brand -outline-offset-2 bg-brand-soft/40' : ''
        }`}
      >
        <span className="w-10 h-10 rounded-xl bg-[#EBF3FF] text-[#0066FF] flex items-center justify-center shrink-0">
          <FolderOpen size={19} />
        </span>
        <span className="min-w-0 flex-1">
          <b className="block text-[14px] font-semibold text-ink truncate group-hover:text-brand-ink">
            {card.project.title}
          </b>
          <small className="flex items-center gap-1.5 text-[12px] text-ink-3 truncate">
            {isOpening ? (
              <span>กำลังเปิด…</span>
            ) : (
              <>
                <span className="font-medium text-ink-2">{total > 0 ? `${total} รายการ` : 'ยังไม่มีไฟล์'}</span>
                {card.project.code && <span className="text-ink-3/80">· {card.project.code}</span>}
              </>
            )}
          </small>
        </span>
        <ChevronRight size={16} className="text-ink-3 group-hover:text-brand shrink-0 transition-transform group-hover:translate-x-0.5" />
      </div>
    );
  };

  // Destination indicator rendered inside the "+ ใหม่" modal so users always see where the item goes without picking scopes manually.
  const renderDestinationPicker = () => {
    if (currentFolder) {
      return (
        <div className="flex items-center gap-2 text-xs text-slate-600 bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2.5">
          <Folder size={15} className="text-[#0066FF] shrink-0" />
          <span className="text-slate-500">เก็บใน:</span>
          <b className="text-slate-800 truncate">
            {currentProject ? `${currentProject.title}${currentFolder.id !== currentProject.docFolderId ? ` / ${currentFolder.name}` : ''}` : currentFolder.name}
          </b>
        </div>
      );
    }

    if (driveTab === 'mine') {
      return (
        <div className="flex items-center gap-2 text-xs text-slate-600 bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2.5">
          <Lock size={14} className="text-slate-500 shrink-0" />
          <span className="text-slate-500">เก็บใน:</span>
          <b className="text-slate-800">ไดรฟ์ของฉัน (เห็นเฉพาะคุณ)</b>
        </div>
      );
    }

    return (
      <div className="space-y-2.5">
        {driveTab !== 'projects' && accessibleProjects.length > 0 && (
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100">
            <button
              type="button"
              onClick={() => setTargetSpace('personal')}
              className={`h-8 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                targetSpace === 'personal' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Lock size={13} /> ไดรฟ์ของฉัน
            </button>
            <button
              type="button"
              onClick={() => setTargetSpace('project')}
              className={`h-8 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                targetSpace === 'project' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Briefcase size={13} /> โครงการ
            </button>
          </div>
        )}
        {targetSpace === 'project' ? (
          <div>
            <label className="block text-[11.5px] font-bold text-slate-600 mb-1">เก็บในโครงการ *</label>
            <Dropdown<string>
              value={targetProjectId}
              onChange={setTargetProjectId}
              placeholder="เลือกโครงการ..."
              size="compact"
              options={accessibleProjects.map((p) => ({ value: p.id, label: p.title }))}
            />
          </div>
        ) : (
          <div className="flex items-center gap-2 text-xs text-slate-600 bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2">
            <Lock size={14} className="text-slate-500 shrink-0" />
            <span>เก็บใน <b>ไดรฟ์ของฉัน</b> (เห็นเฉพาะคุณ)</span>
          </div>
        )}
      </div>
    );
  };

  const contextColHeader = currentFolder ? 'ที่มา / งาน' : 'ที่อยู่';

  return (
    <div
      className="space-y-4 relative"
      id="doc-vault-tab"
      onDragEnter={handleWorkspaceDragEnter}
      onDragOver={handleWorkspaceDragOver}
      onDragLeave={handleWorkspaceDragLeave}
      onDrop={(e) => void handleWorkspaceDrop(e)}
    >
      {isFileDragActive && (
        <div className="fixed inset-0 z-40 bg-white/80 backdrop-blur-[1px] pointer-events-none flex items-center justify-center">
          <div className="border-2 border-dashed border-[#0066FF] rounded-2xl bg-[#F5F9FF] px-12 py-10 flex flex-col items-center gap-2">
            <Upload size={32} className="text-[#0066FF]" />
            <p className="text-sm font-bold text-[#272220]">วางไฟล์ที่นี่เพื่ออัปโหลด</p>
            <p className="text-xs text-[#6F6F6F]">
              {currentFolder ? `อัปโหลดเข้า "${currentFolder.name}"` : driveTab === 'projects' ? 'เลือกโครงการที่จะเก็บไฟล์' : 'อัปโหลดเข้า "ไดรฟ์ของฉัน"'}
            </p>
          </div>
        </div>
      )}

      {dropUploadError && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-[84px] sm:bottom-auto sm:top-4 z-50 bg-red-50 border border-red-200 text-red-600 text-xs font-semibold px-4 py-2.5 rounded-xl shadow-lg max-w-lg text-center">
          {dropUploadError}
        </div>
      )}

      {/* Top bar: short guidance + single Google-Drive-style "+ ใหม่" button */}
      <div className="flex items-center justify-between gap-3">
        <p className="text-[13.5px] text-ink-3 truncate">
          {currentFolder
            ? currentProject
              ? `เอกสารของโครงการ ${currentProject.title} · สมาชิกในโครงการเห็นร่วมกัน`
              : 'โฟลเดอร์ส่วนตัวในไดรฟ์ของคุณ'
            : 'แยกพื้นที่เอกสารตามโครงการและไดรฟ์ส่วนตัว ค้นหาหรือลากไฟล์มาวางได้เลย'}
        </p>

        <div className="relative shrink-0" ref={addMenuRef}>
          <button
            type="button"
            onClick={() => setAddMenuOpen((prev) => !prev)}
            className={`${BTN_PRI} gap-1.5 shadow-sm`}
          >
            <Plus size={16} />
            <span>ใหม่</span>
            <ChevronDown size={14} className={`transition-transform duration-150 ${addMenuOpen ? 'rotate-180' : ''}`} />
          </button>
          <AnimatePresence>
            {addMenuOpen && (
              <motion.div
                initial={{ opacity: 0, y: -6, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.98 }}
                transition={{ duration: 0.14 }}
                className="absolute right-0 top-full mt-1.5 w-48 bg-white border border-slate-200 rounded-xl shadow-lg py-1.5 z-30 origin-top-right"
              >
                <button
                  type="button"
                  onClick={() => openAddMode('file')}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-[13.5px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <Upload size={15} className="text-[#0066FF]" /> อัปโหลดไฟล์
                </button>
                <button
                  type="button"
                  onClick={() => openAddMode('folder')}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-[13.5px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <FolderPlus size={15} className="text-[#0066FF]" /> สร้างโฟลเดอร์
                </button>
                <div className="my-1 border-t border-slate-100" />
                <button
                  type="button"
                  onClick={() => openAddMode('link')}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-[13.5px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <Link2 size={15} className="text-emerald-600" /> แนบลิงก์ภายนอก
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      <section className={`${CARD} overflow-hidden`} onContextMenu={openBgContextMenu}>
        {/* Tabs + Search / Sort / Multi-select */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 border-b border-line">
          <div role="tablist" aria-label="มุมมองเอกสาร" className="flex items-end gap-0.5 overflow-x-auto scrollbar-none max-w-full">
            {DRIVE_TABS.map(({ value, label, icon: TabIcon }) => {
              const active = !isSearching && driveTab === value;
              const count = tabCounts[value];
              return (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setDriveTab(value);
                    setFilesPage(1);
                    goToFolder(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-3 text-[13px] font-semibold whitespace-nowrap cursor-pointer border-b-2 -mb-px transition-colors ${
                    active ? 'border-brand text-brand-ink' : 'border-transparent text-ink-3 hover:text-ink'
                  }`}
                >
                  <TabIcon size={14} className="max-sm:hidden" />
                  <span>{label}</span>
                  {count > 0 && value !== 'recent' && (
                    <span className={`rounded-full px-1.5 text-[11px] tabular-nums ${active ? 'bg-brand-soft text-brand-ink' : 'bg-soft-2 text-ink-3'}`}>
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 py-2 px-1 w-full lg:w-auto">
            <div className="relative flex-1 lg:flex-none lg:w-60">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-3 pointer-events-none" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => {
                  setSearchTerm(e.target.value);
                  setFilesPage(1);
                }}
                placeholder={currentFolder ? `ค้นหาใน ${currentFolder.name}...` : 'ค้นหาไฟล์หรือโฟลเดอร์ใน Drive...'}
                aria-label="ค้นหาโฟลเดอร์หรือไฟล์"
                className="w-full h-9 pl-9 pr-8 bg-white border border-line-2 rounded-[10px] text-[13px] placeholder:text-[#767676] focus:outline-none focus:border-ink"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  aria-label="ล้างคำค้นหา"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-3 hover:text-ink cursor-pointer"
                >
                  <X size={14} />
                </button>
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
                <span className="text-[12.5px] font-semibold text-ink" aria-live="polite">
                  เลือกแล้ว {selectedIds.size}
                </span>
                <button type="button" onClick={exitSelectionMode} className={BTN_SM}>
                  ยกเลิก
                </button>
                <button
                  type="button"
                  onClick={() => setBulkDeleteConfirmOpen(true)}
                  disabled={selectedIds.size === 0}
                  className={`${BTN_SM} text-[#B42318] border-[#F5B5AE] hover:bg-[#FDECEC]`}
                >
                  <Trash2 size={14} /> ลบที่เลือก
                </button>
              </>
            ) : (
              (currentFolder || driveTab === 'mine') && (
                <Tooltip content="เลือกหลายรายการเพื่อลบ">
                  <button
                    type="button"
                    onClick={() => setSelectionModeOn(true)}
                    aria-label="เลือกหลายรายการ"
                    className={`${BTN_SM} w-9 px-0`}
                  >
                    <CheckSquare size={15} />
                  </button>
                </Tooltip>
              )
            )}
          </div>
        </div>

        {/* Multi-level Breadcrumb Bar (shown inside folders or during search) */}
        {(currentFolder || isSearching) && (
          <div className="flex flex-wrap items-center gap-1.5 px-4 py-2.5 bg-soft/50 border-b border-line text-[12.5px] text-ink-3">
            <button
              type="button"
              onClick={() => {
                setSearchTerm('');
                goToFolder(null);
              }}
              className="hover:text-ink font-medium cursor-pointer"
            >
              {DRIVE_TABS.find((t) => t.value === driveTab)?.label ?? 'Drive'}
            </button>
            {breadcrumbChain.map((node, idx) => {
              const isLast = idx === breadcrumbChain.length - 1 && !isSearching;
              return (
                <React.Fragment key={node.id}>
                  <ChevronRight size={14} className="shrink-0" />
                  {isLast ? (
                    <b className="text-ink font-semibold truncate max-w-[220px]">{node.name}</b>
                  ) : (
                    <button
                      type="button"
                      onClick={() => goToFolder(node.id)}
                      className="hover:text-ink truncate max-w-[180px] cursor-pointer"
                    >
                      {node.name}
                    </button>
                  )}
                </React.Fragment>
              );
            })}
            {isSearching && (
              <>
                <ChevronRight size={14} className="shrink-0" />
                <b className="text-ink font-semibold">ผลการค้นหา “{searchTerm.trim()}”</b>
              </>
            )}

            {currentFolder && (
              <span className="ml-auto flex items-center gap-2.5">
                {currentProject && (
                  <button
                    type="button"
                    onClick={() => goToProject(currentProject.id)}
                    className="inline-flex items-center gap-1 text-[12px] font-semibold text-brand-ink hover:underline cursor-pointer"
                  >
                    <span>ไปที่โครงการ</span>
                    <ArrowUpRight size={13} />
                  </button>
                )}
                {(() => {
                  const people = accessPeople(currentFolder);
                  if (!people.length) return null;
                  return (
                    <Tooltip content={people.map((p) => p.nickname || p.name).join(', ')}>
                      <span className="flex -space-x-1.5">
                        {people.slice(0, 4).map((p) => (
                          <span key={p.id} className="rounded-full ring-2 ring-white">
                            {p.avatar ? (
                              <img src={p.avatar} alt="" className="w-6 h-6 rounded-full object-cover" />
                            ) : (
                              <EmployeeAvatar name={p.name} sizePx={24} />
                            )}
                          </span>
                        ))}
                      </span>
                    </Tooltip>
                  );
                })()}
              </span>
            )}
          </div>
        )}

        {/* ── VIEW A: Root of "โครงการ" tab (clean 1-card-per-project view, empty projects tucked away) ── */}
        {!currentFolder && !isSearching && driveTab === 'projects' && (
          <TabFade swapKey="root-projects" className="p-4 space-y-4">
            {projectDrives.activeWithDocs.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-2.5">
                {projectDrives.activeWithDocs.map(renderProjectDriveCard)}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-line-2 py-10 px-4 text-center space-y-1.5">
                <p className="text-[13.5px] font-semibold text-ink">ยังไม่มีเอกสารในโครงการของคุณ</p>
                <p className="text-[12.5px] text-ink-3">
                  กดปุ่ม <b>+ ใหม่</b> ด้านบน หรือกดปุ่ม <b>เอกสารโครงการ</b> จากในหน้าโครงการเพื่อเพิ่มไฟล์แรก
                </p>
              </div>
            )}

            {projectDrives.orphanProjectFolders.length > 0 && (
              <div className="space-y-2">
                <p className="text-[12px] font-semibold text-ink-3">โฟลเดอร์โครงการอื่นๆ</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-2.5">
                  {projectDrives.orphanProjectFolders.map(renderFolderCard)}
                </div>
              </div>
            )}

            {/* Empty active projects: folded neatly so 0-file folders don't clutter Drive */}
            {projectDrives.activeEmpty.length > 0 && (
              <div className="pt-1 border-t border-line">
                <button
                  type="button"
                  aria-expanded={showEmptyProjects}
                  onClick={() => setShowEmptyProjects((v) => !v)}
                  className="inline-flex items-center gap-1.5 py-1.5 text-[12.5px] font-medium text-ink-3 hover:text-ink cursor-pointer"
                >
                  <ChevronRight size={14} className={`transition-transform ${showEmptyProjects ? 'rotate-90' : ''}`} />
                  <span>โครงการที่ยังไม่มีเอกสาร ({projectDrives.activeEmpty.length})</span>
                </button>
                {showEmptyProjects && (
                  <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-2.5">
                    {projectDrives.activeEmpty.map(renderProjectDriveCard)}
                  </div>
                )}
              </div>
            )}

            {projectDrives.finishedWithDocs.length > 0 && (
              <div className="pt-1 border-t border-line">
                <button
                  type="button"
                  aria-expanded={showDoneProjects}
                  onClick={() => setShowDoneProjects((v) => !v)}
                  className="inline-flex items-center gap-1.5 py-1.5 text-[12.5px] font-medium text-ink-3 hover:text-ink cursor-pointer"
                >
                  <ChevronRight size={14} className={`transition-transform ${showDoneProjects ? 'rotate-90' : ''}`} />
                  <span>โครงการที่เสร็จสิ้นแล้ว ({projectDrives.finishedWithDocs.length})</span>
                </button>
                {showDoneProjects && (
                  <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-2.5">
                    {projectDrives.finishedWithDocs.map(renderProjectDriveCard)}
                  </div>
                )}
              </div>
            )}
          </TabFade>
        )}

        {/* ── VIEW B: Inside a folder, Search results, or Mine / Shared / Recent tabs ── */}
        {(currentFolder || isSearching || driveTab !== 'projects') && (
          <>
            {shownFolders.length > 0 && (
              <TabFade
                swapKey={`folders-${currentFolderId ?? driveTab}-${isSearching ? 'q' : 'all'}`}
                className="p-4 space-y-2"
              >
                <p className="text-[12px] font-semibold text-ink-3">โฟลเดอร์ ({shownFolders.length})</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 2xl:grid-cols-4 gap-2.5">
                  {shownFolders.map(renderFolderCard)}
                </div>
              </TabFade>
            )}

            {shownFiles.length === 0 ? (
              shownFolders.length === 0 && (
                <div className="m-4 rounded-xl border border-dashed border-line-2 py-12 px-4 text-center space-y-1">
                  <p className="text-[13.5px] font-semibold text-ink">
                    {isSearching
                      ? 'ไม่พบไฟล์หรือโฟลเดอร์ที่ตรงกับการค้นหา'
                      : currentFolder
                        ? 'ยังไม่มีไฟล์ในโฟลเดอร์นี้'
                        : driveTab === 'mine'
                          ? 'ไดรฟ์ส่วนตัวของคุณยังว่างอยู่'
                          : driveTab === 'shared'
                            ? 'ยังไม่มีไฟล์งานเดี่ยวหรือไฟล์ที่คนอื่นแชร์กับคุณ'
                            : 'ยังไม่มีไฟล์ล่าสุด'}
                  </p>
                  {!isSearching && driveTab !== 'shared' && (
                    <p className="text-[12.5px] text-ink-3">
                      กดปุ่ม <b>+ ใหม่</b> ด้านบน หรือลากไฟล์จากเครื่องมาวางในหน้านี้ได้เลย
                    </p>
                  )}
                </div>
              )
            ) : (
              <>
                {/* Desktop table */}
                <div className="hidden md:block overflow-x-auto border-t border-line">
                  <table className="w-full table-fixed text-left text-[13px] min-w-[720px]">
                    <colgroup>
                      {selectionModeOn && <col style={{ width: 44 }} />}
                      <col style={{ width: '38%' }} />
                      <col style={{ width: '22%' }} />
                      <col style={{ width: '15%' }} />
                      <col style={{ width: '15%' }} />
                      <col style={{ width: '8%' }} />
                      <col style={{ width: 48 }} />
                    </colgroup>
                    <thead>
                      <tr className="text-[12px] font-semibold text-ink-3 bg-soft">
                        {selectionModeOn && (
                          <th className="px-3 py-2.5">
                            <span className="sr-only">เลือก</span>
                          </th>
                        )}
                        <th className="px-4 py-2.5">ชื่อไฟล์</th>
                        <th className="px-3 py-2.5">{contextColHeader}</th>
                        <th className="px-3 py-2.5 text-center">เจ้าของ</th>
                        <th className="px-3 py-2.5 text-center">แก้ไขล่าสุด</th>
                        <th className="px-3 py-2.5 text-center">ขนาด</th>
                        <th className="px-2 py-2.5">
                          <span className="sr-only">การกระทำ</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedFiles.map((doc) => {
                        const { Icon, color } = getItemVisual(doc);
                        const creator = doc.creatorEmployeeId ? employeeById.get(doc.creatorEmployeeId) : employeeByName.get(doc.updatedBy);
                        const ctx = describeContext(doc);
                        const writable = canWrite(doc);
                        return (
                          <tr
                            key={doc.id}
                            data-markable-id={doc.id}
                            draggable={writable}
                            onDragStart={(e) => handleDragStart(e, doc)}
                            onDragEnd={handleDragEnd}
                            onClick={() => setMarkedDocId(doc.id)}
                            onDoubleClick={() => openDoc(doc)}
                            className={`border-t border-line cursor-pointer select-none ${
                              markedDocId === doc.id ? 'bg-soft' : 'hover:bg-soft'
                            } ${draggedDocId === doc.id ? 'opacity-40' : ''}`}
                          >
                            {selectionModeOn && (
                              <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                                {writable && (
                                  <input
                                    type="checkbox"
                                    checked={selectedIds.has(doc.id)}
                                    onChange={() => toggleSelected(doc.id)}
                                    aria-label={`เลือก ${doc.name}`}
                                    className="w-4 h-4 accent-[#0066FF] cursor-pointer"
                                  />
                                )}
                              </td>
                            )}
                            <td className="px-4 py-2.5">
                              <span className="flex items-center gap-2.5 min-w-0">
                                <Icon size={19} className={`${color} shrink-0`} />
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openDoc(doc);
                                  }}
                                  className="font-semibold text-ink truncate text-left hover:underline underline-offset-2 cursor-pointer"
                                >
                                  {doc.name}
                                </button>
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-ink-3 truncate">
                              {ctx.folderId ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    goToFolder(ctx.folderId!);
                                  }}
                                  className={`inline-flex items-center gap-1 max-w-full px-2 py-0.5 rounded-md text-[12px] font-medium truncate hover:underline cursor-pointer ${
                                    ctx.isProject ? getProjectTagClass(ctx.label) : 'bg-soft-2 text-ink-2'
                                  }`}
                                >
                                  <Folder size={12} className="shrink-0" />
                                  <span className="truncate">{ctx.label}</span>
                                </button>
                              ) : (
                                <span className="text-[12.5px] text-ink-3 truncate">{ctx.label}</span>
                              )}
                            </td>
                            <td className="px-3 py-2.5">
                              <span className="flex items-center justify-center gap-1.5 min-w-0">
                                {creator?.avatar ? (
                                  <img src={creator.avatar} alt="" className="w-6 h-6 rounded-full object-cover shrink-0" />
                                ) : (
                                  <EmployeeAvatar name={creator ? creator.name : doc.updatedBy || '?'} sizePx={24} />
                                )}
                                <span className="text-ink truncate">
                                  {creator ? (creator.id === currentUserId ? 'คุณ' : creator.nickname || creator.name) : doc.updatedBy}
                                </span>
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-ink-3 whitespace-nowrap text-center">
                              {formatThaiDateTimeShort(doc.lastUpdated)}
                            </td>
                            <td className="px-3 py-2.5 text-ink-3 tabular-nums whitespace-nowrap text-center">
                              {doc.kind === 'file' && doc.fileSize ? formatFileSize(doc.fileSize) : doc.kind === 'link' ? 'ลิงก์' : '—'}
                            </td>
                            <td className="px-2 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                              <DocCardMenu
                                onEdit={writable ? () => openEdit(doc) : undefined}
                                onOpenFile={doc.kind === 'file' ? () => openFile(doc) : undefined}
                                onOpenLink={doc.kind === 'link' && doc.url ? () => openDoc(doc) : undefined}
                                onCopyLink={doc.kind === 'link' && doc.url ? () => copyToClipboard(doc.url!, doc.id) : undefined}
                                onDelete={writable ? () => askDelete(doc) : undefined}
                                copied={copiedId === doc.id}
                              />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile list */}
                <ul className="md:hidden border-t border-line divide-y divide-line">
                  {pagedFiles.map((doc) => {
                    const { Icon, color } = getItemVisual(doc);
                    const ctx = describeContext(doc);
                    const writable = canWrite(doc);
                    return (
                      <li key={doc.id} className="flex items-center gap-3 px-4 py-3">
                        {selectionModeOn && writable && (
                          <input
                            type="checkbox"
                            checked={selectedIds.has(doc.id)}
                            onChange={() => toggleSelected(doc.id)}
                            aria-label={`เลือก ${doc.name}`}
                            className="w-4 h-4 accent-[#0066FF]"
                          />
                        )}
                        <Icon size={21} className={`${color} shrink-0`} />
                        <button type="button" onClick={() => openDoc(doc)} className="min-w-0 flex-1 text-left cursor-pointer">
                          <b className="block text-[13.5px] font-semibold text-ink truncate">{doc.name}</b>
                          <small className="block text-[12px] text-ink-3 truncate">
                            {ctx.label} · {doc.kind === 'file' && doc.fileSize ? formatFileSize(doc.fileSize) : doc.kind === 'link' ? 'ลิงก์' : '—'}
                          </small>
                        </button>
                        <DocCardMenu
                          onEdit={writable ? () => openEdit(doc) : undefined}
                          onOpenFile={doc.kind === 'file' ? () => openFile(doc) : undefined}
                          onOpenLink={doc.kind === 'link' && doc.url ? () => openDoc(doc) : undefined}
                          onCopyLink={doc.kind === 'link' && doc.url ? () => copyToClipboard(doc.url!, doc.id) : undefined}
                          onDelete={writable ? () => askDelete(doc) : undefined}
                          copied={copiedId === doc.id}
                        />
                      </li>
                    );
                  })}
                </ul>

                {shownFiles.length > FILES_PAGE_SIZE && (
                  <div className="px-4 py-3 border-t border-line">
                    <PageFooter
                      page={safeFilesPage}
                      totalPages={filesTotalPages}
                      onPage={setFilesPage}
                      totalItems={shownFiles.length}
                      pageSize={FILES_PAGE_SIZE}
                      prefix="แสดง "
                      label="แบ่งหน้าไฟล์"
                    />
                  </div>
                )}
              </>
            )}
          </>
        )}
      </section>

      {/* Right-click context menu on blank canvas */}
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
              className="w-48 bg-white border border-slate-200 rounded-xl shadow-lg py-1.5 z-50 origin-top-left"
            >
              <button
                type="button"
                onClick={() => {
                  setBgContextMenu(null);
                  openAddMode('file');
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Upload size={15} className="text-[#0066FF]" /> อัปโหลดไฟล์
              </button>
              <button
                type="button"
                onClick={() => {
                  setBgContextMenu(null);
                  openAddMode('folder');
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <FolderPlus size={15} className="text-[#0066FF]" /> สร้างโฟลเดอร์
              </button>
              <button
                type="button"
                onClick={() => {
                  setBgContextMenu(null);
                  openAddMode('link');
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Link2 size={15} className="text-emerald-600" /> แนบลิงก์ภายนอก
              </button>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}

      {/* Create modal (+ ใหม่: อัปโหลดไฟล์ / สร้างโฟลเดอร์ / แนบลิงก์) */}
      {createPortal(
        <AnimatePresence>
          {addMode && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
              <motion.div
                className="absolute inset-0 bg-black/20 backdrop-blur-sm"
                onClick={closeAddForm}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
              />
              <motion.div
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.96 }}
                transition={{ duration: 0.18 }}
                role="dialog"
                aria-modal="true"
                aria-label="เพิ่มรายการใน Drive"
                className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[85vh] overflow-y-auto p-5 space-y-4"
              >
                <div className="flex justify-between items-center pb-2.5 border-b border-slate-100">
                  <h3 className="text-[15px] font-bold text-slate-800">
                    {addMode === 'folder' ? 'สร้างโฟลเดอร์ใหม่' : addMode === 'file' ? 'อัปโหลดไฟล์' : 'แนบลิงก์เอกสาร'}
                  </h3>
                  <button type="button" onClick={closeAddForm} className="text-slate-500 hover:text-slate-800 cursor-pointer">
                    <X size={18} />
                  </button>
                </div>

                {addMode === 'folder' && (
                  <form onSubmit={(e) => void handleCreateFolder(e)} className="space-y-3.5">
                    {renderDestinationPicker()}
                    <div>
                      <label className="block text-[11.5px] font-bold text-slate-600 mb-1">ชื่อโฟลเดอร์ *</label>
                      <input
                        type="text"
                        required
                        autoFocus
                        placeholder="เช่น เอกสารสัญญา, รูปหน้างาน"
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        onBlur={handleNameBlur}
                        className="w-full p-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:border-[#0066FF]"
                      />
                      {createRenameNotice && <p className="text-xs font-semibold text-[#0066FF] mt-1.5">{createRenameNotice}</p>}
                    </div>
                    <div className="flex justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={closeAddForm}
                        className="px-4 py-2 border border-slate-200 text-slate-600 rounded-xl text-xs font-semibold cursor-pointer hover:bg-slate-50"
                      >
                        ยกเลิก
                      </button>
                      <button
                        type="submit"
                        disabled={!newName.trim() || createMissingProject || isSubmittingCreate}
                        className={`px-5 py-2 rounded-xl text-xs font-bold transition-colors ${
                          newName.trim() && !createMissingProject && !isSubmittingCreate
                            ? 'bg-[#0066FF] text-white hover:bg-[#0052d6] cursor-pointer'
                            : 'bg-[#98C2FF] text-white cursor-not-allowed'
                        }`}
                      >
                        {isSubmittingCreate ? 'กำลังสร้าง...' : 'สร้างโฟลเดอร์'}
                      </button>
                    </div>
                  </form>
                )}

                {addMode === 'file' && (
                  <form onSubmit={(e) => void handleUploadFile(e)} className="space-y-3.5 text-xs">
                    {renderDestinationPicker()}
                    <div>
                      <label className="block text-[11.5px] font-bold text-slate-600 mb-1">
                        เลือกไฟล์ * <span className="font-normal text-slate-500">(ไม่เกิน {formatFileSize(MAX_FILE_BYTES)})</span>
                      </label>
                      <input
                        type="file"
                        required={!pickedFile}
                        onChange={(e) => handleFilePicked(e.target.files?.[0] || null)}
                        className="w-full text-xs file:mr-3 file:py-2 file:px-3.5 file:rounded-xl file:border-0 file:bg-[#E8F1FF] file:text-[#0066FF] file:font-bold file:cursor-pointer cursor-pointer"
                      />
                      {fileError && <p className="text-red-500 mt-1">{fileError}</p>}
                      {pickedFile && !fileError && (
                        <p className="text-slate-500 mt-1">
                          {pickedFile.name} ({formatFileSize(pickedFile.size)})
                        </p>
                      )}
                    </div>
                    <div>
                      <label className="block text-[11.5px] font-bold text-slate-600 mb-1">
                        ชื่อไฟล์ * <span className="font-normal text-slate-500">(แก้ไขได้)</span>
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="ชื่อเอกสาร"
                        value={newName}
                        onChange={(e) => {
                          setNewName(e.target.value);
                          setNameTouched(true);
                        }}
                        onBlur={handleNameBlur}
                        className="w-full p-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:border-[#0066FF]"
                      />
                      {createRenameNotice && <p className="text-xs font-semibold text-[#0066FF] mt-1.5">{createRenameNotice}</p>}
                    </div>
                    <div className="flex justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={closeAddForm}
                        className="px-4 py-2 border border-slate-200 text-slate-600 rounded-xl text-xs font-semibold cursor-pointer hover:bg-slate-50"
                      >
                        ยกเลิก
                      </button>
                      <button
                        type="submit"
                        disabled={!newName.trim() || !pickedFile || isSubmittingCreate || createMissingProject}
                        className={`px-5 py-2 rounded-xl text-xs font-bold transition-colors ${
                          newName.trim() && pickedFile && !isSubmittingCreate && !createMissingProject
                            ? 'bg-[#0066FF] text-white hover:bg-[#0052d6] cursor-pointer'
                            : 'bg-[#98C2FF] text-white cursor-not-allowed'
                        }`}
                      >
                        {isSubmittingCreate ? 'กำลังอัปโหลด...' : 'อัปโหลดไฟล์'}
                      </button>
                    </div>
                  </form>
                )}

                {addMode === 'link' && (
                  <form onSubmit={(e) => void handleAttachLink(e)} className="space-y-3.5 text-xs">
                    {renderDestinationPicker()}
                    <div>
                      <label className="block text-[11.5px] font-bold text-slate-600 mb-1">ลิงก์ URL *</label>
                      <input
                        type="url"
                        required
                        autoFocus
                        placeholder="https://docs.google.com/... หรือ Figma / Canva"
                        value={newUrl}
                        onChange={(e) => handleUrlChange(e.target.value)}
                        className="w-full p-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:border-[#0066FF]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11.5px] font-bold text-slate-600 mb-1">ชื่อเรียกเอกสาร *</label>
                      <input
                        type="text"
                        required
                        placeholder="เช่น ตารางแผนงบการตลาด"
                        value={newName}
                        onChange={(e) => {
                          setNewName(e.target.value);
                          setNameTouched(true);
                        }}
                        onBlur={handleNameBlur}
                        className="w-full p-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:border-[#0066FF]"
                      />
                      {createRenameNotice && <p className="text-xs font-semibold text-[#0066FF] mt-1.5">{createRenameNotice}</p>}
                    </div>
                    <div className="flex justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={closeAddForm}
                        className="px-4 py-2 border border-slate-200 text-slate-600 rounded-xl text-xs font-semibold cursor-pointer hover:bg-slate-50"
                      >
                        ยกเลิก
                      </button>
                      <button
                        type="submit"
                        disabled={!newName.trim() || !newUrl.trim() || createMissingProject || isSubmittingCreate}
                        className={`px-5 py-2 rounded-xl text-xs font-bold transition-colors ${
                          newName.trim() && newUrl.trim() && !createMissingProject && !isSubmittingCreate
                            ? 'bg-[#0066FF] text-white hover:bg-[#0052d6] cursor-pointer'
                            : 'bg-[#98C2FF] text-white cursor-not-allowed'
                        }`}
                      >
                        {isSubmittingCreate ? 'กำลังบันทึก...' : 'แนบลิงก์'}
                      </button>
                    </div>
                  </form>
                )}
              </motion.div>
            </div>
          )}
        </AnimatePresence>,
        document.body,
      )}

      {/* Rename / Edit Link modal (clean Google-Drive-style rename — no confusing scope switcher) */}
      {createPortal(
        <AnimatePresence>
          {editDoc && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
              <motion.div
                className="absolute inset-0 bg-black/20 backdrop-blur-sm"
                onClick={closeEdit}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
              />
              <motion.div
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.96 }}
                transition={{ duration: 0.18 }}
                role="dialog"
                aria-modal="true"
                aria-label="เปลี่ยนชื่อรายการ"
                className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md p-5 space-y-4"
              >
                <div className="flex justify-between items-center pb-2.5 border-b border-slate-100">
                  <h3 className="text-[15px] font-bold text-slate-800">
                    เปลี่ยนชื่อ{editDoc.kind === 'folder' ? 'โฟลเดอร์' : editDoc.kind === 'file' ? 'ไฟล์' : 'และลิงก์'}
                  </h3>
                  <button type="button" onClick={closeEdit} className="text-slate-500 hover:text-slate-800 cursor-pointer">
                    <X size={18} />
                  </button>
                </div>

                <form onSubmit={(e) => void handleSaveEdit(e)} className="space-y-3.5 text-xs">
                  <div>
                    <label className="block text-[11.5px] font-bold text-slate-600 mb-1">ชื่อ *</label>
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
                          setEditRenameNotice(`ชื่อนี้มีอยู่แล้ว เปลี่ยนเป็น "${unique}" ให้อัตโนมัติ`);
                          setTimeout(() => setEditRenameNotice(''), 4000);
                        }
                      }}
                      className="w-full p-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:border-[#0066FF]"
                    />
                    {editRenameNotice && <p className="text-xs font-semibold text-[#0066FF] mt-1.5">{editRenameNotice}</p>}
                  </div>

                  {editDoc.kind === 'link' && (
                    <div>
                      <label className="block text-[11.5px] font-bold text-slate-600 mb-1">ลิงก์ URL</label>
                      <input
                        type="url"
                        value={editUrl}
                        onChange={(e) => setEditUrl(e.target.value)}
                        className="w-full p-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:border-[#0066FF]"
                      />
                    </div>
                  )}

                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={closeEdit}
                      className="px-4 py-2 border border-slate-200 text-slate-600 rounded-xl text-xs font-semibold cursor-pointer hover:bg-slate-50"
                    >
                      ยกเลิก
                    </button>
                    <button
                      type="submit"
                      disabled={!editName.trim()}
                      className={`px-5 py-2 rounded-xl text-xs font-bold transition-colors ${
                        editName.trim() ? 'bg-[#0066FF] text-white hover:bg-[#0052d6] cursor-pointer' : 'bg-[#98C2FF] text-white cursor-not-allowed'
                      }`}
                    >
                      บันทึก
                    </button>
                  </div>
                </form>
              </motion.div>
            </div>
          )}
        </AnimatePresence>,
        document.body,
      )}

      {/* Preview modal (PDF + zoomable/pannable/printable Image + Link/File fallback) */}
      {createPortal(
        <AnimatePresence>
          {previewDoc &&
            (() => {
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
                                type="button"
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
                                type="button"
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
                                type="button"
                                onClick={handlePrintPreview}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                                aria-label="พิมพ์"
                              >
                                <Printer size={18} />
                              </button>
                            </Tooltip>
                            <Tooltip content="ดาวน์โหลด">
                              <button
                                type="button"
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
                            type="button"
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
                      <iframe src={previewDoc.fileDataUrl} title={previewDoc.name} className="flex-1 w-full" />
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
                          type="button"
                          onClick={() => openFile(previewDoc)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0066FF] text-white rounded-lg text-sm font-bold hover:bg-[#0052d6] cursor-pointer"
                        >
                          <ExternalLink size={16} /> ดาวน์โหลด {previewDoc.fileSize ? `(${formatFileSize(previewDoc.fileSize)})` : ''}
                        </button>
                      </div>
                    )}
                  </motion.div>
                </div>
              );
            })()}
        </AnimatePresence>,
        document.body,
      )}

      {/* Single delete confirmation */}
      {createPortal(
        <AnimatePresence>
          {deleteTarget && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
              <motion.div
                className="absolute inset-0 bg-black/20 backdrop-blur-sm"
                onClick={() => setDeleteTarget(null)}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
              />
              <motion.div
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.96 }}
                transition={{ duration: 0.18 }}
                role="dialog"
                aria-modal="true"
                aria-label="ลบรายการนี้?"
                className="relative bg-white rounded-2xl shadow-2xl w-full max-w-sm p-5 space-y-4"
              >
                <h3 className="text-base font-bold text-slate-900">ลบรายการนี้?</h3>
                <p className="text-sm text-slate-500">
                  ต้องการลบ “{deleteTarget.name}” ออกจากระบบใช่หรือไม่
                  {deleteTarget.hasChildren && ' รวมถึงไฟล์และโฟลเดอร์ย่อยทั้งหมดที่อยู่ข้างในด้วย'} การลบไม่สามารถย้อนกลับได้
                </p>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(null)}
                    className="px-4 py-2 border border-slate-200 text-slate-600 rounded-xl text-sm font-semibold cursor-pointer hover:bg-slate-50"
                  >
                    ยกเลิก
                  </button>
                  <button
                    type="button"
                    onClick={confirmDelete}
                    className="px-4 py-2 bg-red-600 text-white rounded-xl text-sm font-bold cursor-pointer hover:bg-red-700"
                  >
                    ลบ
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>,
        document.body,
      )}

      {/* Bulk delete confirmation */}
      {createPortal(
        <AnimatePresence>
          {bulkDeleteConfirmOpen && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
              <motion.div
                className="absolute inset-0 bg-black/20 backdrop-blur-sm"
                onClick={() => setBulkDeleteConfirmOpen(false)}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
              />
              <motion.div
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.96 }}
                transition={{ duration: 0.18 }}
                role="dialog"
                aria-modal="true"
                aria-label="ลบรายการที่เลือก"
                className="relative bg-white rounded-2xl shadow-2xl w-full max-w-sm p-5 space-y-4"
              >
                <h3 className="text-base font-bold text-slate-900">ลบ {selectedIds.size} รายการที่เลือก?</h3>
                <p className="text-sm text-slate-500">
                  ต้องการลบทั้ง {selectedIds.size} รายการที่เลือกไว้ออกจากระบบใช่หรือไม่ การลบไม่สามารถย้อนกลับได้
                </p>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setBulkDeleteConfirmOpen(false)}
                    className="px-4 py-2 border border-slate-200 text-slate-600 rounded-xl text-sm font-semibold cursor-pointer hover:bg-slate-50"
                  >
                    ยกเลิก
                  </button>
                  <button
                    type="button"
                    onClick={confirmBulkDelete}
                    className="px-4 py-2 bg-red-600 text-white rounded-xl text-sm font-bold cursor-pointer hover:bg-red-700"
                  >
                    ลบ
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>,
        document.body,
      )}

      {/* Action toast */}
      {actionToast && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-[84px] sm:bottom-auto sm:top-4 z-50 max-w-[calc(100vw-2rem)]">
          <div className="bg-slate-900 text-white rounded-xl shadow-xl px-5 py-3.5 flex items-center gap-4">
            <span className="text-sm">{actionToast}</span>
            <button
              type="button"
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
