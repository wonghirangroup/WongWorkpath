import type { RowDataPacket } from 'mysql2';
import { pool } from '../db.ts';
import { uniqueFileName } from '../../src/data/fileNames.ts';

// The names already used by files/links in the same place as a doc — its folder, or (at the top level,
// parent_id NULL) the same project + task, and for ส่วนตัว the same owner. Folders are left alone.
export interface DocPlace {
  parentId: string | null;
  projectId: string | null;
  taskId: string | null;
  scope: string;
  creatorId: string | null;
}

type Querier = { query: typeof pool.query };

export async function siblingNames(place: DocPlace, excludeIds: string[] = [], db: Querier = pool): Promise<string[]> {
  const ex = excludeIds.length ? excludeIds : ['__none__'];
  const [rows] = place.parentId
    ? await db.query<RowDataPacket[]>(
      `SELECT name FROM document WHERE kind <> 'folder' AND parent_id = ? AND id NOT IN (?)`, [place.parentId, ex])
    : await db.query<RowDataPacket[]>(
      `SELECT name FROM document WHERE kind <> 'folder' AND parent_id IS NULL AND id NOT IN (?)
          AND project_id <=> ? AND task_id <=> ? AND scope = ? AND (scope <> 'ส่วนตัว' OR creator_employee_id <=> ?)`,
      [ex, place.projectId, place.taskId, place.scope, place.creatorId]);
  return rows.map((r) => String(r.name));
}

/** The name to save under so it doesn't clash: "รายงาน.pdf" → "รายงาน (1).pdf" when taken. */
export async function freeDocName(name: string, place: DocPlace, excludeIds: string[] = [], db: Querier = pool): Promise<string> {
  return uniqueFileName(name, await siblingNames(place, excludeIds, db));
}
