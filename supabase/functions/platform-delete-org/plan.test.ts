import { describe, expect, it } from "vitest";
import { accountsToDelete, chunks, parseBody, pathsToRemove, prepareError } from "./plan";

const ORG = "3f2a9c1e-4b5d-4e6f-8a7b-9c0d1e2f3a4b";

describe("platform-delete-org", () => {
  it("body: uuid, typed name, optional delete_accounts", () => {
    expect(parseBody({ org_id: ORG.toUpperCase(), confirm: "Al-Hidayah" })).toEqual({ org_id: ORG, confirm: "Al-Hidayah", delete_accounts: false });
    expect(parseBody({ org_id: ORG, confirm: "x", delete_accounts: true })?.delete_accounts).toBe(true);
    expect(parseBody({ org_id: "nope", confirm: "x" })).toBeNull();
    expect(parseBody({ org_id: ORG, confirm: "  " })).toBeNull();
    expect(parseBody({ org_id: ORG, confirm: "x", delete_accounts: "yes" })).toBeNull();
    expect(parseBody(null)).toBeNull();
  });
  it("storage batches of 100", () => {
    expect(chunks(Array.from({ length: 250 }, (_, i) => i)).map((c) => c.length)).toEqual([100, 100, 50]);
    expect(chunks([])).toEqual([]);
  });
  it("only this masjid's folder; database paths and listed leftovers merged without duplicates", () => {
    const other = "11111111-2222-4333-8444-555555555555";
    expect(pathsToRemove(ORG, [`${ORG}/a.webp`, `${ORG}/logo.png`, `${other}/b.webp`, null, `${ORG}/../${other}/c.webp`], [`${ORG}/a.webp`, `${ORG}/left.webp`])).toEqual([
      `${ORG}/a.webp`,
      `${ORG}/logo.png`,
      `${ORG}/left.webp`,
    ]);
  });
  it("accounts: only when asked, never a platform owner, never someone still in another masjid", () => {
    const admins = [{ user_id: "a" }, { user_id: "b" }, { user_id: "owner" }];
    expect(accountsToDelete(admins, {}, ["owner"], false)).toEqual({ remove: [], kept: 0 });
    expect(accountsToDelete(admins, { b: 1 }, ["owner"], true)).toEqual({ remove: ["a"], kept: 2 });
  });
  it("prepare errors", () => {
    expect(prepareError("confirm_mismatch")).toEqual({ status: 400, error: "confirm_mismatch" });
    expect(prepareError("org_not_found")).toEqual({ status: 404, error: "org_not_found" });
    expect(prepareError("not_allowed")).toEqual({ status: 403, error: "not_allowed" });
    expect(prepareError("boom")).toEqual({ status: 500, error: "prepare_failed" });
  });
});
