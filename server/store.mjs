// Storage: Postgres when DATABASE_URL is set, otherwise a local SQLite file.
import { createRequire } from "node:module";

const TABLES = (bytes) => [
  "create table if not exists docs (path text primary key, data text not null)",
  `create table if not exists blobs (path text primary key, data ${bytes} not null)`,
  "create table if not exists users (email text primary key, password text not null)",
  "create table if not exists sessions (id text primary key, email text not null, expires bigint not null)",
];

export async function openStore({ url, file }) {
  if (url) {
    const { default: pg } = await import("pg");
    const pool = new pg.Pool({ connectionString: url, max: 5, connectionTimeoutMillis: 20_000 });
    // A sleeping database closes idle connections. The pool opens a new one when needed.
    pool.on("error", (e) => console.error("database connection closed:", e.message));
    for (const sql of TABLES("bytea")) await pool.query(sql);
    return {
      kind: "postgres",
      all: async (sql, params = []) => (await pool.query(sql, params)).rows,
      async run(statements) {
        const client = await pool.connect();
        try {
          await client.query("begin");
          for (const [sql, params] of statements) await client.query(sql, params);
          await client.query("commit");
        } catch (e) {
          await client.query("rollback").catch(() => undefined);
          throw e;
        } finally {
          client.release();
        }
      },
      close: () => pool.end(),
    };
  }
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
  const db = new DatabaseSync(file);
  db.exec("pragma journal_mode = wal");
  for (const sql of TABLES("blob")) db.exec(sql);
  // Statements are written with $1, $2 in order, which SQLite takes as ?1, ?2.
  const prepare = (sql) => db.prepare(sql.replace(/\$(\d+)/g, "?$1"));
  return {
    kind: "sqlite",
    all: async (sql, params = []) => prepare(sql).all(...params),
    async run(statements) {
      db.exec("begin");
      try {
        for (const [sql, params] of statements) prepare(sql).run(...params);
        db.exec("commit");
      } catch (e) {
        db.exec("rollback");
        throw e;
      }
    },
    close: async () => db.close(),
  };
}
