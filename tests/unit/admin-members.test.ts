// The Members and roles tab of /admin (CR-01 task 52.2, original task 38): CR1-R51.2 (invite, change role, remove, the
// read-only permission matrix), CR1-R51.3 (the last owner stays), AC-R1.4a (a single-use link for an email and a role, valid
// 7 days, only its hash stored), AC-R1.4b (the App sends nothing; the link travels once in the fragment), PRD 7 `members`.
// The Postgres side (transactions, audit rows, the trigger) is in tests/unit/admin-members-pg.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { hashToken } from "../../src/platform/security/tokens.ts";
import {
  DEMO_INVITE_NOTE,
  LAST_OWNER,
  MEMBERS_DONE,
  MEMBERS_ERRORS,
  inviteAction,
  inviteLink,
  inviteTokenFromHash,
  memberAction,
  membersDoneText,
  membersErrorText,
  membersTabView,
  permissionMatrix,
  type ChangeResult,
  type InviteRow,
  type MemberRow,
  type MembersStore,
} from "../../src/views/admin-members.ts";

const WS = "00000000-0000-7000-8000-0000000000aa";
const ME = "00000000-0000-7000-8000-000000000001";
const OTHER = "00000000-0000-7000-8000-000000000002";
const INVITE = "00000000-0000-7000-8000-0000000000c1";
const owner = { workspaceId: WS, memberId: ME, role: "owner" as const };
const staff = { ...owner, role: "staff" as const };

function fakeStore(results: { setRole?: ChangeResult; remove?: Exclude<ChangeResult, "unchanged">; create?: Awaited<ReturnType<MembersStore["createInvite"]>>; revoke?: "ok" | "gone" } = {}) {
  const calls: { op: string; args: unknown[] }[] = [];
  const store: MembersStore = {
    summary: async () => ({ members: 0, mcpKeys: 0, openErasureRequests: 0 }),
    list: async () => ({ members: [], invites: [] }),
    setRole: async (...args) => (calls.push({ op: "setRole", args }), results.setRole ?? "ok"),
    remove: async (...args) => (calls.push({ op: "remove", args }), results.remove ?? "ok"),
    createInvite: async (...args) => (calls.push({ op: "createInvite", args }), results.create ?? { ok: true, id: INVITE }),
    revokeInvite: async (...args) => (calls.push({ op: "revokeInvite", args }), results.revoke ?? "ok"),
  };
  return { store, calls };
}

// A made-up token of the right shape, assembled so the secret scanner does not read it as a literal.
const TOKEN = ["AbCdEf", "GhIjKl", "MnOpQr", "StUv"].join("");
const fixedToken = () => ({ token: TOKEN, hash: hashToken(TOKEN) });

// ─── The permission matrix ───

test("the permission matrix follows the role checks: staff capture, review, import and approve; only owners do the rest (PRD 7)", () => {
  const m = permissionMatrix();
  assert.deepEqual(
    m.map((r) => r.id),
    ["capture", "review", "import", "approve", "events", "consent", "export", "erase", "admin"],
  );
  for (const r of m) assert.equal(r.owner, true, `owner may ${r.id}`);
  assert.deepEqual(m.filter((r) => r.staff).map((r) => r.id), ["capture", "review", "import", "approve"]);
  assert.deepEqual(m.filter((r) => !r.staff).map((r) => r.id), ["events", "consent", "export", "erase", "admin"]);
  for (const r of m) assert.ok(r.label.length > 0 && !r.label.includes("!"), r.id);
});

// ─── The tab view ───

const members: MemberRow[] = [
  { id: ME, email: "owner@example.com", role: "owner", joinedAt: "2026-11-02T10:00:00.000Z" },
  { id: OTHER, email: "staff@example.com", role: "staff", joinedAt: "2026-12-05T23:30:00.000Z" },
  { id: "00000000-0000-7000-8000-000000000003", email: null, role: "staff", joinedAt: "2026-12-06T00:00:00.000Z" },
];
const invites: InviteRow[] = [{ id: INVITE, email: "new@example.com", role: "owner", createdAt: "2026-12-07T09:00:00.000Z", expiresAt: "2026-12-14T09:00:00.000Z" }];

