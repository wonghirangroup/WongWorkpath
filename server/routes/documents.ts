import { Router } from 'express';
import type { RowDataPacket } from 'mysql2';
import { pool } from '../db.ts';
import { nowBangkokDateTime } from '../lib/datetime.ts';
import { newId } from '../lib/ids.ts';
import { loadActorContext, canSeeDocument, canAddToProject } from '../lib/access.ts';
import { meetingDocIdsVisibleTo } from './meetings.ts';
import { freeDocName } from '../lib/docNames.ts';
import { taskDocHome } from '../lib/taskFolderDrive.ts';

export const documentsRouter = Router();

// Files on a งานเดี่ยว (no project — attached at creation or sent with a submission) open only for the people ON
// that task: its creator, doers, reviewers and the executive who handed it down (a private task: creator + doers).
// Not the whole company (ผู้ใช้ 11 ธ.ค. 2569: เรื่องความเป็นส่วนตัว). Read only — editing/deleting stays with the uploader.
async function taskDocIdsVisibleTo(me: string): Promise<Set<string>> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT d.id, t.visibility, t.creator_employee_id, t.assignee_employee_ids, t.reviewer_employee_ids, t.from_executive_id
       FROM document d JOIN project_task t ON t.id = d.task_id
      WHERE d.project_id IS NULL AND d.scope <> 'ส่วนตัว'`
  );
  const ids = new Set<string>();
  for (const r of rows) {
    const doers: string[] = r.assignee_employee_ids ? JSON.parse(r.assignee_employee_ids) : [];
    const reviewers: string[] = r.reviewer_employee_ids ? JSON.parse(r.reviewer_employee_ids) : [];
    const onTask = r.creator_employee_id === me || doers.includes(me)
      || (r.visibility !== 'private' && (reviewers.includes(me) || r.from_executive_id === me));
    if (onTask) ids.add(r.id);
  }
  return ids;
}

export interface DocumentRowDb extends RowDataPacket {
  id: string;
  name: string;
  kind: 'folder' | 'file' | 'link';
  parent_id: string | null;
  url: string | null;
  file_data_url: string | null;
  file_mime_type: string | null;
  file_size: number | null;
  scope: 'ส่วนตัว' | 'โครงการ';
  project_id: string | null;
  task_id: string | null;
  creator_employee_id: string | null;
  version: number;
  last_updated: string;
  updated_by: string;
  history: string | null;
}

export function toLinkedDoc(r: DocumentRowDb) {
  return {
    id: r.id,
    name: r.name,
    kind: r.kind,
    parentId: r.parent_id,
    url: r.url ?? undefined,
    fileDataUrl: r.file_data_url ?? undefined,
    fileMimeType: r.file_mime_type ?? undefined,
    fileSize: r.file_size ?? undefined,
    scope: r.scope,
    projectId: r.project_id ?? undefined,
    taskId: r.task_id ?? undefined,
    creatorEmployeeId: r.creator_employee_id ?? undefined,
    version: r.version,
    lastUpdated: r.last_updated,
    updatedBy: r.updated_by,
    history: r.history ? JSON.parse(r.history) : [],
  };
}

export const SELECT_FIELDS = `id, name, kind, parent_id, url, file_data_url, file_mime_type, file_size, scope, project_id, task_id, creator_employee_id, version, last_updated, updated_by, history`;
const SERVER_ERROR = { message: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' };

// A doc scoped 'ส่วนตัว' is visible only to whoever created it — never shared, regardless of
// project involvement. A doc scoped 'โครงการ' is visible only to people "รับผิดชอบ" that specific
// project, meaning its current owners (ผู้รับผิดชอบหลัก) or members (ผู้รับผิดชอบร่วม) — matches the
// same vocabulary the rest of the app already uses for "who's on this project." ผู้บริหาร sees
// every project's docs regardless of membership — still only their own personal-scope docs.
documentsRouter.get('/', async (req, res) => {
  try {
    const ctx = await loadActorContext(req.actorId!);
    const [rows] = await pool.query<DocumentRowDb[]>(`SELECT ${SELECT_FIELDS} FROM document ORDER BY created_at ASC`);
    // บันทึกการประชุม (sql/061): files attached to the notes of a meeting you can see open for you too (read only —
    // editing/deleting still follows canSeeDocument below).
    const viaMeeting = await meetingDocIdsVisibleTo(req.actorId!);
    const viaTask = await taskDocIdsVisibleTo(req.actorId!);
    res.json(rows.filter((r) => canSeeDocument(ctx, r) || viaMeeting.has(r.id) || viaTask.has(r.id)).map(toLinkedDoc));
  } catch (err) {
    console.error('GET /api/documents failed:', err);
    res.status(500).json(SERVER_ERROR);
  }
});

documentsRouter.post('/', async (req, res) => {
  const d = req.body ?? {};
  if (!d.name || typeof d.name !== 'string' || !d.name.trim()) {
    return res.status(400).json({ message: 'กรุณาระบุชื่อ' });
  }
  if (!['folder', 'file', 'link'].includes(d.kind)) {
    return res.status(400).json({ message: 'ประเภทเอกสารไม่ถูกต้อง' });
  }
  const scope = d.scope === 'โครงการ' ? 'โครงการ' : 'ส่วนตัว';
  const projectId = scope === 'โครงการ' && typeof d.projectId === 'string' && d.projectId ? d.projectId : null;

  try {
    const ctx = await loadActorContext(req.actorId!);
    const [[existingProject]] = projectId
      ? await pool.query<RowDataPacket[]>('SELECT id, title, doc_folder_id FROM project WHERE id = ?', [projectId])
      : [[]];
    if (scope === 'โครงการ' && !canAddToProject(ctx, projectId)) {
      if (existingProject) {
        return res.status(403).json({ message: 'เพิ่มเอกสารได้เฉพาะโครงการที่คุณรับผิดชอบ' });
      }
    }

    const now = nowBangkokDateTime();
    let effectiveParentId: string | null = d.parentId || null;
    let autoProjectFolder: ReturnType<typeof toLinkedDoc> | undefined;

    if (scope === 'โครงการ' && existingProject) {
      let rootFolderRow: DocumentRowDb | undefined;
      if (existingProject.doc_folder_id) {
        const [[found]] = await pool.query<DocumentRowDb[]>(
          `SELECT ${SELECT_FIELDS} FROM document WHERE id = ?`,
          [existingProject.doc_folder_id],
        );
        rootFolderRow = found;
      }

      // Opening "เอกสารโครงการ" on a project without a Drive folder yet: idempotently ensure the project's single root folder.
      if (d.ensureProjectRoot === true && d.kind === 'folder') {
        if (rootFolderRow) {
          return res.status(200).json({ ...toLinkedDoc(rootFolderRow), linkedProjectId: existingProject.id });
        }
        const rootId = newId('DOC');
        const folderName = String(existingProject.title || d.name).trim();
        await pool.query(
          `INSERT INTO document
             (id, name, kind, parent_id, url, file_data_url, file_mime_type, file_size, scope, project_id,
              task_id, creator_employee_id, version, last_updated, updated_by, history, created_at, updated_at)
           VALUES (?, ?, 'folder', NULL, NULL, NULL, NULL, NULL, 'โครงการ', ?, NULL, ?, 1, ?, ?, ?, ?, ?)`,
          [
            rootId, folderName, existingProject.id, req.actorId, d.lastUpdated || now, d.updatedBy || '',
            JSON.stringify([{ version: 1, updatedBy: d.updatedBy || '', date: d.lastUpdated || now, note: 'สร้างโฟลเดอร์เอกสารโครงการ' }]),
            now, now,
          ],
        );
        await pool.query('UPDATE project SET doc_folder_id = ? WHERE id = ?', [rootId, existingProject.id]);
        const [[createdRoot]] = await pool.query<DocumentRowDb[]>(`SELECT ${SELECT_FIELDS} FROM document WHERE id = ?`, [rootId]);
        return res.status(201).json({ ...toLinkedDoc(createdRoot), linkedProjectId: existingProject.id });
      }

      // Any project file/link/subfolder uploaded without an explicit parentId automatically goes inside the project's root folder
      // (creating that root folder on the fly if the project didn't have one yet), so project files never land loose at Drive root.
      if (!effectiveParentId) {
        if (rootFolderRow) {
          effectiveParentId = rootFolderRow.id;
        } else {
          const rootId = newId('DOC');
          const folderName = String(existingProject.title || 'เอกสารโครงการ').trim();
          await pool.query(
            `INSERT INTO document
               (id, name, kind, parent_id, url, file_data_url, file_mime_type, file_size, scope, project_id,
                task_id, creator_employee_id, version, last_updated, updated_by, history, created_at, updated_at)
             VALUES (?, ?, 'folder', NULL, NULL, NULL, NULL, NULL, 'โครงการ', ?, NULL, ?, 1, ?, ?, ?, ?, ?)`,
            [
              rootId, folderName, existingProject.id, req.actorId, now, d.updatedBy || '',
              JSON.stringify([{ version: 1, updatedBy: d.updatedBy || '', date: now, note: 'สร้างโฟลเดอร์เอกสารโครงการอัตโนมัติ' }]),
              now, now,
            ],
          );
          await pool.query('UPDATE project SET doc_folder_id = ? WHERE id = ?', [rootId, existingProject.id]);
          const [[createdRoot]] = await pool.query<DocumentRowDb[]>(`SELECT ${SELECT_FIELDS} FROM document WHERE id = ?`, [rootId]);
          if (createdRoot) autoProjectFolder = toLinkedDoc(createdRoot);
          effectiveParentId = rootId;
        }
      }

      // A task's file sent to the project's Drive folder goes into its โฟลเดอร์งาน's Drive folder instead
      // when the task sits in one (ผู้ใช้ 2569-12-21). A folder picked by hand elsewhere is kept.
      const projectRootId = rootFolderRow?.id ?? autoProjectFolder?.id ?? null;
      if (d.kind !== 'folder' && typeof d.taskId === 'string' && d.taskId && effectiveParentId === projectRootId) {
        const where = await taskDocHome(d.taskId).catch(() => null);
        if (where?.home && where.projectId === existingProject.id) effectiveParentId = where.home;
      }
    }

    const id = newId('DOC');
    // Same name already in this folder → keep both, this one becomes "ชื่อ (1).ext" (ผู้ใช้ 2569-12-21).
    const saveName = d.kind === 'folder' ? d.name.trim() : await freeDocName(d.name, {
      parentId: effectiveParentId, projectId: projectId || null, taskId: d.taskId || null, scope, creatorId: req.actorId ?? null,
    });
    await pool.query(
      `INSERT INTO document
         (id, name, kind, parent_id, url, file_data_url, file_mime_type, file_size, scope, project_id,
          task_id, creator_employee_id, version, last_updated, updated_by, history, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id, saveName, d.kind, effectiveParentId, d.url || null, d.fileDataUrl || null,
        d.fileMimeType || null, d.fileSize ?? null, scope, projectId, d.taskId || null,
        req.actorId, d.version ?? 1, d.lastUpdated || now, d.updatedBy || '',
        Array.isArray(d.history) ? JSON.stringify(d.history) : null, now, now,
      ]
    );

    const [[row]] = await pool.query<DocumentRowDb[]>(`SELECT ${SELECT_FIELDS} FROM document WHERE id = ?`, [id]);
    res.status(201).json({ ...toLinkedDoc(row), ...(autoProjectFolder ? { autoProjectFolder } : {}) });
  } catch (err) {
    console.error('POST /api/documents failed:', err);
    res.status(500).json(SERVER_ERROR);
  }
});

