// S3 adapter: SigV4 vector from the AWS docs, expiry cap, encoding, 404 handling, no secrets. AC-R29.1, AC-R29.5a.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createS3Storage, ec2InstanceRoleCredentials, ecsTaskRoleCredentials, presignUrl, S3Error, S3ObjectTooLarge } from "../../src/platform/storage/s3.ts";
import { selectPorts, type LiveAdapters } from "../../src/platform/ports/index.ts";

// Built from parts so the secret scan does not flag the AWS documentation example key.
const KEY_ID = "AKIA" + "IOSFODNN7EXAMPLE";
const CREDS = { accessKeyId: KEY_ID, secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" };
const AT = new Date("2013-05-24T00:00:00Z");

test("presign matches the AWS documented example (GET, 86400s)", () => {
  const url = presignUrl({ method: "GET", host: "examplebucket.s3.amazonaws.com", path: "/test.txt", region: "us-east-1", credentials: CREDS, now: AT, expiresSeconds: 86400, signedHeaders: {} });
  assert.equal(
    url,
    `https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=${KEY_ID}%2F20130524%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404`,
  );
});

function store(fetchImpl?: (u: string, i?: { method?: string; headers?: Record<string, string> }) => Promise<Response>) {
  return createS3Storage({ region: "us-east-1", bucket: "examplebucket", host: "examplebucket.s3.amazonaws.com", credentials: CREDS, now: () => AT, fetch: fetchImpl });
}

test("presignPut signs host and content-type, is UNSIGNED-PAYLOAD, and never leaks the secret", async () => {
  const url = new URL(await store().presignPut("ws/abc", "application/octet-stream", 300));
  assert.equal(url.host, "examplebucket.s3.amazonaws.com");
  assert.equal(url.pathname, "/ws/abc");
  assert.equal(url.searchParams.get("X-Amz-SignedHeaders"), "content-type;host");
  assert.equal(url.searchParams.get("X-Amz-Expires"), "300");
  assert.match(url.searchParams.get("X-Amz-Signature")!, /^[0-9a-f]{64}$/);
  assert.ok(!url.href.includes(CREDS.secretAccessKey));
  const other = new URL(await store().presignPut("ws/abc", "image/png", 300));
  assert.notEqual(other.searchParams.get("X-Amz-Signature"), url.searchParams.get("X-Amz-Signature"));
});

test("expiry is capped at 300 seconds and floored at 1", async () => {
  assert.equal(new URL(await store().presignPut("k", "a/b", 86400)).searchParams.get("X-Amz-Expires"), "300");
  assert.equal(new URL(await store().presignPut("k", "a/b", 0)).searchParams.get("X-Amz-Expires"), "1");
});

test("session token is signed into the URL", async () => {
  const s = createS3Storage({ region: "eu-west-2", bucket: "b", credentials: async () => ({ ...CREDS, sessionToken: "TOK/en" }), now: () => AT });
  const url = new URL(await s.presignPut("k", "a/b", 60));
  assert.equal(url.searchParams.get("X-Amz-Security-Token"), "TOK/en");
  assert.equal(url.host, "b.s3.eu-west-2.amazonaws.com");
});

test("keys are encoded per segment, keeping slashes", async () => {
  const url = await store().presignPut("ws/a b+c'(d)*é", "a/b", 60);
  assert.ok(url.includes("/ws/a%20b%2Bc%27%28d%29%2A%C3%A9?"), url);
});

test("get sends a signed request and returns bytes; 404 gives null; other errors throw without secrets", async () => {
  const seen: { url: string; headers: Record<string, string> }[] = [];
  const s = store(async (url, init) => {
    seen.push({ url, headers: init?.headers ?? {} });
    if (url.endsWith("/missing")) return new Response("", { status: 404 });
    if (url.endsWith("/denied")) return new Response("secret body", { status: 403 });
    return new Response(new Uint8Array([1, 2, 3]));
  });
  assert.deepEqual([...(await s.get("ws/ok"))!], [1, 2, 3]);
  assert.equal(await s.get("ws/missing"), null);
  await assert.rejects(s.get("ws/denied"), (e: unknown) => {
    assert.ok(e instanceof S3Error && e.status === 403);
    assert.ok(!String((e as Error).message).includes(CREDS.secretAccessKey) && !(e as Error).message.includes("secret body"));
    return true;
  });
  const h = seen[0]!.headers;
  assert.match(h.authorization!, new RegExp(`^AWS4-HMAC-SHA256 Credential=${KEY_ID}/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$`));
  assert.ok(!JSON.stringify(h).includes(CREDS.secretAccessKey));
  assert.equal(seen[0]!.url, "https://examplebucket.s3.amazonaws.com/ws/ok");
});

test("get with maxBytes refuses on Content-Length and on a streamed overrun", async () => {
  const big = store(async () => new Response(new Uint8Array(10), { headers: { "content-length": "10" } }));
  await assert.rejects(big.get("k", { maxBytes: 5 }), S3ObjectTooLarge);
  const noLen = store(async () => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(4)); c.enqueue(new Uint8Array(4)); c.close(); } })));
  await assert.rejects(noLen.get("k", { maxBytes: 5 }), S3ObjectTooLarge);
  assert.equal((await noLen.get("k", { maxBytes: 8 }))!.length, 8);
});

