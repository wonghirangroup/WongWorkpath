import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { TabFade } from './Motion';
import { useNavigate } from 'react-router-dom';
import { LinkedDoc } from '../types';
import { nowTimestamp, formatThaiDateTimeShort } from '../lib/datetime';
import { getDepartmentTagClass } from '../lib/departmentColors';
import { BTN, BTN_PRI, BTN_SM, CARD } from './ui/wp';
import { isImageDoc } from './ui/ImageViewer';
import { LinkThumb } from './ui/LinkPreview';
import { useAppData } from '../context/AppDataContext';
import { isResponsibleForProject } from '../lib/ownership';
import { canSeeAllProjects } from '../lib/permissions';
import { ProjectRow, ProjectTaskItem } from './projectBoard/types';
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  CheckSquare,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Folder,
  FolderPlus,
  Link2,
  Lock,
  MoreHorizontal,
  Printer,
  Search,
  Trash2,
  Upload,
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

// Unified Google-Drive-style layout (2569-12-21, matching reference mockup):
//  · One clear home screen: Folder cards on top (with shared-member avatars, hiding 0-file auto-created project folders)
//    + All Files table right below on the same page (standalone tasks, non-project files, personal files, and project files).
//  · Simple optional filter pills: ทั้งหมด · ของฉัน · แชร์กับฉัน.
//  · Creating/uploading outside a folder defaults to "ไม่ผูกโครงการ" so non-project work is effortless, with optional project picker.
type DriveFilter = 'all' | 'mine' | 'shared' | 'recent';

