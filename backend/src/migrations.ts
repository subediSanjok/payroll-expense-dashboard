import { access, readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Pool } from "pg";

type MigrationDatabase = Pick<Pool, "connect">;

async function resolveMigrationDirectory(): Promise<string> {
  const candidates = [
    fileURLToPath(new URL("../migrations/", import.meta.url)),
    resolve(process.cwd(), "migrations"),
    resolve(process.cwd(), "backend/migrations")
  ];
  for (const candidate of candidates) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      // Try next candidate path.
    }
  }
  return candidates[0]!;
}

export async function runMigrations(database: MigrationDatabase) {
  const client = await database.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    await client.query("SELECT pg_advisory_lock(784231905)");
    try {
      const migrationDirectory = await resolveMigrationDirectory();
      const files = (await readdir(migrationDirectory))
        .filter(file => /^\d+_[a-z0-9_]+\.sql$/i.test(file))
        .sort();
      const appliedResult = await client.query<{ version: string }>("SELECT version FROM schema_migrations");
      const applied = new Set(appliedResult.rows.map(row => row.version));

      for (const file of files) {
        const version = file.slice(0, -4);
        if (applied.has(version)) continue;

        const sql = await readFile(resolve(migrationDirectory, file), "utf8");
        await client.query("BEGIN");
        try {
          await client.query(sql);
          await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [version]);
          await client.query("COMMIT");
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        }
      }
    } finally {
      await client.query("SELECT pg_advisory_unlock(784231905)");
    }
  } finally {
    client.release();
  }
}