test("the members list shows email, role pill, joined date and the one role action that changes something", () => {
  const v = membersTabView({ me: ME, members, invites, demo: false, query: {} });
  assert.equal(v.sentence, "3 members: 1 owner and 2 staff. 1 invite is open.");
  const [me, other, unknown] = v.members;
  assert.deepEqual(
    { who: me.who, role: me.roleLabel, pill: me.pill, joined: me.joined, you: me.you, action: me.roleAction.label, to: me.roleAction.role },
    { who: "owner@example.com", role: "Owner", pill: "pill coral", joined: "2 Nov 2026", you: true, action: "Make staff", to: "staff" },
  );
  assert.deepEqual(
    { who: other.who, pill: other.pill, joined: other.joined, you: other.you, action: other.roleAction.label, to: other.roleAction.role },
    { who: "staff@example.com", pill: "pill glass", joined: "5 Dec 2026", you: false, action: "Make owner", to: "owner" },
  );
  assert.equal(unknown.who, "An account without an email address");
  assert.match(me.roleAction.confirm, /^Make yourself staff\? You will no longer open the owner pages\.$/);
  assert.match(other.removeConfirm, /^Remove staff@example\.com from this workspace\? They lose access at once\./);
  assert.match(me.removeConfirm, /You lose access at once/);
  assert.deepEqual(v.invites, [{ id: INVITE, email: "new@example.com", roleLabel: "Owner", pill: "pill coral", until: "14 Dec 2026" }]);
  assert.equal(v.matrix.length, 9);
  assert.equal(v.demoNote, null);
  assert.equal(v.done, null);
  assert.equal(v.error, null);
});

test("a demo copy says that invited people join the copy, which is deleted after 24 hours", () => {
  const v = membersTabView({ me: ME, members: members.slice(0, 1), invites: [], demo: true, query: {} });
  assert.equal(v.demoNote, "This is a demo copy: invited people join this copy, which is deleted after 24 hours.");
  assert.equal(v.demoNote, DEMO_INVITE_NOTE);
  assert.equal(v.sentence, "1 member: 1 owner and 0 staff. No invites are open.");
});

test("?done= and ?error= map to fixed words; anything else shows nothing", () => {
  assert.equal(LAST_OWNER, "A workspace needs at least one owner. Make someone else owner first.");
  assert.equal(membersErrorText("last_owner"), LAST_OWNER);
  assert.equal(membersDoneText("revoked"), MEMBERS_DONE.revoked);
  for (const bad of [undefined, "", "toString", "__proto__", "<b>x</b>", "Your account is locked"]) {
    assert.equal(membersErrorText(bad), null, String(bad));
    assert.equal(membersDoneText(bad), null, String(bad));
  }
  for (const text of [...Object.values(MEMBERS_ERRORS), ...Object.values(MEMBERS_DONE)]) assert.ok(!text.includes("!"), text);
  const v = membersTabView({ me: ME, members, invites: [], demo: false, query: { done: "removed", error: "last_owner" } });
  assert.equal(v.done, MEMBERS_DONE.removed);
  assert.equal(v.error, LAST_OWNER);
});

// ─── The invite link in the fragment ───

test("the invite token comes back once in the fragment and is read only when it has the token's shape", () => {
  assert.equal(inviteTokenFromHash(`#invite=${TOKEN}`), TOKEN);
  assert.equal(inviteTokenFromHash(`invite=${TOKEN}`), TOKEN);
  for (const bad of ["", null, undefined, "#invite=", "#invite=short", `#invite=${TOKEN}x`, `#invite=${TOKEN}&x=1`, "#invite=<script>alert(1)</scr", `#other=${TOKEN}`]) {
    assert.equal(inviteTokenFromHash(bad), null, String(bad));
  }
  assert.equal(inviteLink("https://app.example.com/", TOKEN), `https://app.example.com/invite/${TOKEN}`);
  assert.equal(inviteLink("http://localhost:3000", TOKEN), `http://localhost:3000/invite/${TOKEN}`);
});

// ─── The actions ───

test("creating an invite stores only the token hash and answers the Members tab with the token in the fragment (AC-R1.4a, AC-R1.4b)", async () => {
  const { store, calls } = fakeStore();
  const loc = await inviteAction(store, owner, { action: "create", email: "  New.Person@Example.com ", role: "staff" }, fixedToken);
  assert.equal(loc, `/admin?tab=members&done=invited#invite=${TOKEN}`);
  assert.equal(calls.length, 1);
  const [ws, actor, invite] = calls[0].args as [string, string, { email: string; role: string; tokenHash: Buffer }];
  assert.equal(ws, WS);
  assert.equal(actor, ME);
  assert.equal(invite.email, "new.person@example.com", "the email is normalised like a sign-up email");
  assert.equal(invite.role, "staff");
  assert.deepEqual(invite.tokenHash, hashToken(TOKEN));
  assert.ok(!JSON.stringify(calls).includes(TOKEN), "the token itself never reaches the store");
  assert.ok(!loc.split("#")[0].includes(TOKEN), "the token is not in the part of the URL a server sees");
});

