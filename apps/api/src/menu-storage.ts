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

  const defaultImages: Record<string,string> = {
    'Cơm chiên hải sản':'/menu/com-chien-hai-san.webp',
    'Sườn nướng mật ong':'/menu/suon-nuong-mat-ong.webp',
    'Gỏi cuốn tôm':'/menu/goi-cuon-tom.webp',
    'Khoai tây chiên':'/menu/khoai-tay-chien.webp',
    'Trà đào cam sả':'/menu/tra-dao-cam-sa.webp',
    'Lẩu hải sản':'/menu/lau-thai.webp',
  };
  for(const [name,imageUrl] of Object.entries(defaultImages)) {
    await db.execute(
      "UPDATE menu_items SET image_url=? WHERE name=? AND (image_url IS NULL OR image_url='')",
      [imageUrl,name],
    );
  }
}
