import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { PGlite } from "@electric-sql/pglite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..", "..");
const schemaPath = path.join(projectRoot, "db", "schema.sql");
const migrationsDir = path.join(projectRoot, "db", "migrations");

let mode: "postgres" | "pglite" = "pglite";
let pool: pg.Pool | null = null;
let pglite: PGlite | null = null;

async function applySql(sql: string): Promise<void> {
  if (mode === "postgres" && pool) {
    await pool.query(sql);
  } else if (pglite) {
    await pglite.exec(sql);
  }
}

async function runMigrations(): Promise<void> {
  if (!fs.existsSync(migrationsDir)) return;
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
    await applySql(sql);
  }
}

export async function initDb(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (databaseUrl) {
    mode = "postgres";
    pool = new pg.Pool({ connectionString: databaseUrl });
    await pool.query("SELECT 1");
    await applySql(fs.readFileSync(schemaPath, "utf8"));
    await runMigrations();
    console.log("[DB] Connected to PostgreSQL via DATABASE_URL");
  } else {
    mode = "pglite";
    const dataDir = process.env.PGLITE_DIR || path.join(projectRoot, "data", "pgdata");
    if (dataDir === ":memory:") {
      pglite = new PGlite();
      await pglite.waitReady;
      await applySql(fs.readFileSync(schemaPath, "utf8"));
      await runMigrations();
      console.log("[DB] Embedded PostgreSQL (PGlite) ready in-memory");
    } else {
      fs.mkdirSync(dataDir, { recursive: true });
      pglite = new PGlite(dataDir);
      await pglite.waitReady;
      await applySql(fs.readFileSync(schemaPath, "utf8"));
      await runMigrations();
      console.log(`[DB] Embedded PostgreSQL (PGlite) ready at ${dataDir}`);
    }
  }
}

export async function query<T = Record<string, any>>(
  sql: string,
  params: unknown[] = []
): Promise<{ rows: T[] }> {
  if (mode === "postgres" && pool) {
    const res = await pool.query(sql, params);
    return { rows: res.rows as T[] };
  }
  if (!pglite) throw new Error("Database not initialized");
  const res = await pglite.query<T>(sql, params);
  return { rows: res.rows };
}

export function getDbMode(): "postgres" | "pglite" {
  return mode;
}