test("an invite is refused with the reason for a bad email, a bad role, an existing member or an open invite", async () => {
  const { store, calls } = fakeStore();
  assert.equal(await inviteAction(store, owner, { action: "create", email: "not an email", role: "staff" }, fixedToken), "/admin?tab=members&error=invite_email");
  assert.equal(await inviteAction(store, owner, { action: "create", email: "a@example.com", role: "admin" }, fixedToken), "/admin?tab=members&error=invite_role");
  assert.equal(calls.length, 0);
  const member = fakeStore({ create: { ok: false, code: "invite_member" } });
  assert.equal(await inviteAction(member.store, owner, { action: "create", email: "a@example.com", role: "owner" }, fixedToken), "/admin?tab=members&error=invite_member");
  const open = fakeStore({ create: { ok: false, code: "invite_open" } });
  assert.equal(await inviteAction(open.store, owner, { action: "create", email: "a@example.com", role: "owner" }, fixedToken), "/admin?tab=members&error=invite_open");
});

test("revoking an invite: done, already gone, or a bad id", async () => {
  const { store, calls } = fakeStore();
  assert.equal(await inviteAction(store, owner, { action: "revoke", inviteId: INVITE }, fixedToken), "/admin?tab=members&done=revoked");
  assert.deepEqual(calls[0], { op: "revokeInvite", args: [WS, ME, INVITE] });
  const gone = fakeStore({ revoke: "gone" });
  assert.equal(await inviteAction(gone.store, owner, { action: "revoke", inviteId: INVITE }, fixedToken), "/admin?tab=members&error=invite_gone");
  assert.equal(await inviteAction(store, owner, { action: "revoke", inviteId: "1 OR 1=1" }, fixedToken), "/admin?tab=members&error=bad_request");
  assert.equal(await inviteAction(store, owner, { action: "delete" }, fixedToken), "/admin?tab=members&error=bad_request");
});

test("role changes and removal answer fixed codes, and the last owner is refused with the reason (CR1-R51.3)", async () => {
  const ok = fakeStore();
  assert.equal(await memberAction(ok.store, owner, { action: "role", memberId: OTHER, role: "owner" }), "/admin?tab=members&done=role_owner");
  assert.equal(await memberAction(ok.store, owner, { action: "role", memberId: OTHER, role: "staff" }), "/admin?tab=members&done=role_staff");
  assert.equal(await memberAction(ok.store, owner, { action: "remove", memberId: OTHER }), "/admin?tab=members&done=removed");
  assert.deepEqual(ok.calls.map((c) => c.op), ["setRole", "setRole", "remove"]);
  assert.deepEqual(ok.calls[0].args, [WS, ME, OTHER, "owner"]);

  const last = fakeStore({ setRole: "last_owner", remove: "last_owner" });
  assert.equal(await memberAction(last.store, owner, { action: "role", memberId: ME, role: "staff" }), "/admin?tab=members&error=last_owner");
  assert.equal(await memberAction(last.store, owner, { action: "remove", memberId: ME }), "/admin?tab=members&error=last_owner");
  assert.equal(membersErrorText("last_owner"), LAST_OWNER);

  const gone = fakeStore({ setRole: "not_found", remove: "not_found" });
  assert.equal(await memberAction(gone.store, owner, { action: "role", memberId: OTHER, role: "owner" }), "/admin?tab=members&error=not_found");
  assert.equal(await memberAction(gone.store, owner, { action: "remove", memberId: OTHER }), "/admin?tab=members&error=not_found");
  const same = fakeStore({ setRole: "unchanged" });
  assert.equal(await memberAction(same.store, owner, { action: "role", memberId: OTHER, role: "staff" }), "/admin?tab=members&done=role_staff");

  const bad = fakeStore();
  assert.equal(await memberAction(bad.store, owner, { action: "role", memberId: OTHER, role: "admin" }), "/admin?tab=members&error=bad_request");
  assert.equal(await memberAction(bad.store, owner, { action: "role", memberId: "x", role: "owner" }), "/admin?tab=members&error=bad_request");
  assert.equal(await memberAction(bad.store, owner, { action: "promote", memberId: OTHER }), "/admin?tab=members&error=bad_request");
  assert.equal(bad.calls.length, 0);
});

test("staff posting a member or invite action are sent to /admin, which shows the refusal, and nothing is called", async () => {
  const { store, calls } = fakeStore();
  assert.equal(await memberAction(store, staff, { action: "remove", memberId: OTHER }), "/admin");
  assert.equal(await memberAction(store, staff, { action: "role", memberId: ME, role: "owner" }), "/admin");
  assert.equal(await inviteAction(store, staff, { action: "create", email: "a@example.com", role: "owner" }, fixedToken), "/admin");
  assert.equal(await inviteAction(store, staff, { action: "revoke", inviteId: INVITE }, fixedToken), "/admin");
  assert.equal(calls.length, 0);
});
