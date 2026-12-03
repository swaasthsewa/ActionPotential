// CR-02 W3-L6 (CR2-R40.1, CR2-P11; CR1-R50.4 CR-S10) and W3-L8 (CR2-R42.2): migration 0045 against Postgres.
// - ap_app cannot change workspaces.signing_key_id, sandbox or clock_offset_days directly, and cannot insert a workspace that is
//   live or has a clock offset.
// - The allowances hold: ops_set_live (as ap_ops_definer) changes sandbox; setDemoClockOffset (app.demo_action = 'demo_clock')
//   changes clock_offset_days, on a live demo copy only and within 0 to 120 days; the settings and the morning brief's brief_*
//   columns stay writable; rotate_signing_key is the one way to a new key id, for a current owner only, with one audit row.
// - CR2-P11: the demo action's setting does not open clock_offset_days on a real workspace or an expired copy.
// - The ledger lock is 64-bit: the app's ledgerLock() and the SQL functions take the same key, and no function uses hashtext().
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations to 0045 applied, a role that may SET ROLE ap_app and ap_ops).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { setDemoClockOffset } from "../../src/modules/demo/clock-pg.ts";
import { DEMO_ACTION_SETTING, DEMO_CLOCK_ACTION } from "../../src/modules/demo/clock.ts";
import { createOpsPgStore } from "../../src/ops/pg-store.ts";
import { KEY_ID, ledgerLock, ledgerLockKey, rotateSigningKey } from "../../src/platform/keys/index.ts";
import { asRole, hasCode, openPool, skip, type Pool, type Row } from "./pg-helpers.ts";
import { BOX, HASH } from "./ops-pg-fixtures.ts";

interface Ctx {
  admin: Pool;
  app: Pool;
  ops: Pool;
  client: TxClient;
}

async function open(): Promise<Ctx> {
  const admin = await openPool(undefined, 6);
  const app = await openPool("ap_app", 6);
  const ops = await openPool("ap_ops", 2);
  const client: TxClient = { query: () => Promise.reject(new Error("unscoped")), scoped: createPgTx(app as unknown as PgPool).client.scoped };
  return { admin, app, ops, client };
}
const close = (c: Ctx) => Promise.all([c.admin.end(), c.app.end(), c.ops.end()]);

/** A workspace made as ap_app: real (no expiry), a live demo copy, or an expired one. */
async function workspace(c: Ctx, demo: "none" | "live" | "expired" = "none"): Promise<string> {
  const ws = randomUUID();
  const expiry = demo === "live" ? "now() + interval '1 day'" : demo === "expired" ? "now() - interval '1 minute'" : "NULL";
  await asRole(c.app, "ap_app", ws, (q) =>
    q(`INSERT INTO workspaces (id, name, signing_key_id, grievance_contact, demo_expires_at) VALUES ($1::uuid, 'Locks fixture', 'k1', 'grievance@example.com', ${expiry})`, [ws]),
  );
  return ws;
}

async function member(c: Ctx, ws: string, role: "owner" | "staff", removed = false): Promise<string> {
  return asRole(c.app, "ap_app", ws, async (q) =>
    String((await q(`INSERT INTO members (workspace_id, user_id, role, removed_at) VALUES ($1::uuid, $2::uuid, $3, ${removed ? "now()" : "NULL"}) RETURNING id`, [ws, randomUUID(), role])).rows[0].id),
  );
}

const row = async (c: Ctx, ws: string): Promise<Row> =>
  (await c.admin.query("SELECT sandbox, signing_key_id, clock_offset_days, name, brief_local_time FROM workspaces WHERE id = $1::uuid", [ws])).rows[0];

const refused = hasCode("42501");

