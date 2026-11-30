// Failure logging for pages and POST routes in the Web process. The error text is masked by the logger; nothing is shown to the user.
import { createLogger } from "./platform/log/index.ts";

export function logFailure(where: string, err: unknown, write: (line: string) => void = (line) => console.log(line)): void {
  createLogger(write).log("error", `${where} failed`, {
    error_name: err instanceof Error ? err.name : typeof err,
    error_message: err instanceof Error ? err.message : String(err),
  });
}
