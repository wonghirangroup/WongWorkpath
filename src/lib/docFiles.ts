import { Archive, File as FileIcon, FileSpreadsheet, FileText, Folder, Image as ImageIcon, Link2, Monitor } from 'lucide-react';
import type { LinkedDoc } from '../types';
import type { ProjectTaskItem } from '../components/projectBoard/types';

// Small file helpers shared by เอกสาร Drive (DocVault) and the task / meeting forms.
// Kept out of DocVault.tsx (2569-12-03) so opening a task popup doesn't pull the whole Drive page into the first download.

// 3MB raw-file cap — base64 inflates ~33% on top of that.
export const MAX_FILE_BYTES = 3 * 1024 * 1024;

export function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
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

export function getFileExtension(name: string): string {
  const match = name.match(/\.([a-zA-Z0-9]+)$/);
  return match ? match[1].toLowerCase() : '';
}

// Small icon + accent color per item — for files, matches the actual extension/mime type (PDF, image,
// Word, Excel, ...) rather than one generic icon. Typed against just the fields it reads, so a
// picked-but-not-yet-uploaded browser File can use it too.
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

// Files/links attached to the task itself (tagged with its id, or inside its own Drive folder) —
// not the ones sent with a submission, which TaskWorkflowView lists with the submission.
export function attachedFilesOf(task: ProjectTaskItem, documents: LinkedDoc[]): LinkedDoc[] {
  const submitted = new Set(task.submissionFileIds ?? []);
  const inFolder = new Set<string>();
  const queue = documents.filter((d) => d.kind === 'folder' && d.taskId === task.id).map((d) => d.id);
  while (queue.length) {
    const folderId = queue.shift() as string;
    documents.filter((d) => d.parentId === folderId).forEach((child) => {
      if (child.taskId && child.taskId !== task.id) return;
      if (child.kind === 'folder') queue.push(child.id);
      else inFolder.add(child.id);
    });
  }
  return documents.filter((d) => d.kind !== 'folder' && !submitted.has(d.id) && (d.taskId === task.id || inFolder.has(d.id)));
}
