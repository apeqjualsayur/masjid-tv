// "Lihat sebagai" (_specs/95 §8.5): the read-only boundary and the rules behind it.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { isWriteRequest } from "@/lib/supabase";
import { LangProvider } from "../i18n";
import ms from "../i18n/ms.json";
import { ROUTES, endsViewAs, routeAfterSignIn, viewAsTarget, withViewAs, type Membership } from "../routing";
import { AddScreenAction } from "../screens/ScreensView";
import { ReadOnlyBoundary } from "./ReadOnly";

const html = (node: React.ReactNode) => renderToStaticMarkup(<LangProvider>{node}</LangProvider>);
const ORG = "3f2a9c1e-4b5d-4e6f-8a7b-9c0d1e2f3a4b";

const sample = (
  <>
    <AddScreenAction />
    <input name="title" />
    <select name="theme"><option>tenang</option></select>
    <textarea name="body" />
    <button type="submit">Simpan</button>
  </>
);

describe("ReadOnlyBoundary", () => {
  it("read-only: one disabled fieldset around every control (buttons, inputs, selects, textareas), with the tooltip", () => {
    const out = html(<ReadOnlyBoundary readOnly>{sample}</ReadOnlyBoundary>);
    expect(out.startsWith('<fieldset disabled=""')).toBe(true);
    expect(out).toContain(`title="${ms.viewAs.tooltip}"`);
    expect(out.indexOf("</fieldset>")).toBeGreaterThan(out.lastIndexOf("<button"));
    for (const tag of ["<button", "<input", "<select", "<textarea"]) expect(out).toContain(tag);
    expect(out).toContain(ms.screens.add); // the control stays visible
  });
  it("normal mode: nothing is disabled", () => {
    const out = html(<ReadOnlyBoundary readOnly={false}>{sample}</ReadOnlyBoundary>);
    expect(out).not.toContain("disabled");
    expect(out).not.toContain(ms.viewAs.tooltip);
  });
});

describe("?lihat= override", () => {
  it("applies to platform owners only, with a valid masjid id", () => {
    expect(viewAsTarget(`?lihat=${ORG}`, true)).toBe(ORG);
    expect(viewAsTarget(`?lihat=${ORG.toUpperCase()}`, true)).toBe(ORG);
    expect(viewAsTarget(`?lihat=${ORG}`, false)).toBeNull();
    expect(viewAsTarget("?lihat=abc", true)).toBeNull();
    expect(viewAsTarget("", true)).toBeNull();
  });
  it("kept on internal links; platform pages end it; sign-in goes to the masjid's Utama", () => {
    expect(withViewAs("?pair=123456", ORG)).toBe(`?pair=123456&lihat=${ORG}`);
    expect(withViewAs("", ORG)).toBe(`?lihat=${ORG}`);
    expect(endsViewAs("/admin/platform/")).toBe(true);
    expect(endsViewAs("/admin/utama/")).toBe(false);
    const viewAs = { orgId: ORG } as Membership;
    expect(routeAfterSignIn({ isPlatformAdmin: true, orgs: [], viewAs })).toBe(ROUTES.home);
    expect(routeAfterSignIn({ isPlatformAdmin: true, orgs: [] })).toBe(ROUTES.platform);
  });
});

describe("client write guard", () => {
  const base = "https://x.supabase.co";
  it("reads pass; writes, write RPCs, uploads and Edge Functions are refused", () => {
    expect(isWriteRequest(`${base}/rest/v1/slides?select=*`, "GET")).toBe(false);
    expect(isWriteRequest(`${base}/rest/v1/slides`, "POST")).toBe(true);
    expect(isWriteRequest(`${base}/rest/v1/organisations?id=eq.1`, "PATCH")).toBe(true);
    expect(isWriteRequest(`${base}/rest/v1/screens?id=eq.1`, "DELETE")).toBe(true);
    expect(isWriteRequest(`${base}/rest/v1/rpc/org_members`, "POST")).toBe(false);
    expect(isWriteRequest(`${base}/rest/v1/rpc/platform_log_view_as`, "POST")).toBe(false);
    expect(isWriteRequest(`${base}/rest/v1/rpc/pair_claim`, "POST")).toBe(true);
    expect(isWriteRequest(`${base}/rest/v1/rpc/reorder_slides`, "POST")).toBe(true);
    expect(isWriteRequest(`${base}/storage/v1/object/media/org/x.webp`, "POST")).toBe(true);
    expect(isWriteRequest(`${base}/storage/v1/object/list/media`, "POST")).toBe(false);
    expect(isWriteRequest(`${base}/functions/v1/notify`, "POST")).toBe(true);
    expect(isWriteRequest(`${base}/auth/v1/token?grant_type=refresh_token`, "POST")).toBe(false);
  });
});
