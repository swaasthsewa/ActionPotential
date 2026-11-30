// `npm run demo:refresh` (hook H9): rebuilds the Seed for the Clock reading and checks that its sample files still parse
// to the counts the demo promises. Exits 1 with the reason when they do not.
import { now } from "../src/platform/clock/index.ts";
import { checkSeed } from "./check.ts";
import { buildSeed } from "./index.ts";

const problems = checkSeed(buildSeed(now({ clockOffsetDays: 0 })));
if (problems.length > 0) {
  console.error(`demo:refresh failed:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log("demo:refresh: the Seed rebuilt and its sample chat and mailbox parse to the promised counts.");