const DRIVE_FILTERS: { value: DriveFilter; label: string }[] = [
  { value: 'all', label: 'ทั้งหมด' },
  { value: 'mine', label: 'ของฉัน' },
  { value: 'shared', label: 'แชร์กับฉัน' },
  { value: 'recent', label: 'ล่าสุด' },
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
  const { projects, projectTasks, setTaskSelectedProjectId, employees, currentUser } = useAppData();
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
  // Legacy per-task folders auto-created by old AddTaskModal ("สร้างโฟลเดอร์เอกสาร"): flattened in the UI so
  // their files appear directly inside the project folder with the "ที่มา / งาน" column showing the task name.
  const isAutoTaskFolder = (doc: LinkedDoc) => doc.kind === 'folder' && Boolean(doc.taskId);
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

  const [driveFilter, setDriveFilter] = useState<DriveFilter>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [sortBy, setSortBy] = useState<'latest' | 'oldest' | 'az'>('latest');
  const [filesPage, setFilesPage] = useState(1);

  const currentFolder = currentFolderId ? docsById.get(currentFolderId) : undefined;
  const currentOwnership = currentFolder ? getOwnership(currentFolder) : undefined;
  const currentProject = currentOwnership?.project;

  useEffect(() => {
    setFilesPage(1);
    // If anything deep-links to a legacy auto-created task folder, step up to its real parent folder.
    if (currentFolder && isAutoTaskFolder(currentFolder)) {
      let ancestor = currentFolder.parentId ? docsById.get(currentFolder.parentId) : undefined;
      const seen = new Set<string>([currentFolder.id]);
      while (ancestor && isAutoTaskFolder(ancestor) && !seen.has(ancestor.id)) {
        seen.add(ancestor.id);
        ancestor = ancestor.parentId ? docsById.get(ancestor.parentId) : undefined;
      }
      setCurrentFolderId(ancestor?.id ?? null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentFolderId, driveFilter]);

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

  // Drag & drop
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

  // Create modal & right-click menu
  const [addMode, setAddMode] = useState<'folder' | 'file' | 'link' | null>(null);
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
  // Optional project association ("" = ไม่ผูกโครงการ / ส่วนตัว — effortless for non-project work!)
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

  const closeAddForm = () => {
    setAddMode(null);
    setNewName('');
    setNewUrl('');
    setTargetProjectId('');
    setNameTouched(false);
    setPickedFile(null);
    setFileError('');
    setCreateRenameNotice('');
  };

  const openAddMode = (mode: 'folder' | 'file' | 'link') => {
    closeAddForm();
    setAddMode(mode);
  };

  const effectiveCreateParentId = useMemo(() => {
    if (currentFolder) return currentFolder.id;
    if (targetProjectId) {
      const p = projectById.get(targetProjectId);
      return p?.docFolderId && docsById.has(p.docFolderId) ? p.docFolderId : null;
    }
    return null;
  }, [currentFolder, targetProjectId, projectById, docsById]);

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
    if (targetProjectId) {
      const p = projectById.get(targetProjectId);
      const folderId = p?.docFolderId && docsById.has(p.docFolderId) ? p.docFolderId : null;
      return { parentId: folderId, scope: 'โครงการ', projectId: targetProjectId };
    }
    return { parentId: null, scope: 'ส่วนตัว' };
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || isSubmittingCreate) return;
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
    if (!newName.trim() || !pickedFile || isSubmittingCreate) return;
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
    if (!newName.trim() || !newUrl.trim() || isSubmittingCreate) return;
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

  // Recursive descendant count for folders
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
        if (!isAutoTaskFolder(cur)) folders += 1;
        const kids = childrenByParent.get(cur.id);
        if (kids) queue.push(...kids);
      } else {
        files += 1;
      }
    }
    if (extraOrphanProjectId) {
      for (const d of documents) {
        if (!d.parentId && d.projectId === extraOrphanProjectId && d.id !== folderId) {
          if (d.kind === 'folder') {
            if (!isAutoTaskFolder(d)) folders += 1;
          } else {
            files += 1;
          }
        }
      }
    }
    return { files, folders };
  };

  // Collect direct items of a folder, transparently flattening any legacy auto-created task subfolders (`doc.taskId`)
  // so files attached to old tasks surface straight in the project's table without redundant per-task folder boxes.
  const collectFolderViewItems = (folderId: string, orphanProjectId?: string): LinkedDoc[] => {
    const out: LinkedDoc[] = [];
    const visited = new Set<string>([folderId]);
    const seed = [...(childrenByParent.get(folderId) ?? [])];
    if (orphanProjectId) {
      for (const d of documents) {
        if (!d.parentId && d.projectId === orphanProjectId && d.id !== folderId) seed.push(d);
      }
    }
    const queue = seed;
    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (visited.has(cur.id)) continue;
      visited.add(cur.id);
      if (isAutoTaskFolder(cur)) {
        const kids = childrenByParent.get(cur.id);
        if (kids) queue.push(...kids);
      } else {
        out.push(cur);
      }
    }
    return out;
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

  const matchesFilter = (doc: LinkedDoc): boolean => {
    if (driveFilter === 'mine') return doc.creatorEmployeeId === currentUserId;
    if (driveFilter === 'shared') {
      const own = getOwnership(doc);
      if (own.project || doc.projectId || doc.scope === 'โครงการ') return doc.creatorEmployeeId !== currentUserId || Boolean(own.project || doc.projectId);
      return doc.creatorEmployeeId !== currentUserId;
    }
    return true;
  };

  const isSearching = searchTerm.trim().length > 0;
  const q = searchTerm.trim().toLowerCase();

  // Unified folders + files view (just like Google Drive reference mockup Image 2!):
  //  · At Home (root):
  //      - Folders section shows root folders, AUTOMATICALLY HIDING empty auto-created project folders (0 items),
  //        while ALWAYS showing any custom folder created by the user!
  //      - All Files section right underneath shows ALL files & links across Drive (standalone tasks, personal files,
  //        and project files) sorted newest first, so nothing is ever hidden in another tab!
  //  · Inside a Folder:
  //      - Shows that folder's subfolders + files inside that folder.
  const { shownFolders, shownFiles } = useMemo(() => {
    if (isSearching) {
      const pool = currentFolder
        ? documents.filter(
            (d) =>
              !isAutoTaskFolder(d) &&
              (isInsideSubtree(d, currentFolder.id) ||
                (isProjectRootFolder(currentFolder) && !d.parentId && d.projectId === currentProject?.id && d.id !== currentFolder.id)),
          )
        : documents.filter((d) => !isAutoTaskFolder(d) && matchesFilter(d));
      const matched = sortDocs(pool.filter((d) => d.name.toLowerCase().includes(q)));
      return {
        shownFolders: matched.filter((d) => d.kind === 'folder'),
        shownFiles: matched.filter((d) => d.kind !== 'folder'),
      };
    }

    if (currentFolder) {
      const combined = sortDocs(
        collectFolderViewItems(currentFolder.id, isProjectRootFolder(currentFolder) ? currentProject?.id : undefined),
      );
      return {
        shownFolders: combined.filter((d) => d.kind === 'folder'),
        shownFiles: combined.filter((d) => d.kind !== 'folder'),
      };
    }

    // "ล่าสุด" tab explicitly flattens all files across folders sorted newest-first
    if (driveFilter === 'recent') {
      return {
        shownFolders: [],
        shownFiles: sortDocs(documents.filter((d) => d.kind !== 'folder')),
      };
    }

    // Home root view: folders on top, and ONLY loose/non-folder files below (e.g. งานเดี่ยว & root uploads) —
    // files already inside a folder stay neatly inside their folder!
    const rootFolders = sortDocs(
      documents.filter((d) => {
        if (d.kind !== 'folder' || d.parentId || isAutoTaskFolder(d)) return false;
        if (!matchesFilter(d)) return false;
        // Hide empty auto-created project root folders so 0-file projects don't clutter Drive!
        const linkedProj = projectByFolderId.get(d.id);
        if (linkedProj) {
          const c = countFolderContents(d.id, linkedProj.id);
          return c.files + c.folders > 0;
        }
        return true;
      }),
    );

    const rootLooseFiles = sortDocs(
      documents.filter((d) => d.kind !== 'folder' && !d.parentId && !d.projectId && matchesFilter(d)),
    );

    return {
      shownFolders: rootFolders,
      shownFiles: rootLooseFiles,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSearching, q, currentFolder, currentProject, documents, driveFilter, sortBy, projectByFolderId]);

  const filesTotalPages = Math.max(1, Math.ceil(shownFiles.length / FILES_PAGE_SIZE));
  const safeFilesPage = Math.min(filesPage, filesTotalPages);
  const pagedFiles = shownFiles.slice((safeFilesPage - 1) * FILES_PAGE_SIZE, safeFilesPage * FILES_PAGE_SIZE);

  // Who has access to a folder/file (for the Google-Drive-style shared avatars on folder cards & file rows)
  const accessPeople = (doc: LinkedDoc) => {
    const own = getOwnership(doc);
    const p = own.project ?? (doc.projectId ? projectById.get(doc.projectId) : undefined);
    if (p) {
      const ids = Array.from(new Set([...(p.ownerEmployeeIds ?? []), ...(p.memberEmployeeIds ?? [])]));
      return ids.map((id) => employeeById.get(id)).filter((e): e is NonNullable<typeof e> => Boolean(e));
    }
    if (doc.scope !== 'ส่วนตัว' && doc.taskId) {
      const t = taskById.get(doc.taskId);
      if (t) {
        const ids = Array.from(new Set([t.creatorEmployeeId, ...t.assigneeEmployeeIds, ...(t.reviewerEmployeeIds ?? [])].filter((x): x is string => Boolean(x))));
        return ids.map((id) => employeeById.get(id)).filter((e): e is NonNullable<typeof e> => Boolean(e));
      }
    }
    const creator = doc.creatorEmployeeId ? employeeById.get(doc.creatorEmployeeId) : undefined;
    return creator ? [creator] : [];
  };

  const describeContext = (doc: LinkedDoc): { label: string; folderId?: string; isProject?: boolean } => {
    const own = getOwnership(doc);
    let realParent = doc.parentId ? docsById.get(doc.parentId) : undefined;
    const seen = new Set<string>();
    while (realParent && isAutoTaskFolder(realParent) && !seen.has(realParent.id)) {
      seen.add(realParent.id);
      realParent = realParent.parentId ? docsById.get(realParent.parentId) : undefined;
    }

    if (currentFolder) {
      if (isSearching && realParent && realParent.id !== currentFolder.id) {
        return { label: realParent.name, folderId: realParent.id };
      }
      if (own.task) return { label: `งาน: ${own.task.title}` };
      return { label: 'เอกสารทั่วไปในโครงการ' };
    }

    if (own.project) {
      const targetFolderId = realParent?.id ?? own.project.docFolderId ?? undefined;
      const suffix = own.task ? ` · ${own.task.title}` : realParent && realParent.id !== own.project.docFolderId ? ` / ${realParent.name}` : '';
      return { label: `${own.project.title}${suffix}`, folderId: targetFolderId, isProject: true };
    }
    if (doc.scope !== 'ส่วนตัว' && doc.taskId) {
      const t = taskById.get(doc.taskId);
      return { label: t ? `งานเดี่ยว: ${t.title}` : 'งานเดี่ยว' };
    }
    if (realParent) {
      return { label: realParent.name, folderId: realParent.id };
    }
    return { label: 'ส่วนตัว / ทั่วไป' };
  };

  // Inside an open folder, render manually created subfolders as compact single-row Google-Drive pills (no repeated team avatars).
  // At Drive Home, render rich folder cards with team avatars so shared projects stand out clearly.
  const renderFolderCard = (folder: LinkedDoc, i: number) => {
    const linkedProj = projectByFolderId.get(folder.id);
    const counts = countFolderContents(folder.id, linkedProj?.id);
    const total = counts.files + counts.folders;
    const picked = selectionModeOn && selectedIds.has(folder.id);
    const writable = canWrite(folder);

    if (currentFolder) {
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
          className={`group relative flex items-center gap-2.5 px-3 py-2.5 rounded-xl border cursor-pointer select-none transition-all animate-[rise_.25s_both] ${
            picked
              ? 'border-brand bg-brand-soft shadow-[inset_0_0_0_1px_var(--color-brand)]'
              : 'border-slate-200/80 bg-[#F8FAFC] hover:bg-white hover:border-[#0066FF]/40'
          } ${draggedDocId === folder.id ? 'opacity-40' : ''} ${
            dragOverFolderId === folder.id ? 'outline outline-2 outline-brand -outline-offset-2 bg-brand-soft/40' : ''
          }`}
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
          <Folder size={18} className="text-[#0066FF] shrink-0" />
          <span className="min-w-0 flex-1">
            <b className="block text-[13.5px] font-semibold text-ink truncate group-hover:text-[#0066FF]">{folder.name}</b>
          </span>
          <span className="text-[11.5px] text-ink-3 tabular-nums shrink-0">{total > 0 ? `${total}` : 'ว่าง'}</span>
          <span className="-mr-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
            <DocCardMenu
              onOpenFolder={() => goToFolder(folder.id)}
              onEdit={writable ? () => openEdit(folder) : undefined}
              onDelete={writable ? () => askDelete(folder) : undefined}
            />
          </span>
        </div>
      );
    }

    const people = accessPeople(folder);
    const isShared = Boolean(linkedProj || folder.scope === 'โครงการ' || people.length > 1);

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
        className={`group relative flex flex-col justify-between gap-3 p-4 rounded-2xl border cursor-pointer select-none transition-all animate-[rise_.3s_both] ${
          picked
            ? 'border-brand bg-brand-soft shadow-[inset_0_0_0_1px_var(--color-brand)]'
            : 'border-slate-200/80 bg-[#F8FAFC] hover:bg-white hover:border-[#0066FF]/40 hover:shadow-[0_8px_24px_-12px_rgba(0,102,255,0.22)]'
        } ${draggedDocId === folder.id ? 'opacity-40' : ''} ${
          dragOverFolderId === folder.id ? 'outline outline-2 outline-brand -outline-offset-2 bg-brand-soft/40' : ''
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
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
            <span className="w-9 h-9 rounded-xl bg-[#E8F1FF] text-[#0066FF] group-hover:bg-[#0066FF] group-hover:text-white transition-colors flex items-center justify-center shrink-0">
              <Folder size={18} />
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isShared && people.length > 0 ? (
              <Tooltip content={`แชร์กับ: ${people.map((p) => p.nickname || p.name).join(', ')}`}>
                <span className="flex -space-x-1.5">
                  {people.slice(0, 4).map((p) => (
                    <span key={p.id} className="rounded-full ring-2 ring-[#F8FAFC] group-hover:ring-white">
                      {p.avatar ? (
                        <img src={p.avatar} alt="" className="w-6 h-6 rounded-full object-cover" />
                      ) : (
                        <EmployeeAvatar name={p.name} sizePx={24} />
                      )}
                    </span>
                  ))}
                  {people.length > 4 && (
                    <span className="w-6 h-6 rounded-full ring-2 ring-[#F8FAFC] group-hover:ring-white bg-slate-200 text-slate-700 text-[10px] font-bold flex items-center justify-center">
                      +{people.length - 4}
                    </span>
                  )}
                </span>
              </Tooltip>
            ) : (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-200/70 text-slate-600 text-[11px] font-medium">
                <Lock size={11} /> ส่วนตัว
              </span>
            )}
            <span className="-mr-1.5" onClick={(e) => e.stopPropagation()}>
              <DocCardMenu
                onOpenFolder={() => goToFolder(folder.id)}
                onEdit={writable ? () => openEdit(folder) : undefined}
                onDelete={writable ? () => askDelete(folder) : undefined}
              />
            </span>
          </div>
        </div>

        <div className="min-w-0">
          <b className="block text-[14.5px] font-bold text-ink truncate group-hover:text-[#0066FF] transition-colors">
            {folder.name}
          </b>
          <small className="block text-[12px] text-ink-3 mt-0.5">
            {total > 0 ? `${total} รายการ` : 'ว่าง'}
          </small>
        </div>
      </div>
    );
  };

  // Destination indicator / optional project picker inside create modals
  const renderDestinationField = () => {
    if (currentFolder) {
      return (
        <div className="flex items-center gap-2 text-xs text-slate-600 bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2.5">
          <Folder size={15} className="text-[#0066FF] shrink-0" />
          <span className="text-slate-500">เก็บในโฟลเดอร์:</span>
          <b className="text-slate-800 truncate">{currentFolder.name}</b>
        </div>
      );
    }

    if (accessibleProjects.length === 0) return null;

    return (
      <div>
        <label className="block text-[11.5px] font-bold text-slate-600 mb-1">
          ผูกกับโครงการ <span className="font-normal text-slate-500">(ไม่บังคับ — งานนอกโครงการเว้นไว้ได้เลย)</span>
        </label>
        <Dropdown<string>
          value={targetProjectId}
          onChange={setTargetProjectId}
          size="compact"
          options={[
            { value: '', label: 'ไม่ผูกโครงการ (ไฟล์ทั่วไป / ส่วนตัว)' },
            ...accessibleProjects.map((p) => ({ value: p.id, label: `โครงการ: ${p.title}` })),
          ]}
        />
      </div>
    );
  };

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
              {currentFolder ? `อัปโหลดเข้าโฟลเดอร์ "${currentFolder.name}"` : 'อัปโหลดเข้าเอกสาร Drive'}
            </p>
          </div>
        </div>
      )}

      {dropUploadError && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-[calc(92px+env(safe-area-inset-bottom))] sm:bottom-auto sm:top-4 z-50 bg-red-50 border border-red-200 text-red-600 text-xs font-semibold px-4 py-2.5 rounded-xl shadow-lg max-w-lg text-center">
          {dropUploadError}
        </div>
      )}

      {/* Top action bar: borderless back link on the left (when inside a folder) + action buttons on the right */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {currentFolder ? (
          <button
            type="button"
            onClick={() => goToFolder(currentFolder.parentId ?? null)}
            className="max-lg:hidden inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-ink-2 hover:text-[#0066FF] cursor-pointer transition-colors"
          >
            <ArrowLeft size={16} />
            <span>ย้อนกลับ</span>
          </button>
        ) : (
          <span />
        )}
        <div className="flex flex-wrap items-center gap-2 ml-auto">
          <button type="button" onClick={() => openAddMode('folder')} className={BTN}>
            <FolderPlus size={16} /> สร้างโฟลเดอร์
          </button>
          <button type="button" onClick={() => openAddMode('link')} className={BTN}>
            <Link2 size={16} /> แนบลิงก์
          </button>
          <button type="button" onClick={() => openAddMode('file')} className={BTN_PRI}>
            <Upload size={16} /> อัปโหลดไฟล์
          </button>
        </div>
      </div>

      <section className={`${CARD} overflow-hidden`} onContextMenu={openBgContextMenu}>
        {/* Header bar: Filter tabs (or Breadcrumbs when inside a folder) + Search & Sort */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 border-b border-line">
          {currentFolder ? (
            <div className="flex flex-wrap items-center gap-1.5 py-3 text-[13px] text-ink-3 min-w-0">
              <button
                type="button"
                onClick={() => goToFolder(null)}
                className="hover:text-ink font-semibold text-[#0066FF] cursor-pointer"
              >
                Drive
              </button>
              {breadcrumbChain.map((node, idx) => {
                const isLast = idx === breadcrumbChain.length - 1;
                return (
                  <React.Fragment key={node.id}>
                    <ChevronRight size={14} className="shrink-0" />
                    {isLast ? (
                      <b className="text-ink font-bold truncate max-w-[240px]">{node.name}</b>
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
              {currentProject && (
                <button
                  type="button"
                  onClick={() => goToProject(currentProject.id)}
                  className="ml-2 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-brand-soft text-[12px] font-semibold text-brand-ink hover:underline cursor-pointer"
                >
                  <span>ไปที่โครงการ</span>
                  <ArrowUpRight size={13} />
                </button>
              )}
            </div>
          ) : (
            <div role="tablist" aria-label="กรองเอกสาร" className="flex items-end gap-1 overflow-x-auto scrollbar-none">
              {DRIVE_FILTERS.map(({ value, label }) => {
                const active = driveFilter === value;
                return (
                  <button
                    key={value}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setDriveFilter(value);
                      setFilesPage(1);
                    }}
                    className={`px-3.5 py-3 text-[13.5px] font-semibold whitespace-nowrap cursor-pointer border-b-2 -mb-px transition-colors ${
                      active ? 'border-[#0066FF] text-[#0066FF]' : 'border-transparent text-ink-3 hover:text-ink'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 py-2 w-full lg:w-auto">
            <div className="relative flex-1 lg:flex-none lg:w-60">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-3 pointer-events-none" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => {
                  setSearchTerm(e.target.value);
                  setFilesPage(1);
                }}
                placeholder={currentFolder ? `ค้นหาใน ${currentFolder.name}...` : 'ค้นหาไฟล์หรือโฟลเดอร์...'}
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
              <Tooltip content="เลือกหลายรายการ">
                <button
                  type="button"
                  onClick={() => setSelectionModeOn(true)}
                  aria-label="เลือกหลายรายการ"
                  className={`${BTN_SM} w-9 px-0`}
                >
                  <CheckSquare size={15} />
                </button>
              </Tooltip>
            )}
          </div>
        </div>

        {/* ── SECTION 1: FOLDERS (Quick Access / Folder Cards, like Image 2) ── */}
        {shownFolders.length > 0 && (
          <TabFade
            swapKey={`folders-${currentFolderId ?? 'root'}-${driveFilter}-${isSearching ? 'q' : 'all'}`}
            className="px-4 pt-4 pb-3 space-y-2.5"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[12px] font-bold uppercase tracking-wider text-ink-3">
                {currentFolder ? `โฟลเดอร์ย่อย (${shownFolders.length})` : `โฟลเดอร์ (${shownFolders.length})`}
              </h3>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 2xl:grid-cols-4 gap-3">
              {shownFolders.map(renderFolderCard)}
            </div>
          </TabFade>
        )}

        {/* ── SECTION 2: ALL FILES (Directly below folders on the same page, like Image 2!) ── */}
        {shownFiles.length === 0 ? (
          shownFolders.length === 0 && (
            <div className="m-4 rounded-xl border border-dashed border-line-2 py-14 px-4 text-center space-y-1.5">
              <p className="text-[14px] font-semibold text-ink">
                {isSearching ? 'ไม่พบไฟล์หรือโฟลเดอร์ที่ตรงกับการค้นหา' : currentFolder ? 'ยังไม่มีไฟล์ในโฟลเดอร์นี้' : 'ยังไม่มีไฟล์ในหมวดนี้'}
              </p>
              {!isSearching && (
                <p className="text-[12.5px] text-ink-3">
                  กดปุ่ม <b>อัปโหลดไฟล์</b> ด้านบน หรือลากไฟล์จากเครื่องมาวางได้เลย
                </p>
              )}
            </div>
          )
        ) : (
          <div className={shownFolders.length > 0 ? 'mt-1 border-t border-line' : ''}>
            {/* Inside a folder the table's own "ชื่อไฟล์" header says it all — no "ไฟล์ในโฟลเดอร์ (n)" (ผู้ใช้ 2569-12-21). */}
            {(isSearching || !currentFolder) ? (
              <div className="px-4 pt-3.5 pb-2 flex items-center justify-between">
                <h3 className="text-[12px] font-bold uppercase tracking-wider text-ink-3">
                  {isSearching
                    ? `ไฟล์ที่พบ (${shownFiles.length})`
                    : driveFilter === 'recent'
                      ? `ไฟล์ล่าสุดทั้งหมด (${shownFiles.length})`
                      : `ไฟล์นอกโฟลเดอร์ (${shownFiles.length})`}
                </h3>
              </div>
            ) : <div className="pt-1" />}

            {/* Desktop table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full table-fixed text-left text-[13px] min-w-[720px]">
                <colgroup>
                  {selectionModeOn && <col style={{ width: 44 }} />}
                  <col style={{ width: '37%' }} />
                  <col style={{ width: '23%' }} />
                  <col style={{ width: '15%' }} />
                  <col style={{ width: '15%' }} />
                  <col style={{ width: '10%' }} />
                  <col style={{ width: 80 }} />
                </colgroup>
                <thead>
                  <tr className="text-[11.5px] font-semibold text-ink-3 border-b border-line">
                    {selectionModeOn && (
                      <th className="px-3 py-2">
                        <span className="sr-only">เลือก</span>
                      </th>
                    )}
                    <th className="px-4 py-2">ชื่อไฟล์</th>
                    <th className="px-3 py-2 text-center">{currentFolder ? 'ที่มา / งาน' : 'โครงการ / ที่มา'}</th>
                    <th className="px-3 py-2 text-center">ผู้เกี่ยวข้อง</th>
                    <th className="px-3 py-2 text-center">แก้ไขล่าสุด</th>
                    <th className="px-3 py-2 text-center">ขนาด</th>
                    <th className="px-3 py-2">
                      <span className="sr-only">การกระทำ</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {pagedFiles.map((doc) => {
                    const { Icon, color } = getItemVisual(doc);
                    const people = accessPeople(doc);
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
                        className={`cursor-pointer select-none transition-colors ${
                          markedDocId === doc.id ? 'bg-[#EEF5FF]' : 'hover:bg-[#F5F9FF]'
                        } ${draggedDocId === doc.id ? 'opacity-40' : ''}`}
                      >
                        {selectionModeOn && (
                          <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>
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
                        <td className="px-4 py-3">
                          <span className="flex items-center gap-3 min-w-0">
                            {doc.kind === 'link' && doc.url ? (
                              <LinkThumb url={doc.url} size={32} />
                            ) : doc.kind === 'file' && doc.fileDataUrl && isImageDoc(doc) ? (
                              <img src={doc.fileDataUrl} alt="" loading="lazy" className="w-8 h-8 rounded-lg object-cover shrink-0 bg-slate-100" />
                            ) : (
                              <span className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
                                <Icon size={17} className={color} />
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openDoc(doc);
                              }}
                              className="font-semibold text-ink truncate text-left hover:text-[#0066FF] hover:underline underline-offset-2 cursor-pointer"
                            >
                              {doc.name}
                            </button>
                          </span>
                        </td>
                        <td className="px-3 py-3 text-ink-3 truncate text-center">
                          {ctx.folderId ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                goToFolder(ctx.folderId!);
                              }}
                              className={`inline-flex items-center justify-center gap-1 max-w-full px-2 py-0.5 rounded-md text-[12px] font-medium truncate hover:underline cursor-pointer ${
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
                        <td className="px-3 py-3">
                          {people.length > 1 ? (
                            <Tooltip content={people.map((p) => p.nickname || p.name).join(', ')}>
                              <span className="flex items-center justify-center -space-x-1.5">
                                {people.slice(0, 3).map((p) => (
                                  <span key={p.id} className="rounded-full ring-2 ring-white">
                                    {p.avatar ? (
                                      <img src={p.avatar} alt="" className="w-6 h-6 rounded-full object-cover" />
                                    ) : (
                                      <EmployeeAvatar name={p.name} sizePx={24} />
                                    )}
                                  </span>
                                ))}
                                {people.length > 3 && (
                                  <span className="w-6 h-6 rounded-full ring-2 ring-white bg-slate-100 text-slate-600 text-[10px] font-bold flex items-center justify-center">
                                    +{people.length - 3}
                                  </span>
                                )}
                              </span>
                            </Tooltip>
                          ) : (
                            <span className="flex items-center justify-center gap-1.5 min-w-0">
                              {creator?.avatar ? (
                                <img src={creator.avatar} alt="" className="w-6 h-6 rounded-full object-cover shrink-0" />
                              ) : (
                                <EmployeeAvatar name={creator ? creator.name : doc.updatedBy || '?'} sizePx={24} />
                              )}
                              <span className="text-ink truncate text-[12.5px]">
                                {creator ? (creator.id === currentUserId ? 'คุณ' : creator.nickname || creator.name) : doc.updatedBy}
                              </span>
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-ink-3 whitespace-nowrap text-center text-[12.5px]">
                          {formatThaiDateTimeShort(doc.lastUpdated)}
                        </td>
                        <td className="px-3 py-3 text-ink-3 tabular-nums whitespace-nowrap text-center text-[12.5px]">
                          {doc.kind === 'file' && doc.fileSize ? formatFileSize(doc.fileSize) : doc.kind === 'link' ? 'ลิงก์' : '—'}
                        </td>
                        <td className="px-3 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                          <div className="inline-flex items-center justify-end gap-0.5">
                            {doc.kind === 'file' && doc.fileDataUrl && (
                              <Tooltip content="ดาวน์โหลด">
                                <button
                                  type="button"
                                  onClick={() => openFile(doc)}
                                  aria-label="ดาวน์โหลด"
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                                >
                                  <Download size={15} />
                                </button>
                              </Tooltip>
                            )}
                            {doc.kind === 'link' && doc.url && (
                              <Tooltip content="คัดลอกลิงก์">
                                <button
                                  type="button"
                                  onClick={() => copyToClipboard(doc.url!, doc.id)}
                                  aria-label="คัดลอกลิงก์"
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                                >
                                  {copiedId === doc.id ? <Check size={15} className="text-emerald-600" /> : <Link2 size={15} />}
                                </button>
                              </Tooltip>
                            )}
                            <DocCardMenu
                              onEdit={writable ? () => openEdit(doc) : undefined}
                              onOpenFile={doc.kind === 'file' ? () => openFile(doc) : undefined}
                              onOpenLink={doc.kind === 'link' && doc.url ? () => openDoc(doc) : undefined}
                              onCopyLink={doc.kind === 'link' && doc.url ? () => copyToClipboard(doc.url!, doc.id) : undefined}
                              onDelete={writable ? () => askDelete(doc) : undefined}
                              copied={copiedId === doc.id}
                            />
                          </div>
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
                    {doc.kind === 'link' && doc.url ? (
                      <LinkThumb url={doc.url} size={36} />
                    ) : doc.kind === 'file' && doc.fileDataUrl && isImageDoc(doc) ? (
                      <img src={doc.fileDataUrl} alt="" loading="lazy" className="w-9 h-9 rounded-lg object-cover shrink-0 bg-slate-100" />
                    ) : (
                      <span className="w-9 h-9 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
                        <Icon size={19} className={color} />
                      </span>
                    )}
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
          </div>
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
                <Link2 size={15} className="text-emerald-600" /> แนบลิงก์
              </button>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}

      {/* Create modal (สร้างโฟลเดอร์ / อัปโหลดไฟล์ / แนบลิงก์) */}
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
                    <div>
                      <label className="block text-[11.5px] font-bold text-slate-600 mb-1">ชื่อโฟลเดอร์ *</label>
                      <input
                        type="text"
                        required
                        autoFocus
                        placeholder="เช่น เอกสารฝ่ายการตลาด, งานออกแบบ"
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        onBlur={handleNameBlur}
                        className="w-full p-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:border-[#0066FF]"
                      />
                      {createRenameNotice && <p className="text-xs font-semibold text-[#0066FF] mt-1.5">{createRenameNotice}</p>}
                    </div>
                    {renderDestinationField()}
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
                        disabled={!newName.trim() || isSubmittingCreate}
                        className={`px-5 py-2 rounded-xl text-xs font-bold transition-colors ${
                          newName.trim() && !isSubmittingCreate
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
                    {renderDestinationField()}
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
                        disabled={!newName.trim() || !pickedFile || isSubmittingCreate}
                        className={`px-5 py-2 rounded-xl text-xs font-bold transition-colors ${
                          newName.trim() && pickedFile && !isSubmittingCreate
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
                    {renderDestinationField()}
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
                        disabled={!newName.trim() || !newUrl.trim() || isSubmittingCreate}
                        className={`px-5 py-2 rounded-xl text-xs font-bold transition-colors ${
                          newName.trim() && newUrl.trim() && !isSubmittingCreate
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

      {/* Rename / Edit Link modal */}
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

      {/* Preview modal */}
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
                    className="px-4 py-2 border border-slate-200 text-slate-600 rounded-xl text-xs font-semibold cursor-pointer hover:bg-slate-50"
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
        <div className="fixed left-1/2 -translate-x-1/2 bottom-[calc(92px+env(safe-area-inset-bottom))] sm:bottom-auto sm:top-4 z-50 max-w-[calc(100vw-2rem)]">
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