// Only the uploader edits or deletes a doc (ผู้ใช้ 14 ธ.ค. 2569) — Super Admin too for project files.
// A doc you can't see reports 404 instead of confirming it exists · one you see but don't own = 403.
async function loadWritableDoc(actorId: string, docId: string) {
  const ctx = await loadActorContext(actorId);
  const [[existing]] = await pool.query<DocumentRowDb[]>(`SELECT ${SELECT_FIELDS} FROM document WHERE id = ?`, [docId]);
  if (!existing || !canSeeDocument(ctx, existing)) return { ctx, existing: undefined, forbidden: false };
  const mine = existing.creator_employee_id === actorId || Boolean(existing.project_id && ctx.isSuperadmin);
  return { ctx, existing, forbidden: !mine };
}

const NOT_OWNER = { message: 'แก้/ลบได้เฉพาะไฟล์ที่คุณอัปโหลดเอง' };

documentsRouter.put('/:id', async (req, res) => {
  const d = req.body ?? {};
  const fields: string[] = [];
  const values: unknown[] = [];

  if (typeof d.name === 'string' && d.name.trim()) { fields.push('name = ?'); values.push(d.name.trim()); }
  if ('url' in d) { fields.push('url = ?'); values.push(d.url || null); }
  if ('parentId' in d) { fields.push('parent_id = ?'); values.push(d.parentId || null); }
  let nextScope: 'ส่วนตัว' | 'โครงการ' | null = null;
  let nextProjectId: string | null = null;
  if (typeof d.scope === 'string') {
    nextScope = d.scope === 'โครงการ' ? 'โครงการ' : 'ส่วนตัว';
    nextProjectId = nextScope === 'โครงการ' && typeof d.projectId === 'string' && d.projectId ? d.projectId : null;
    fields.push('scope = ?');
    values.push(nextScope);
    fields.push('project_id = ?');
    values.push(nextProjectId);
  }
  if (typeof d.version === 'number') { fields.push('version = ?'); values.push(d.version); }
  if (typeof d.lastUpdated === 'string') { fields.push('last_updated = ?'); values.push(d.lastUpdated); }
  if (typeof d.updatedBy === 'string') { fields.push('updated_by = ?'); values.push(d.updatedBy); }
  if (Array.isArray(d.history)) { fields.push('history = ?'); values.push(JSON.stringify(d.history)); }

  if (fields.length === 0) return res.status(400).json({ message: 'ไม่มีข้อมูลที่จะอัปเดต' });

  try {
    const { ctx, existing, forbidden } = await loadWritableDoc(req.actorId!, req.params.id);
    if (!existing) return res.status(404).json({ message: 'ไม่พบเอกสารนี้' });
    if (forbidden) return res.status(403).json(NOT_OWNER);
    // Moving a doc into a project means adding to it — same rule as creating one there.
    if (nextScope === 'โครงการ' && nextProjectId !== existing.project_id && !canAddToProject(ctx, nextProjectId)) {
      return res.status(403).json({ message: 'ย้ายเอกสารไปได้เฉพาะโครงการที่คุณรับผิดชอบ' });
    }

    // Renamed / moved onto a name already used there → "ชื่อ (1).ext" (ผู้ใช้ 2569-12-21).
    const placeChanged = (typeof d.name === 'string' && d.name.trim()) || 'parentId' in d || nextScope !== null;
    if (placeChanged && existing.kind !== 'folder') {
      const wanted = typeof d.name === 'string' && d.name.trim() ? d.name.trim() : existing.name;
      const free = await freeDocName(wanted, {
        parentId: 'parentId' in d ? (d.parentId || null) : existing.parent_id,
        projectId: nextScope !== null ? nextProjectId : existing.project_id,
        taskId: existing.task_id,
        scope: nextScope ?? existing.scope,
        creatorId: existing.creator_employee_id,
      }, [existing.id]);
      const at = fields.findIndex((x) => x === 'name = ?');
      if (at >= 0) values[at] = free;
      else if (free !== existing.name) { fields.unshift('name = ?'); values.unshift(free); }
    }
    fields.push('updated_at = ?');
    values.push(nowBangkokDateTime());
    await pool.query(`UPDATE document SET ${fields.join(', ')} WHERE id = ?`, [...values, req.params.id]);

    const [[row]] = await pool.query<DocumentRowDb[]>(`SELECT ${SELECT_FIELDS} FROM document WHERE id = ?`, [req.params.id]);
    if (!row) return res.status(404).json({ message: 'ไม่พบเอกสารนี้' });
    res.json(toLinkedDoc(row));
  } catch (err) {
    console.error('PUT /api/documents/:id failed:', err);
    res.status(500).json(SERVER_ERROR);
  }
});

