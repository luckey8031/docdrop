import fs from "node:fs";
import path from "node:path";
import pg from "pg";

const DATABASE_URL =
  process.env.DATABASE_URL ||
  "postgres://clinic:clinicpass@localhost:5432/clinic_os";

const migrationsDir = path.resolve(process.cwd(), "db/migrations");

async function main() {
  const client = new pg.Client({ connectionString: DATABASE_URL });
  await client.connect();
  try {
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith(".sql"))
      .sort();

    for (const file of files) {
      const fullPath = path.join(migrationsDir, file);
      const sql = fs.readFileSync(fullPath, "utf8");
      console.log(`Applying migration: ${file}...`);
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("COMMIT");
        console.log(`  ✓ ${file} applied successfully`);
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
