// Restore drill check (_specs/93-runbook.md §Restore):
//   npm run restore-check -- --db "<restored database URL>" --counts <folder>/counts.json
// Counts every table in public, auth and storage of the RESTORED database (read-only session) and
// compares with counts.json from the same backup. Never connects to production. Exit 1 if any differ.
import { readFileSync } from "node:fs";
import pg from "pg";
import { compareCounts, countsTable, type Counts } from "./restore-check-lib";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const db = arg("db");
  const countsFile = arg("counts");
  if (!db || !countsFile) {
    console.error('Usage: npm run restore-check -- --db "<restored database URL>" --counts <folder>/counts.json');
    process.exit(2);
  }
  if (db.includes("fiensjdqyitikskblagy")) {
    console.error("That is the PRODUCTION database. Restore into a temporary project and check that one.");
    process.exit(2);
  }
  const backup = JSON.parse(readFileSync(countsFile, "utf8")) as Counts;
  const client = new pg.Client({ connectionString: db, options: "-c default_transaction_read_only=on" });
  await client.connect();
  try {
    const { rows: tables } = await client.query<{ schema: string; name: string }>(
      `select n.nspname as schema, c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where c.relkind = 'r' and n.nspname in ('public', 'auth', 'storage') order by 1, 2`,
    );
    const restored: Counts = {};
    for (const t of tables) {
      const { rows } = await client.query<{ n: string }>(`select count(*)::text as n from ${pg.escapeIdentifier(t.schema)}.${pg.escapeIdentifier(t.name)}`);
      restored[`${t.schema}.${t.name}`] = Number(rows[0].n);
    }
    const r = compareCounts(backup, restored);
    console.log(countsTable(r.rows));
    console.log(r.ok ? "\nRESTORE CHECK PASSED: all our data matches the backup." : `\nRESTORE CHECK FAILED: ${r.rows.filter((x) => !x.ok && x.strict).length} table(s) differ.`);
    process.exit(r.ok ? 0 : 1);
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(`restore-check: ${(e as Error).message}`);
  process.exit(1);
});
