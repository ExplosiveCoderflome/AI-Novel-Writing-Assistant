import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";

/** max_page_count belongs to a connection. Install it on the actual Prisma writer,
 * including replacement connections used by background chapter and director jobs. */
export class DemoSqliteAdapter extends PrismaBetterSqlite3 {
  override async connect() {
    const limit = Number(process.env.AI_NOVEL_DEMO_DATABASE_BYTES);
    if (!Number.isSafeInteger(limit) || limit < 1) throw new Error("Invalid Demo SQLite budget");
    const db = await super.connect();
    try {
      const pragma = (sql: string) => db.queryRaw({sql: "PRAGMA " + sql, args: [], argTypes: []});
      const pageSize = Number((await pragma("page_size")).rows[0][0]);
      const existingPages = Number((await pragma("page_count")).rows[0][0]);
      const pages = Math.max(existingPages, 1, Math.floor(limit / pageSize));
      // SQLite keeps existing pages when a lower ceiling is requested. Never shrink a manuscript.
      await pragma("journal_mode = DELETE");
      await db.executeScript("PRAGMA synchronous=FULL; PRAGMA temp_store=MEMORY; PRAGMA cache_spill=OFF;");
      await pragma("max_page_count = " + pages);
      return db;
    } catch (error) {
      await db.dispose();
      throw error;
    }
  }
}
