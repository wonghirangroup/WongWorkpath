import { Router } from 'express';
import type { RowDataPacket } from 'mysql2';
import { pool, withTransaction } from '../db.ts';
import { sendLineForNotification } from '../lib/line.ts';
import { nowBangkokDateTime } from '../lib/datetime.ts';
import { newId } from '../lib/ids.ts';
import { canOverrideActor } from '../lib/ownership.ts';
import { dissolveTaskFolderDoc, ensureTaskFolderDoc, renameTaskFolderDoc } from '../lib/taskFolderDrive.ts';

// โฟลเดอร์งานในโครงการ (sql/076) — mounted on /api/projects next to projectsRouter.
//  · Lists, creates, renames, and deletes folders inside a project's "งาน" tab.
//  · Deleting a folder ungroups its tasks (folder_id = NULL) rather than deleting tasks.
//  · Creating a folder notifies the project owner(s) so they know a new topic folder was added.
export const projectFoldersRouter = Router();

const SERVER_ERROR = { message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' };
const NEW_FOLDER_TITLE = 'มีหัวข้อโฟลเดอร์ใหม่ในโครงการ';

interface FolderRow extends RowDataPacket {
  id: string;
  project_id: string;
  name: string;
  sort_order: number;
  created_by: string | null;
  created_at: string;
}

function toFolder(r: FolderRow) {
  return {
    id: r.id,
    projectId: r.project_id,
    name: r.name,
    sortOrder: Number(r.sort_order ?? 0),
    createdBy: r.created_by ?? undefined,
    createdAt: r.created_at,
  };
}

interface FolderProject {
  id: string;
  title: string;
  status: string;
  owners: string[];
  members: string[];
}

async function loadProject(id: string): Promise<FolderProject | null> {
  const [[p]] = await pool.query<RowDataPacket[]>(
    'SELECT id, title, status, owner_employee_ids, member_employee_ids FROM project WHERE id = ?',
    [id]
  );
  if (!p) return null;
  return {
    id: p.id,
    title: p.title,
    status: p.status,
    owners: p.owner_employee_ids ? JSON.parse(p.owner_employee_ids) : [],
    members: p.member_employee_ids ? JSON.parse(p.member_employee_ids) : [],
  };
}

projectFoldersRouter.get('/:id/folders', async (req, res) => {
  try {
    const [rows] = await pool.query<FolderRow[]>(
      'SELECT id, project_id, name, sort_order, created_by, created_at FROM project_task_folder WHERE project_id = ? ORDER BY sort_order ASC, created_at ASC',
      [req.params.id]
    );
    res.json(rows.map(toFolder));
  } catch (err) {
    // Gracefully return empty list if migration 076 hasn't been applied yet.
    if ((err as { errno?: number })?.errno === 1146) return res.json([]);
    console.error('GET /api/projects/:id/folders failed:', err);
    res.status(500).json(SERVER_ERROR);
  }
});

projectFoldersRouter.post('/:id/folders', async (req, res) => {
  const me = req.actorId as string;
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  if (!name) return res.status(400).json({ message: 'กรุณาระบุชื่อโฟลเดอร์' });
  if (name.length > 200) return res.status(400).json({ message: 'ชื่อโฟลเดอร์ยาวเกินไป' });

  try {
    const p = await loadProject(req.params.id);
    if (!p) return res.status(404).json({ message: 'ไม่พบโครงการ' });
    if (['completed', 'cancelled'].includes(p.status)) return res.status(409).json({ message: 'โครงการนี้ปิดแล้ว' });
    if (![...p.owners, ...p.members].includes(me) && !(await canOverrideActor(me))) {
      return res.status(403).json({ message: 'เฉพาะทีมโครงการ' });
    }

    const [[dup]] = await pool.query<RowDataPacket[]>(
      'SELECT id FROM project_task_folder WHERE project_id = ? AND LOWER(TRIM(name)) = LOWER(?) LIMIT 1',
      [p.id, name]
    );
    if (dup) return res.status(409).json({ message: 'มีโฟลเดอร์ชื่อนี้อยู่แล้วในโครงการ' });

    const [[maxRow]] = await pool.query<RowDataPacket[]>(
      'SELECT COALESCE(MAX(sort_order), -1) AS m FROM project_task_folder WHERE project_id = ?',
      [p.id]
    );
    const id = newId('PFLD');
    const now = nowBangkokDateTime();
    const sortOrder = Number(maxRow?.m ?? -1) + 1;

    await pool.query(
      'INSERT INTO project_task_folder (id, project_id, name, sort_order, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [id, p.id, name, sortOrder, me, now]
    );
    // Its Drive folder, inside the project's Drive folder — made automatically (ผู้ใช้ 2569-12-21).
    await ensureTaskFolderDoc(id, me).catch((e) => console.error('task folder → Drive folder failed:', e));

    // Notify project owner(s) when someone adds a new topic folder.
    try {
      const message = `โฟลเดอร์ "${name}" ในโครงการ "${p.title}"`;
      for (const target of new Set(p.owners.filter((x) => x && x !== me))) {
        const nid = newId('notif');
        await pool.query(
          `INSERT INTO notification (id, target_employee_id, title, message, type, category, link_type, link_id, is_read, created_at)
           VALUES (?, ?, ?, ?, 'info', 'assignment', 'project', ?, FALSE, ?)`,
          [nid, target, NEW_FOLDER_TITLE, message, p.id, now]
        );
        void sendLineForNotification({ id: nid, targetEmployeeId: target, title: NEW_FOLDER_TITLE, message, category: 'assignment', actorId: me });
      }
    } catch (notifyErr) {
      console.error('POST /api/projects/:id/folders notification failed:', notifyErr);
    }

    res.status(201).json({ id, projectId: p.id, name, sortOrder, createdBy: me, createdAt: now });
  } catch (err) {
    if ((err as { errno?: number; code?: string })?.errno === 1062 || (err as { code?: string })?.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'มีโฟลเดอร์ชื่อนี้อยู่แล้วในโครงการ' });
    }
    console.error('POST /api/projects/:id/folders failed:', err);
    res.status(500).json(SERVER_ERROR);
  }
});

