// Admin error logging: console, with context, and never with secrets (Sentry gets the same errors
// through src/lib/monitoring.ts). Anything that looks like a key, token, JWT or password is replaced
// before it is printed.
import { redact } from "@/lib/redact";

export { redact };

function describe(err: unknown): string {
  if (err instanceof Error) return `${err.name}: ${err.message}${err.stack ? `\n${err.stack}` : ""}`;
  if (err && typeof err === "object") {
    const e = err as { message?: unknown; code?: unknown; details?: unknown; hint?: unknown };
    if (e.message !== undefined) return [e.message, e.code && `code=${String(e.code)}`, e.details && `details=${String(e.details)}`, e.hint && `hint=${String(e.hint)}`].filter(Boolean).join(" ");
    try {
      return JSON.stringify(err);
    } catch {
      return String(err);
    }
  }
  return String(err);
}

/** Context that helps debugging: where it happened, the page, and safe extra fields (no user data). */
export interface LogContext {
  where: string;
  [key: string]: string | number | boolean | null | undefined;
}

/** Logs one error with context, redacted. Returns the line printed (for tests). */
export function logError(ctx: LogContext, err: unknown): string {
  const page = typeof location !== "undefined" ? location.pathname : undefined;
  const fields = Object.entries({ ...ctx, page })
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => `${k}=${String(v)}`)
    .join(" ");
  const line = redact(`[masjid-view/admin] ${fields} | ${describe(err)}`);
  console.error(line);
  return line;
}