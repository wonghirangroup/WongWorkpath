import type { RowDataPacket } from 'mysql2';
import { pool } from '../db.ts';
import { nowBangkokDateTime } from './datetime.ts';
import { newId } from './ids.ts';
import { freeDocName } from './docNames.ts';

// Each โฟลเดอร์งาน (project_task_folder) has its own Drive folder inside the project's Drive folder, made
// automatically (ผู้ใช้ 2569-12-21 — no tick box). Files of a task in that folder live there; files of a task
// outside any folder live at the top of the project's Drive folder.

async function insertFolder(name: string, parentId: string | null, projectId: string, creatorId: string | null, note: string): Promise<string> {
  const id = newId('DOC');
  const now = nowBangkokDateTime();
  await pool.query(
    `INSERT INTO document
       (id, name, kind, parent_id, url, file_data_url, file_mime_type, file_size, scope, project_id,
        task_id, creator_employee_id, version, last_updated, updated_by, history, created_at, updated_at)
     VALUES (?, ?, 'folder', ?, NULL, NULL, NULL, NULL, 'โครงการ', ?, NULL, ?, 1, ?, '', ?, ?, ?)`,
    [id, name, parentId, projectId, creatorId, now, JSON.stringify([{ version: 1, updatedBy: '', date: now, note }]), now, now],
  );
  return id;
}

async function folderExists(id: string | null | undefined): Promise<boolean> {
  if (!id) return false;
  const [[row]] = await pool.query<RowDataPacket[]>(`SELECT id FROM document WHERE id = ? AND kind = 'folder'`, [id]);
  return Boolean(row);
}

/** The project's Drive folder — created when the project doesn't have one yet. */
export async function ensureProjectDocRoot(projectId: string, creatorId: string | null): Promise<string | null> {
  const [[p]] = await pool.query<RowDataPacket[]>('SELECT id, title, doc_folder_id FROM project WHERE id = ?', [projectId]);
  if (!p) return null;
  if (await folderExists(p.doc_folder_id)) return String(p.doc_folder_id);
  const id = await insertFolder(String(p.title || 'เอกสารโครงการ').trim(), null, projectId, creatorId, 'สร้างโฟลเดอร์เอกสารโครงการอัตโนมัติ');
  await pool.query('UPDATE project SET doc_folder_id = ? WHERE id = ?', [id, projectId]);
  return id;
}

/** The Drive folder of a โฟลเดอร์งาน — created (inside the project's Drive folder) when missing. */
export async function ensureTaskFolderDoc(folderId: string, creatorId: string | null): Promise<string | null> {
  const [[f]] = await pool.query<RowDataPacket[]>('SELECT id, project_id, name, created_by, doc_folder_id FROM project_task_folder WHERE id = ?', [folderId]);
  if (!f) return null;
  if (await folderExists(f.doc_folder_id)) return String(f.doc_folder_id);
  const root = await ensureProjectDocRoot(String(f.project_id), creatorId ?? f.created_by ?? null);
  const id = await insertFolder(String(f.name), root, String(f.project_id), creatorId ?? f.created_by ?? null, 'สร้างคู่กับโฟลเดอร์งาน');
  await pool.query('UPDATE project_task_folder SET doc_folder_id = ? WHERE id = ?', [id, folderId]);
  return id;
}

/** Where a project task's files belong: its โฟลเดอร์งาน's Drive folder, else the project's Drive folder. */
export async function taskDocHome(taskId: string): Promise<{ projectId: string; home: string | null } | null> {
  const [[t]] = await pool.query<RowDataPacket[]>('SELECT project_id, folder_id FROM project_task WHERE id = ?', [taskId]);
  if (!t?.project_id) return null;
  const projectId = String(t.project_id);
  const home = t.folder_id ? await ensureTaskFolderDoc(String(t.folder_id), null) : await ensureProjectDocRoot(projectId, null);
  return { projectId, home };
}

/** The Drive folders this feature manages for a project: its Drive folder + every โฟลเดอร์งาน's folder. */
async function managedFolders(projectId: string): Promise<string[]> {
  const [[p]] = await pool.query<RowDataPacket[]>('SELECT doc_folder_id FROM project WHERE id = ?', [projectId]);
  const [rows] = await pool.query<RowDataPacket[]>('SELECT doc_folder_id FROM project_task_folder WHERE project_id = ? AND doc_folder_id IS NOT NULL', [projectId]);
  return [p?.doc_folder_id, ...rows.map((r) => r.doc_folder_id)].filter((x): x is string => typeof x === 'string' && !!x);
}

async function moveDoc(r: RowDataPacket, parentId: string, projectId: string): Promise<void> {
  const name = r.kind === 'folder' ? String(r.name)
    : await freeDocName(String(r.name), { parentId, projectId, taskId: r.task_id ?? null, scope: 'โครงการ', creatorId: null }, [String(r.id)]);
  await pool.query('UPDATE document SET parent_id = ?, name = ?, updated_at = ? WHERE id = ?', [parentId, name, nowBangkokDateTime(), r.id]);
}

/** A task changed โฟลเดอร์งาน — its files (and its subtasks') follow it in Drive. Files someone filed
 *  somewhere else by hand are left where they are; only the managed spots are moved. */
export async function relocateTaskDocs(taskId: string): Promise<void> {
  const where = await taskDocHome(taskId);
  if (!where?.home) return;
  const managed = (await managedFolders(where.projectId)).filter((id) => id !== where.home);
  if (managed.length === 0) return;
  const [subs] = await pool.query<RowDataPacket[]>('SELECT id FROM project_task WHERE parent_task_id = ?', [taskId]);
  const taskIds = [taskId, ...subs.map((r) => String(r.id))];
  const [docs] = await pool.query<RowDataPacket[]>(
    'SELECT id, name, kind, task_id FROM document WHERE task_id IN (?) AND project_id = ? AND parent_id IN (?)',
    [taskIds, where.projectId, managed]);
  for (const d of docs) await moveDoc(d, where.home, where.projectId);
}

/** A โฟลเดอร์งาน was deleted — its tasks move outside, so everything in its Drive folder moves out to the
 *  project's Drive folder and the emptied folder goes (ผู้ใช้ 2569-12-21). */
export async function dissolveTaskFolderDoc(docFolderId: string | null | undefined, projectId: string): Promise<void> {
  if (!(await folderExists(docFolderId))) return;
  const root = await ensureProjectDocRoot(projectId, null);
  if (!root || root === docFolderId) return;
  const [kids] = await pool.query<RowDataPacket[]>('SELECT id, name, kind, task_id FROM document WHERE parent_id = ?', [docFolderId]);
  for (const k of kids) await moveDoc(k, root, projectId);
  await pool.query('DELETE FROM document WHERE id = ? AND kind = \'folder\' AND NOT EXISTS (SELECT 1 FROM (SELECT id FROM document WHERE parent_id = ?) x)', [docFolderId, docFolderId]);
}

/** A โฟลเดอร์งาน was renamed — its Drive folder takes the same name. */
export async function renameTaskFolderDoc(docFolderId: string | null | undefined, name: string): Promise<void> {
  if (!docFolderId) return;
  await pool.query(`UPDATE document SET name = ?, updated_at = ? WHERE id = ? AND kind = 'folder'`, [name, nowBangkokDateTime(), docFolderId]);
}
