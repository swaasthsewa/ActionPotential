// npm run ops:add-operator -- <email> [<database-url>] [--reset-password] [--reset-totp]   (CR1-R53.3)
// Run on the server, with OPS_TOTP_KEY and OPS_ALLOWED_EMAILS set, and OPS_DATABASE_URL unless a URL is given. The rules
// are in src/ops/add-operator.ts. The password is read from the terminal without echo (asked twice), or from the first
// line of standard input when it is piped. Needs the `pg` package.
import { ConfigError, loadOpsConfig } from "../src/platform/config/index.ts";
import { hashPassword } from "../src/platform/auth/password.ts";
import { secretBoxKey } from "../src/ops/secret-box.ts";
import { generateSecret } from "../src/ops/totp.ts";
import {
  addOperator,
  AddOperatorRefusal,
  addOperatorReport,
  firstLine,
  parseAddOperatorArgs,
  passwordKeys,
  type AddOperatorQuery,
} from "../src/ops/add-operator.ts";
import { isMain } from "./lib/files.ts";

interface Client {
  connect(): Promise<void>;
  query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  end(): Promise<void>;
}

class Cancelled extends Error {}

/** One line typed at the terminal with nothing shown. */
function promptHidden(label: string): Promise<string> {
  const stdin = process.stdin;
  process.stderr.write(label);
  return new Promise((resolve, reject) => {
    let value = "";
    const done = (fn: () => void): void => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
      process.stderr.write("\n");
      fn();
    };
    const onData = (chunk: Buffer): void => {
      const s = passwordKeys(value, chunk.toString("utf8"));
      if (!s.done) {
        value = s.value;
        return;
      }
      if ("cancelled" in s) done(() => reject(new Cancelled("cancelled")));
      else done(() => resolve(s.value));
    };
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onData);
  });
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(typeof c === "string" ? Buffer.from(c) : c);
  return Buffer.concat(chunks).toString("utf8");
}

async function readPassword(): Promise<string> {
  if (!process.stdin.isTTY) return firstLine(await readStdin());
  const first = await promptHidden("Password for the operator: ");
  const again = await promptHidden("The same password again: ");
  if (first !== again) throw new Error("The two passwords are not the same. Nothing was saved; run the command again.");
  return first;
}

export async function main(argv: readonly string[]): Promise<number> {
  const parsed = parseAddOperatorArgs(argv);
  if (!parsed.ok) {
    console.error(parsed.message);
    return 2;
  }
  let ops;
  try {
    ops = loadOpsConfig();
  } catch (e) {
    console.error(e instanceof ConfigError ? e.message : "The operator settings could not be read.");
    return 2;
  }
  const url = parsed.args.databaseUrl ?? ops.get("OPS_DATABASE_URL");
  const key = ops.get("OPS_TOTP_KEY");
  if (url === undefined) {
    console.error("Set OPS_DATABASE_URL, or give a database URL after the email.");
    return 2;
  }
  if (key === undefined) {
    console.error("Set OPS_TOTP_KEY (32 bytes in base64, openssl rand -base64 32) to the same value the Web process uses.");
    return 2;
  }
  const pg = (await import("pg" as string)) as { default: { Client: new (o: { connectionString: string }) => Client } };
  const client = new pg.default.Client({ connectionString: url });
  await client.connect();
  const transaction = async <T>(fn: (q: AddOperatorQuery) => Promise<T>): Promise<T> => {
    await client.query("BEGIN");
    try {
      const out = await fn(async (sql, params) => (await client.query(sql, params)).rows);
      await client.query("COMMIT");
      return out;
    } catch (e) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw e;
    }
  };
  try {
    const result = await addOperator(
      { allowedEmails: ops.get("OPS_ALLOWED_EMAILS"), totpKey: secretBoxKey(key), hash: (p) => hashPassword(p), newSecret: generateSecret, transaction },
      { email: parsed.args.email, resetPassword: parsed.args.resetPassword, resetTotp: parsed.args.resetTotp, readPassword },
    );
    for (const line of addOperatorReport(result)) console.log(line);
    return 0;
  } catch (e) {
    if (e instanceof AddOperatorRefusal) console.error(e.message);
    else if (e instanceof Cancelled) console.error("Cancelled. Nothing was saved.");
    // The message of a database error may hold the URL, so only our own messages and the error name are shown.
    else if (e instanceof Error && e.constructor === Error) console.error(e.message);
    else {
      const code = (e as { code?: unknown }).code;
      console.error(`The operator was not saved (${e instanceof Error ? e.name : "unknown error"}${typeof code === "string" ? `, SQLSTATE ${code}` : ""}).`);
    }
    return 1;
  } finally {
    await client.end();
  }
}

if (isMain(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e: unknown) => {
      console.error(`The operator was not saved (${e instanceof Error ? e.name : "unknown error"}).`);
      process.exitCode = 1;
    },
  );
}
