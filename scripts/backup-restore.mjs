/**
 * Phase 10: PostgreSQL Backup & Restore Helper.
 * Usage:
 *   node scripts/backup-restore.mjs backup
 *   node scripts/backup-restore.mjs verify-migrations
 */
import fs from "node:fs";
import path from "node:path";
import pg from "pg";

const DATABASE_URL =
  process.env.DATABASE_URL ||
  "postgres://clinic:clinicpass@localhost:5432/clinic_os";

const mode = process.argv[2] || "verify-migrations";

async function main() {
  const client = new pg.Client({ connectionString: DATABASE_URL });
  await client.connect();
  try {
    if (mode === "backup") {
      const outDir = path.resolve(process.cwd(), ".data", "backups");
      fs.mkdirSync(outDir, { recursive: true });
      const tables = [
        "clinics",
        "patients",
        "encounters",
        "pharmacy_inventory",
        "orders_and_bills",
        "audit_logs",
        "intake_turns",
        "appointment_slots",
        "bookings",
        "visit_summaries",
        "rx_versions",
        "rx_order_lines",
        "stock_batches",
        "stock_movements",
      ];
      const snapshot = { exportedAt: new Date().toISOString(), tables: {} };
      for (const tbl of tables) {
        const res = await client.query(`SELECT * FROM ${tbl}`);
        snapshot.tables[tbl] = res.rows;
      }
      const outFile = path.join(outDir, `snapshot-${Date.now()}.json`);
      fs.writeFileSync(outFile, JSON.stringify(snapshot, null, 2));
      console.log(`Backup snapshot written to ${outFile}`);
    } else {
      const migs = await client.query(
        `SELECT version, applied_at FROM schema_migrations ORDER BY version ASC`
      );
      console.log("Applied migrations:", migs.rows);
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