test("CR2-R40.1: ap_app cannot change signing_key_id, sandbox or clock_offset_days, but other columns stay writable", { skip }, async () => {
  const c = await open();
  try {
    const ws = await workspace(c);
    const asApp = (sql: string, params: unknown[] = []) => asRole(c.app, "ap_app", ws, (q) => q(sql, [ws, ...params]));
    await assert.rejects(asApp("UPDATE workspaces SET signing_key_id = 'k2' WHERE id = $1::uuid"), refused);
    await assert.rejects(asApp("UPDATE workspaces SET sandbox = false WHERE id = $1::uuid"), refused);
    await assert.rejects(asApp("UPDATE workspaces SET clock_offset_days = 14 WHERE id = $1::uuid"), refused);
    // CR2-P11: the demo action's setting does not help outside a demo copy.
    await assert.rejects(
      asRole(c.app, "ap_app", ws, async (q) => {
        await q("SELECT set_config($1, $2, true)", [DEMO_ACTION_SETTING, DEMO_CLOCK_ACTION]);
        return q("UPDATE workspaces SET clock_offset_days = 14 WHERE id = $1::uuid", [ws]);
      }),
      refused,
    );
    assert.deepEqual({ ...(await row(c, ws)), name: undefined, brief_local_time: undefined }, { sandbox: true, signing_key_id: "k1", clock_offset_days: 0, name: undefined, brief_local_time: undefined });

    // Settings and the morning brief's columns (0047) are still the app's to write; an unchanged locked column is no change.
    await asApp("UPDATE workspaces SET name = 'Locks fixture renamed', stall_window_days = 30, timezone = 'Asia/Kolkata' WHERE id = $1::uuid");
    await asApp("UPDATE workspaces SET brief_enabled = false, brief_format = 'slack', brief_local_time = '08:30' WHERE id = $1::uuid");
    await asApp("UPDATE workspaces SET signing_key_id = signing_key_id, clock_offset_days = clock_offset_days, sandbox = sandbox WHERE id = $1::uuid");
    const after = await row(c, ws);
    assert.equal(after.name, "Locks fixture renamed");
    assert.equal(after.brief_local_time, "08:30");

    // A superuser (the database owner's login) may still repair a row by hand.
    await c.admin.query("UPDATE workspaces SET clock_offset_days = 2 WHERE id = $1::uuid", [ws]);
    assert.equal((await row(c, ws)).clock_offset_days, 2);
  } finally {
    await close(c);
  }
});

test("CR2-R40.1: a workspace made by ap_app starts in Sandbox_Mode with no clock offset", { skip }, async () => {
  const c = await open();
  try {
    const insert = (cols: string, vals: string) => {
      const ws = randomUUID();
      return asRole(c.app, "ap_app", ws, (q) => q(`INSERT INTO workspaces (id, name, signing_key_id${cols}) VALUES ($1::uuid, 'Insert fixture', 'k1'${vals})`, [ws]));
    };
    await assert.rejects(insert(", sandbox", ", false"), refused, "a live workspace is made only by Go live");
    await assert.rejects(insert(", clock_offset_days", ", 3"), refused, "a clock offset is set only by the demo action");
    await insert(", sandbox, clock_offset_days", ", true, 0");
  } finally {
    await close(c);
  }
});

test("CR2-P11: setDemoClockOffset moves a live demo copy's clock; a forged setting cannot pass 120 days or touch an expired copy", { skip }, async () => {
  const c = await open();
  try {
    const demo = await workspace(c, "live");
    const actor = randomUUID();
    const moved = await setDemoClockOffset(c.client, demo, "plus_30", actor);
    assert.deepEqual(moved, { ok: true, before: 0, offset: 30, changed: true });
    assert.equal((await row(c, demo)).clock_offset_days, 30);
    assert.deepEqual(await setDemoClockOffset(c.client, demo, "reset", actor), { ok: true, before: 30, offset: 0, changed: true });

    const forged = (ws: string, days: number, setting = true) =>
      asRole(c.app, "ap_app", ws, async (q) => {
        if (setting) await q("SELECT set_config($1, $2, true)", [DEMO_ACTION_SETTING, DEMO_CLOCK_ACTION]);
        return q("UPDATE workspaces SET clock_offset_days = $2 WHERE id = $1::uuid", [ws, days]);
      });
    await assert.rejects(forged(demo, 14, false), refused, "without the demo action's setting");
    await assert.rejects(forged(demo, 121), refused, "past the 120-day bound");
    await assert.rejects(forged(demo, -1), refused, "before real time");
    await forged(demo, 14);
    assert.equal((await row(c, demo)).clock_offset_days, 14, "the trigger allows exactly what the demo action does");

    const expired = await workspace(c, "expired");
    await assert.rejects(forged(expired, 14), refused, "an expired copy's clock is frozen");
    assert.deepEqual(await setDemoClockOffset(c.client, expired, "plus_14", actor), { ok: false, code: "not_demo" });
  } finally {
    await close(c);
  }
});