// A folder's children cascade-delete automatically (FK parent_id ON DELETE CASCADE) — no
// breadth-first walk needed client-side like the old localStorage version required.
documentsRouter.delete('/:id', async (req, res) => {
  try {
    const [[stillThere]] = await pool.query<RowDataPacket[]>('SELECT id FROM document WHERE id = ?', [req.params.id]);
    // Already gone (typically swept away with its parent folder a moment ago in a multi-select
    // delete) — the end state the caller wants, so not an error.
    if (!stillThere) return res.status(204).end();

    const { ctx, existing, forbidden } = await loadWritableDoc(req.actorId!, req.params.id);
    if (!existing) return res.status(404).json({ message: 'ไม่พบเอกสารนี้' });
    if (forbidden) return res.status(403).json(NOT_OWNER);
    // A folder cascade-deletes everything inside — not allowed while it holds someone else's files.
    if (existing.kind === 'folder' && !ctx.isSuperadmin) {
      const [[other]] = await pool.query<RowDataPacket[]>(
        `WITH RECURSIVE sub AS (SELECT id, creator_employee_id FROM document WHERE parent_id = ?
           UNION ALL SELECT d.id, d.creator_employee_id FROM document d JOIN sub ON d.parent_id = sub.id)
         SELECT id FROM sub WHERE creator_employee_id IS NULL OR creator_employee_id <> ? LIMIT 1`,
        [req.params.id, req.actorId]
      );
      if (other) return res.status(403).json({ message: 'ลบโฟลเดอร์นี้ไม่ได้ เพราะมีไฟล์ของคนอื่นอยู่ข้างใน' });
    }

    await pool.query('DELETE FROM document WHERE id = ?', [req.params.id]);
    res.status(204).end();
  } catch (err) {
    console.error('DELETE /api/documents/:id failed:', err);
    res.status(500).json(SERVER_ERROR);
  }
});