projectFoldersRouter.patch('/:id/folders/:folderId', async (req, res) => {
  const me = req.actorId as string;
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  if (!name) return res.status(400).json({ message: 'กรุณาระบุชื่อโฟลเดอร์' });
  if (name.length > 200) return res.status(400).json({ message: 'ชื่อโฟลเดอร์ยาวเกินไป' });

  try {
    const p = await loadProject(req.params.id);
    if (!p) return res.status(404).json({ message: 'ไม่พบโครงการ' });
    if (['completed', 'cancelled'].includes(p.status)) return res.status(409).json({ message: 'โครงการนี้ปิดแล้ว' });
    if (![...p.owners, ...p.members].includes(me) && !(await canOverrideActor(me))) {
      return res.status(403).json({ message: 'เฉพาะทีมโครงการ' });
    }

    const [[existing]] = await pool.query<FolderRow[]>(
      'SELECT id, project_id, name, sort_order, created_by, created_at FROM project_task_folder WHERE id = ? AND project_id = ?',
      [req.params.folderId, req.params.id]
    );
    if (!existing) return res.status(404).json({ message: 'ไม่พบโฟลเดอร์นี้' });
    if (existing.created_by !== me && !p.owners.includes(me) && !(await canOverrideActor(me))) {
      return res.status(403).json({ message: 'แก้ไขได้เฉพาะคนสร้างโฟลเดอร์หรือเจ้าของโครงการ' });
    }

    const [[dup]] = await pool.query<RowDataPacket[]>(
      'SELECT id FROM project_task_folder WHERE project_id = ? AND id <> ? AND LOWER(TRIM(name)) = LOWER(?) LIMIT 1',
      [req.params.id, req.params.folderId, name]
    );
    if (dup) return res.status(409).json({ message: 'มีโฟลเดอร์ชื่อนี้อยู่แล้วในโครงการ' });

    await pool.query('UPDATE project_task_folder SET name = ? WHERE id = ?', [name, existing.id]);
    try {
      const [[link]] = await pool.query<RowDataPacket[]>('SELECT doc_folder_id FROM project_task_folder WHERE id = ?', [existing.id]);
      await renameTaskFolderDoc(link?.doc_folder_id, name);
    } catch (e) { console.error('rename Drive folder failed:', e); }
    res.json(toFolder({ ...existing, name }));
  } catch (err) {
    if ((err as { errno?: number; code?: string })?.errno === 1062 || (err as { code?: string })?.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'มีโฟลเดอร์ชื่อนี้อยู่แล้วในโครงการ' });
    }
    console.error('PATCH /api/projects/:id/folders/:folderId failed:', err);
    res.status(500).json(SERVER_ERROR);
  }
});

projectFoldersRouter.delete('/:id/folders/:folderId', async (req, res) => {
  const me = req.actorId as string;
  try {
    const p = await loadProject(req.params.id);
    if (!p) return res.status(404).json({ message: 'ไม่พบโครงการ' });
    if (['completed', 'cancelled'].includes(p.status)) return res.status(409).json({ message: 'โครงการนี้ปิดแล้ว' });

    const [[existing]] = await pool.query<RowDataPacket[]>(
      'SELECT id, created_by, doc_folder_id FROM project_task_folder WHERE id = ? AND project_id = ?',
      [req.params.folderId, req.params.id]
    );
    if (!existing) return res.status(404).json({ message: 'ไม่พบโฟลเดอร์นี้' });
    if (existing.created_by !== me && !p.owners.includes(me) && !(await canOverrideActor(me))) {
      return res.status(403).json({ message: 'ลบได้เฉพาะคนสร้างโฟลเดอร์หรือเจ้าของโครงการ' });
    }

    await withTransaction(async (conn) => {
      await conn.query('UPDATE project_task SET folder_id = NULL WHERE project_id = ? AND folder_id = ?', [req.params.id, existing.id]);
      await conn.query('DELETE FROM project_task_folder WHERE id = ?', [existing.id]);
    });
    // Its tasks are outside now — so are their files (ผู้ใช้ 2569-12-21).
    await dissolveTaskFolderDoc(existing.doc_folder_id, p.id).catch((e) => console.error('dissolve Drive folder failed:', e));
    res.json({ deleted: existing.id });
  } catch (err) {
    console.error('DELETE /api/projects/:id/folders/:folderId failed:', err);
    res.status(500).json(SERVER_ERROR);
  }
});
