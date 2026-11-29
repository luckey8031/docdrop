import pg from "pg";
import type { Pool as PgPool, PoolClient } from "pg";

const { Pool } = pg;

export type { PoolClient };

export const DEFAULT_CLINIC_ID = "11111111-1111-4111-8111-111111111111";
export const CLINIC_2_ID = "22222222-2222-4222-8222-222222222222";

const RFC4122_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const globalForPg = globalThis as typeof globalThis & {
  __clinicPgPool?: PgPool;
};

export function resolveClinicId(raw?: string | null): string {
  if (raw === undefined || raw === null || raw.trim() === "") {
    return DEFAULT_CLINIC_ID;
  }
  const trimmed = raw.trim();
  if (!RFC4122_UUID_RE.test(trimmed)) {
    throw new Error("Invalid clinicId UUID");
  }
  return trimmed.toLowerCase();
}

export function getPool(): PgPool {
  if (!globalForPg.__clinicPgPool) {
    globalForPg.__clinicPgPool = new Pool({
      connectionString:
        process.env.DATABASE_URL ||
        "postgres://clinic:clinicpass@localhost:5432/clinic_os",
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
    });
  }
  return globalForPg.__clinicPgPool;
}

export async function withClinicContext<T>(
  clinicId: string | null | undefined,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const validClinicId = resolveClinicId(clinicId);
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE clinic_app");
    await client.query("SELECT set_config('app.current_clinic_id', $1, true)", [
      validClinicId,
    ]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
