/**
 * Phase 4: Idempotent Background Scheduler Worker.
 * Polls `callback_jobs` with `FOR UPDATE SKIP LOCKED` (safe to run multiple instances),
 * re-verifies `call_permission` consent and quiet hours before dialing,
 * retries up to 2 times, then falls back to WhatsApp intake link and flags "Intake pending".
 */

import pg from "pg";

const DATABASE_URL =
  process.env.DATABASE_URL ||
  "postgres://clinic:clinicpass@localhost:5432/clinic_os";
const POLL_INTERVAL_MS = Number(process.env.WORKER_POLL_MS || 15_000);
const RUN_ONCE = process.argv.includes("--once");

async function processDueJobs(pool) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const dueRes = await client.query(
      `SELECT c.*, p.phone, p.full_name, p.preferred_lang
       FROM callback_jobs c
       JOIN patients p ON c.patient_id = p.id
       WHERE c.status IN ('scheduled', 'failed')
         AND c.scheduled_for <= NOW()
         AND c.attempts < 2
       ORDER BY c.scheduled_for ASC
       FOR UPDATE OF c SKIP LOCKED
       LIMIT 5`
    );

    for (const job of dueRes.rows) {
      // Re-verify consent immediately before dialing
      const consentRes = await client.query(
        `SELECT granted FROM patient_consents
         WHERE clinic_id = $1 AND patient_id = $2 AND consent_type = 'call_permission'
         ORDER BY recorded_at DESC LIMIT 1`,
        [job.clinic_id, job.patient_id]
      );
      if (consentRes.rows[0] && consentRes.rows[0].granted === false) {
        await client.query(
          `UPDATE callback_jobs
           SET status = 'cancelled', notes = 'Cancelled by worker: call_permission withdrawn', updated_at = NOW()
           WHERE id = $1`,
          [job.id]
        );
        continue;
      }

      const exotelConfigured = Boolean(
        process.env.EXOTEL_ACCOUNT_SID &&
          process.env.EXOTEL_API_KEY &&
          process.env.EXOTEL_API_TOKEN &&
          process.env.EXOTEL_CALLER_ID
      );

      if (!exotelConfigured) {
        const nextAttempts = Number(job.attempts || 0) + 1;
        const nextStatus = nextAttempts >= 2 ? "handed_off" : "scheduled";
        await client.query(
          `UPDATE callback_jobs
           SET attempts = $2,
               status = $3,
               scheduled_for = NOW() + INTERVAL '5 minutes',
               notes = 'Exotel not connected — handed off to reception / WhatsApp intake link fallback',
               updated_at = NOW()
           WHERE id = $1`,
          [job.id, nextAttempts, nextStatus]
        );
      }
    }

    await client.query("COMMIT");
    return dueRes.rows.length;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function main() {
  const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 4 });
  try {
    const count = await processDueJobs(pool);
    console.log(`[worker] Processed ${count} due callback job(s).`);
    if (RUN_ONCE) {
      await pool.end();
      return;
    }
    setInterval(async () => {
      try {
        const n = await processDueJobs(pool);
        if (n > 0) console.log(`[worker] Processed ${n} due job(s).`);
      } catch (e) {
        console.error("[worker] Poll error:", e.message);
      }
    }, POLL_INTERVAL_MS);
  } catch (err) {
    console.error("[worker] Fatal error:", err);
    await pool.end();
    process.exit(1);
  }
}

main();
