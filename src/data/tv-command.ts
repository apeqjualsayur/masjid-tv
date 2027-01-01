// Owner commands to one TV (_specs/95-PRD-owner-panel.md §7.5). screen_bundle adds
// cmd {id, kind} to 'ok' and 'unchanged' while a command is < 10 minutes old; the TV runs each id
// once, also across reloads (the ids are remembered in localStorage). Pure except the injected storage.

export type TvCommandKind = "reload" | "resync";
export interface TvCommand {
  id: string;
  kind: TvCommandKind;
}

export const CMD_DONE_KEY = "mv.cmd.done";
export const CMD_DONE_MAX = 20;

/** cmd from the answer; anything unexpected (unknown kind, no id) → null, i.e. ignored. */
export function parseTvCommand(v: unknown): TvCommand | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const id = typeof o.id === "number" && Number.isFinite(o.id) ? String(o.id) : typeof o.id === "string" && o.id.trim() ? o.id.trim() : null;
  if (!id || (o.kind !== "reload" && o.kind !== "resync")) return null;
  return { id, kind: o.kind };
}

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

function readDone(storage: Storage): string[] {
  const raw = storage.getItem(CMD_DONE_KEY);
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Decides whether to run a command, and records it first. Ids done in this page load are also kept in
 * memory. `reload` runs only when the id could be saved and read back: without storage the reloaded
 * page would see the same id again and reload every minute for 10 minutes. `resync` does not leave the
 * page, so memory is enough for it.
 */
export function createCommandGate(storage: () => Storage | undefined) {
  const seen = new Set<string>();
  return function claim(cmd: TvCommand): boolean {
    if (seen.has(cmd.id)) return false;
    let persisted = false;
    let before: string[] = [];
    try {
      const s = storage();
      if (s) {
        before = readDone(s);
        if (before.includes(cmd.id)) {
          seen.add(cmd.id);
          return false;
        }
        s.setItem(CMD_DONE_KEY, JSON.stringify([...before, cmd.id].slice(-CMD_DONE_MAX)));
        persisted = readDone(s).includes(cmd.id);
      }
    } catch {
      persisted = false;
    }
    seen.add(cmd.id);
    return cmd.kind === "reload" ? persisted : true;
  };
}
