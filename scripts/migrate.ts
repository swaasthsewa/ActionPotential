// Applies db/migrations/*.sql in numeric order. Usage: migrate.ts <database-url> [migrations-dir]
// Connect as a role that may create roles and SET ROLE ap_migrator (a superuser in CI). Each file is sent as one simple query, so
// Postgres runs it as one implicit transaction together with the schema_migrations insert appended to it: a file either
// applies completely and is recorded, or does not apply. Files already recorded are skipped, so a second run changes nothing.
// The files bring their own SET ROLE ap_migrator and RESET ROLE (see the header of 0001). Needs the `pg` package.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { isMain } from "./lib/files.ts";

const NAME = /^\d{4}_[a-z0-9_]+\.sql$/;

interface Client {
  connect(): Promise<void>;
  query(sql: string): Promise<{ rows: Record<string, unknown>[] }>;
  end(): Promise<void>;
}

export function migrationFiles(dir: string): string[] {
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const bad = files.filter((f) => !NAME.test(f));
  if (bad.length > 0) throw new Error(`unexpected migration file name: ${bad.join(", ")}`);
  return files;
}

export async function migrate(url: string, dir = "db/migrations"): Promise<{ applied: string[]; skipped: string[] }> {
  const files = migrationFiles(dir);
  const pg = (await import("pg" as string)) as { default: { Client: new (o: { connectionString: string }) => Client } };
  const client = new pg.default.Client({ connectionString: url });
  await client.connect();
  const applied: string[] = [];
  const skipped: string[] = [];
  try {
    await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    const done = new Set((await client.query("SELECT name FROM schema_migrations")).rows.map((r) => String(r.name)));
    for (const f of files) {
      if (done.has(f)) {
        skipped.push(f);
        continue;
      }
      // f matches NAME, so it holds only digits, lowercase letters, underscore and ".sql": safe inside a quoted literal.
      const sql = `${readFileSync(join(dir, f), "utf8")}\n;\nINSERT INTO schema_migrations (name) VALUES ('${f}');`;
      try {
        await client.query(sql);
      } catch (e) {
        throw new Error(`migration ${f} failed: ${(e as Error).message}`, { cause: e });
      }
      applied.push(f);
    }
  } finally {
    await client.end();
  }
  return { applied, skipped };
}

if (isMain(import.meta.url)) {
  const url = process.argv[2];
  if (!url) {
    console.error("usage: migrate.ts <database-url> [migrations-dir]");
    process.exit(2);
  }
  migrate(url, process.argv[3]).then(
    ({ applied, skipped }) => {
      for (const f of applied) console.log(`applied ${f}`);
      console.log(`${applied.length} applied, ${skipped.length} already applied`);
    },
    (e: unknown) => {
      console.error(e instanceof Error ? e.message : String(e));
      process.exit(1);
    },
  );
}