test("CR2-P11: the demo clock works for a role that is a member of ap_app, as the deployed Web process's login is", { skip }, async () => {
  // The Web process logs in as its own role (ap_e2e_app in the e2e database), a member of ap_app; current_user is that role,
  // not ap_app. Found at the Wave 3 e2e gate: the trigger compared current_user with 'ap_app' and refused every pill.
  const c = await open();
  const login = `ap_test_member_${randomUUID().slice(0, 8)}`;
  await c.admin.query(`CREATE ROLE ${login} NOLOGIN NOBYPASSRLS IN ROLE ap_app`);
  try {
    const demo = await workspace(c, "live");
    const asMember = <T>(fn: (q: (sql: string, params?: unknown[]) => Promise<{ rows: Row[] }>) => Promise<T>) => asRole(c.admin, login, demo, fn);
    await asMember(async (q) => {
      await q("SELECT set_config($1, $2, true)", [DEMO_ACTION_SETTING, DEMO_CLOCK_ACTION]);
      return q("UPDATE workspaces SET clock_offset_days = 14 WHERE id = $1::uuid", [demo]);
    });
    assert.equal((await row(c, demo)).clock_offset_days, 14);
    // The member is held to the same rules as ap_app: no setting, past the bound, or another locked column is refused.
    await assert.rejects(asMember((q) => q("UPDATE workspaces SET clock_offset_days = 30 WHERE id = $1::uuid", [demo])), refused);
    await assert.rejects(
      asMember(async (q) => {
        await q("SELECT set_config($1, $2, true)", [DEMO_ACTION_SETTING, DEMO_CLOCK_ACTION]);
        return q("UPDATE workspaces SET clock_offset_days = 121 WHERE id = $1::uuid", [demo]);
      }),
      refused,
    );
    await assert.rejects(asMember((q) => q("UPDATE workspaces SET signing_key_id = 'k9' WHERE id = $1::uuid", [demo])), refused);
    // A role outside ap_app gets nothing from the setting (it cannot even update the row).
    await assert.rejects(
      asRole(c.admin, "ap_ops_definer", demo, async (q) => {
        await q("SELECT set_config($1, $2, true)", [DEMO_ACTION_SETTING, DEMO_CLOCK_ACTION]);
        return q("UPDATE workspaces SET clock_offset_days = 30 WHERE id = $1::uuid", [demo]);
      }),
    );
    assert.equal((await row(c, demo)).clock_offset_days, 14);
  } finally {
    await c.admin.query(`DROP ROLE IF EXISTS ${login}`).catch(() => undefined);
    await close(c);
  }
});

test("CR2-R40.1: ops_set_live still changes sandbox, as ap_ops_definer", { skip }, async () => {
  const c = await open();
  try {
    const ws = await workspace(c);
    const op = await asRole(c.admin, "ap_ops", null, async (q) =>
      String((await q("INSERT INTO operators (email, password_hash, totp_secret_box, disabled) VALUES ($1, $2, $3, false) RETURNING id", [`ops-${randomUUID().slice(0, 8)}@example.com`, HASH, BOX])).rows[0].id),
    );
    const store = createOpsPgStore({ query: (sql, params) => c.ops.query(sql, params) });
    assert.ok((await store.assignPlan(ws, "demo", op)).ok);
    const up = await store.setLive(ws, true, "Checks met; owner asked.", op);
    assert.ok(up.ok, JSON.stringify(up));
    assert.equal((await row(c, ws)).sandbox, false);
    const down = await store.setLive(ws, false, "Owner asked to pause.", op);
    assert.ok(down.ok);
    assert.equal((await row(c, ws)).sandbox, true);
  } finally {
    await close(c);
  }
});

