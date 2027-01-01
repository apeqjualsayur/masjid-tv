// "Status sistem" (the public status page) is for platform owners only (owner's decision, 2027-01-01).
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LangProvider } from "../i18n";

const session = { isPlatformAdmin: false };
vi.mock("../session", () => ({ useAdmin: () => session }));
vi.mock("@/lib/analytics", () => ({ statusUrl: () => "https://status.masjidview.my" }));

const { StatusLink } = await import("./AdminShell");
const html = () =>
  renderToStaticMarkup(
    <LangProvider>
      <StatusLink className="x" />
    </LangProvider>,
  );

describe("Status sistem link", () => {
  beforeEach(() => {
    session.isPlatformAdmin = false;
  });
  it("is hidden from masjid admins", () => {
    expect(html()).toBe("");
  });
  it("is shown to a platform owner", () => {
    session.isPlatformAdmin = true;
    expect(html()).toContain('href="https://status.masjidview.my"');
  });
});
