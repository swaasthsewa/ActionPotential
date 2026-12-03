// One lock between the specs that publish a test plan and the /pricing check that no plan is published (CR1-R52.5). Uses
// ADMIN_DATABASE_URL, which the e2e job sets (a throwaway service container).
// Specs run in parallel workers on one database, so a plan published by tests/e2e/limits.spec.ts, ops-plans.spec.ts or
// plan-usage.spec.ts while marketing.spec.ts checks "Pricing is being finalised" would fail that check. Each spec that
// publishes holds the lock shared from before it publishes until its plan is removed; the /pricing check takes it exclusive,
// so it waits until no test plan is published and blocks new ones while it looks (Postgres queues a later shared request
// behind a waiting exclusive one, so the check is not starved). Session advisory locks, each on its own connection, released
// with the connection.
import pg from "pg";

const CATALOGUE_LOCK = 7_301_166; // any fixed number shared by the specs above

async function hold(sql: string): Promise<() => Promise<void>> {
  const url = process.env.ADMIN_DATABASE_URL;
  if (!url) throw new Error("ADMIN_DATABASE_URL is not set; the e2e job sets it");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(sql, [CATALOGUE_LOCK]);
  } catch (e) {
    await client.end().catch(() => undefined);
    throw e;
  }
  return async () => {
    // Ending the session releases its advisory locks.
    await client.end();
  };
}

/** The shared hold of a spec that publishes a test plan; call the returned function once its plan is removed. */
export const holdWhilePublishing = (): Promise<() => Promise<void>> => hold("SELECT pg_advisory_lock_shared($1)");

/** Runs `fn` while no test plan is published and none can be (the exclusive hold). */
export async function whileNothingPublished<T>(fn: () => Promise<T>): Promise<T> {
  const release = await hold("SELECT pg_advisory_lock($1)");
  try {
    return await fn();
  } finally {
    await release();
  }
}