test("CR2-R42.2: rotate_signing_key is the audited path: an owner gets a new key id and one audit row; staff and removed owners are refused", { skip }, async () => {
  const c = await open();
  try {
    const ws = await workspace(c);
    const owner = await member(c, ws, "owner");
    const staff = await member(c, ws, "staff");
    const gone = await member(c, ws, "owner", true);

    assert.deepEqual(await rotateSigningKey(c.client, ws, staff), { ok: false, code: "not_owner" });
    assert.deepEqual(await rotateSigningKey(c.client, ws, gone), { ok: false, code: "not_owner" });
    assert.deepEqual(await rotateSigningKey(c.client, ws, randomUUID()), { ok: false, code: "not_owner" });
    assert.equal((await row(c, ws)).signing_key_id, "k1");

    const r = await rotateSigningKey(c.client, ws, owner);
    assert.ok(r.ok);
    assert.equal(r.before, "k1");
    assert.match(r.keyId, /^k\d{8}-[0-9a-f]{8}$/);
    assert.match(r.keyId, KEY_ID);
    assert.equal((await row(c, ws)).signing_key_id, r.keyId);
    const again = await rotateSigningKey(c.client, ws, owner);
    assert.ok(again.ok && again.before === r.keyId && again.keyId !== r.keyId);

    const audit = (await c.admin.query("SELECT actor, before, after FROM audit_log WHERE workspace_id = $1::uuid AND action = 'workspace.signing_key_rotate' ORDER BY created_at, id", [ws])).rows;
    assert.deepEqual(audit, [
      { actor: owner, before: { signing_key_id: "k1" }, after: { signing_key_id: r.keyId } },
      { actor: owner, before: { signing_key_id: r.keyId }, after: { signing_key_id: again.ok ? again.keyId : "" } },
    ]);

    // The function rotates only the workspace of the transaction's scope.
    const other = await workspace(c);
    await assert.rejects(
      asRole(c.app, "ap_app", other, (q) => q("SELECT * FROM rotate_signing_key($1::uuid, $2::uuid)", [ws, owner])),
      refused,
    );
  } finally {
    await close(c);
  }
});

test("CR1-R50.4: the ledger lock is one 64-bit key in the app and in SQL, and no function uses the 32-bit hashtext()", { skip }, async () => {
  const c = await open();
  try {
    const ws = await workspace(c);
    const holder = await c.app.connect();
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT set_config('app.workspace_id', $1, true)", [ws]);
      await ledgerLock(holder, ws.toUpperCase());
      const got = (await c.admin.query("SELECT pg_try_advisory_xact_lock(hashtextextended('ledger:' || $1::uuid::text, 0)) AS ok", [ws])).rows[0];
      assert.equal(got.ok, false, "SQL's 'ledger:' || workspace key is the key ledgerLock() holds, whatever the id's case");
      assert.equal(ledgerLockKey(ws.toUpperCase()), `ledger:${ws}`);
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
    const fns = (await c.admin.query("SELECT proname, prosrc FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('erase_person', 'rotate_signing_key')")).rows;
    assert.equal(fns.length, 2);
    for (const f of fns) assert.match(String(f.prosrc), /hashtextextended\('ledger:' \|\| p_workspace::text, 0\)/, `${f.proname} takes the 64-bit ledger lock`);
    const old = (await c.admin.query("SELECT proname FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND prosrc ~ 'hashtext\\('")).rows;
    assert.deepEqual(old, [], "no function still takes a 32-bit hashtext() lock");
  } finally {
    await close(c);
  }
});