test("delete accepts 204 and 404, throws on 500", async () => {
  const methods: string[] = [];
  for (const status of [204, 404]) await store(async (_u, i) => (methods.push(i!.method!), new Response(null, { status }))).delete("k");
  assert.deepEqual(methods, ["DELETE", "DELETE"]);
  await assert.rejects(store(async () => new Response("x", { status: 500 })).delete("k"), S3Error);
});

test("ECS task role credentials are fetched and cached until near expiry", async () => {
  let calls = 0;
  let t = AT.getTime();
  const fetchFn = async (u: string) => {
    calls++;
    assert.equal(u, "http://169.254.170.2/v2/credentials/abc");
    return new Response(JSON.stringify({ AccessKeyId: "A", SecretAccessKey: "S", Token: "T", Expiration: new Date(AT.getTime() + 3600_000).toISOString() }));
  };
  const get = ecsTaskRoleCredentials("/v2/credentials/abc", fetchFn, () => new Date(t));
  assert.deepEqual(await get(), { accessKeyId: "A", secretAccessKey: "S", sessionToken: "T" });
  await get();
  assert.equal(calls, 1);
  t += 3600_000 - 30_000;
  await get();
  assert.equal(calls, 2);
});

test("selectPorts accepts createS3Storage via LiveAdapters.storage", () => {
  const live: LiveAdapters = { storage: () => store() };
  const config = { get: (k: string) => ({ NODE_ENV: "production", S3_BUCKET: "b", SANDBOX_MODE: false, AI_MODE: "simulator" } as Record<string, unknown>)[k] };
  const ports = selectPorts(config as never, live);
  assert.equal(ports.storage.kind, "s3");
});

test("GET and DELETE carry an abort signal that fires after timeoutMs", async () => {
  let seen: AbortSignal | undefined;
  const hang = (_u: string, i?: { signal?: AbortSignal }) =>
    new Promise<Response>((_res, rej) => {
      seen = i?.signal;
      i?.signal?.addEventListener("abort", () => rej(new Error("aborted")));
    });
  const s = createS3Storage({ region: "us-east-1", bucket: "b", host: "b.example", credentials: CREDS, now: () => AT, fetch: hang, timeoutMs: 20 });
  const keepAlive = setTimeout(() => {}, 2000); // AbortSignal.timeout does not hold the event loop open
  await assert.rejects(s.get("k"), /aborted/);
  assert.ok(seen instanceof AbortSignal && seen.aborted);
  await assert.rejects(s.delete("k"), /aborted/);
  clearTimeout(keepAlive);
});

test("keys with . or .. segments are refused before any request", async () => {
  let calls = 0;
  const s = store(async () => (calls++, new Response("x")));
  for (const k of ["ws/../other/x", "./x", "ws/./x", ".."]) {
    await assert.rejects(s.get(k), /invalid storage key/);
    await assert.rejects(s.delete(k), /invalid storage key/);
    await assert.rejects(s.presignPut(k, "a/b", 60), /invalid storage key/);
  }
  assert.equal(calls, 0);
  await s.get("ws/.hidden/..name"); // dots inside a segment are fine
  assert.equal(calls, 1);
});

