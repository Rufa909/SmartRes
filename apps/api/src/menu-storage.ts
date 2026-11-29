import {readFile} from 'node:fs/promises';
import type {Pool, RowDataPacket} from 'mysql2/promise';

export async function ensureMenuStorage(db: Pool) {
  const schema=await readFile(new URL('../../../database/menu-management.sql',import.meta.url),'utf8');
  for(const sql of schema.split(';').map(s=>s.trim()).filter(Boolean)) {
    const column = /^ALTER TABLE (\w+) ADD COLUMN (\w+)\b/i.exec(sql);
    if (column) {
      const [, table, name] = column;
      const [existing] = await db.query<RowDataPacket[]>(`SHOW COLUMNS FROM \`${table}\` WHERE Field=?`, [name]);
      if (existing.length) continue;
    }
    await db.query(sql).catch(async (error: {code?:string}) => {
      if (!column || error.code !== 'ER_LOCK_DEADLOCK') throw error;
      await db.query(sql);
    }).catch((error: {code?:string}) => {
      if (error.code !== 'ER_DUP_FIELDNAME') throw error;
    });
  }
}