test("ECS credential fetch has a timeout signal and rejects a malformed response without echoing it", async () => {
  let signal: AbortSignal | undefined;
  const bad = async (_u: string, i?: { signal?: AbortSignal }) => {
    signal = i?.signal;
    return new Response(JSON.stringify({ AccessKeyId: "A", SecretAccessKey: 5, Token: "tok-secret" }));
  };
  await assert.rejects(ecsTaskRoleCredentials("/c", bad)(), (e: Error) => /malformed/.test(e.message) && !e.message.includes("tok-secret"));
  assert.ok(signal instanceof AbortSignal);
  for (const body of [{}, { AccessKeyId: "", SecretAccessKey: "S" }, { AccessKeyId: "A", SecretAccessKey: "S", Expiration: "not a date" }, { AccessKeyId: "A", SecretAccessKey: "S", Token: 1 }]) {
    await assert.rejects(ecsTaskRoleCredentials("/c", async () => new Response(JSON.stringify(body)))(), /malformed/);
  }
  await assert.rejects(ecsTaskRoleCredentials("/c", async () => new Response("null"))(), /malformed/);
});

test("concurrent ECS credential callers share one refresh, and a failure is not cached", async () => {
  let calls = 0;
  let fail = true;
  const fetchFn = async () => {
    calls++;
    await new Promise((r) => setTimeout(r, 10));
    return fail ? new Response("no", { status: 500 }) : new Response(JSON.stringify({ AccessKeyId: "A", SecretAccessKey: "S" }));
  };
  const get = ecsTaskRoleCredentials("/c", fetchFn, () => AT);
  const first = await Promise.allSettled([get(), get(), get()]);
  assert.equal(calls, 1);
  assert.ok(first.every((r) => r.status === "rejected"));
  fail = false;
  const second = await Promise.all([get(), get(), get()]);
  assert.equal(calls, 2);
  assert.ok(second.every((c) => c.accessKeyId === "A"));
});

test("EC2 instance role credentials use IMDSv2 (token, role, credentials) and cache until near expiry", async () => {
  const seen: string[] = [];
  const fetchFn = async (u: string, init?: { method?: string; headers?: Record<string, string> }) => {
    seen.push(`${init?.method ?? "GET"} ${u}`);
    if (u.endsWith("/api/token")) {
      assert.equal(init?.method, "PUT");
      assert.ok(init?.headers?.["x-aws-ec2-metadata-token-ttl-seconds"]);
      return new Response("tok123\n");
    }
    assert.equal(init?.headers?.["x-aws-ec2-metadata-token"], "tok123");
    if (u.endsWith("/security-credentials/")) return new Response("HostRole\n");
    assert.ok(u.endsWith("/security-credentials/HostRole"));
    return new Response(JSON.stringify({ Code: "Success", AccessKeyId: "A", SecretAccessKey: "S", Token: "T", Expiration: new Date(AT.getTime() + 3600_000).toISOString() }));
  };
  const get = ec2InstanceRoleCredentials(fetchFn, () => AT);
  assert.deepEqual(await get(), { accessKeyId: "A", secretAccessKey: "S", sessionToken: "T" });
  await get();
  assert.equal(seen.length, 3);
  assert.ok(seen.every((x) => x.includes("169.254.169.254")));
});

test("EC2 instance role credentials fail closed on a bad token, role name or body", async () => {
  await assert.rejects(ec2InstanceRoleCredentials(async () => new Response("no", { status: 403 }))(), S3Error);
  const badRole = async (u: string) => new Response(u.endsWith("/api/token") ? "t" : "../evil");
  await assert.rejects(ec2InstanceRoleCredentials(badRole)(), /role name is malformed/);
  const badBody = async (u: string) => new Response(u.endsWith("/api/token") ? "t" : u.endsWith("/security-credentials/") ? "R" : JSON.stringify({ AccessKeyId: "A", SecretAccessKey: "", Token: "tok-secret" }));
  await assert.rejects(ec2InstanceRoleCredentials(badBody)(), (e: Error) => /malformed/.test(e.message) && !e.message.includes("tok-secret"));
});
