"use client";
// Admin session: who is signed in, their masjids, the current masjid and role, platform owner.
// After every sign-in (and on each app load) pending invitations are accepted (PRD §4.1).
import type { Session } from "@supabase/supabase-js";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { initMonitoring, setMonitoringContext } from "@/lib/monitoring";
import { getSupabase, setReadOnlyGuard, supabaseConfigured } from "@/lib/supabase";
import { LangProvider, readSavedLang, useT, type Lang } from "./i18n";
import { logError } from "./log";
import { endsViewAs, pickCurrentOrg, viewAsTarget, withViewAs, type MemberRole, type Membership, type OrgStatus } from "./routing";

const ORG_KEY = "mv:org";

export type SessionStatus = "loading" | "notConfigured" | "signedOut" | "ready" | "error";

interface AdminSession {
  status: SessionStatus;
  error: string | null;
  session: Session | null;
  email: string | null;
  displayName: string | null;
  orgs: Membership[];
  isPlatformAdmin: boolean;
  current: Membership | null;
  role: MemberRole | null;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
  /** "Lihat sebagai" (_specs/95 §8.5): the masjid a platform owner is viewing read-only, or null. */
  viewAs: Membership | null;
  /** True while viewing as: every create/edit/delete control is disabled and the client refuses writes. */
  readOnly: boolean;
  exitViewAs: () => void;
}
const Ctx = createContext<AdminSession | null>(null);

type OrgRow = NonNullable<OrgJoin["organisations"]>;
const ORG_COLS = "id, full_name, short_name, kind, zone, state, district, status, status_reason, logo_path, accent_color, created_at, reviewed_at";

function toMembership(o: OrgRow, role: MemberRole): Membership {
  return {
    orgId: o.id,
    role,
    status: o.status,
    statusReason: o.status_reason,
    fullName: o.full_name,
    shortName: o.short_name,
    kind: o.kind,
    zone: o.zone,
    state: o.state,
    district: o.district,
    logoPath: o.logo_path,
    accentColor: o.accent_color,
    createdAt: o.created_at ?? null,
    reviewedAt: o.reviewed_at ?? null,
  };
}

interface OrgJoin {
  role: MemberRole;
  organisations: {
    id: string; full_name: string; short_name: string; kind: "masjid" | "surau"; zone: string; state: string; district: string;
    status: OrgStatus; status_reason: string | null; logo_path: string | null; accent_color: string;
    created_at?: string | null; reviewed_at?: string | null;
  } | null;
}

function SessionInner({ children, langRef }: { children: ReactNode; langRef: { current: (l: Lang) => void } }) {
  const { setLang } = useT();
  const [status, setStatus] = useState<SessionStatus>("loading");
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [orgs, setOrgs] = useState<Membership[]>([]);
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const loadedFor = useRef<string | null>(null);

  const load = useCallback(
    async (s: Session | null) => {
      if (!s) {
        loadedFor.current = null;
        setSession(null);
        setOrgs([]);
        setIsPlatformAdmin(false);
        setStatus("signedOut");
        return;
      }
      setSession(s);
      const sb = getSupabase();
      try {
        await sb.rpc("accept_invitations");
        const [members, admin, profile] = await Promise.all([
          sb.from("members").select(`role, organisations(${ORG_COLS})`).eq("user_id", s.user.id),
          sb.from("platform_admins").select("user_id").eq("user_id", s.user.id).maybeSingle(),
          sb.from("profiles").select("lang, display_name").eq("user_id", s.user.id).maybeSingle(),
        ]);
        if (members.error) throw members.error;
        const list: Membership[] = ((members.data ?? []) as unknown as OrgJoin[])
          .filter((m) => m.organisations)
          .map((m) => toMembership(m.organisations!, m.role))
          .sort((a, b) => a.fullName.localeCompare(b.fullName));
        setOrgs(list);
        setIsPlatformAdmin(Boolean(admin.data));
        setDisplayName((profile.data?.display_name as string | null) ?? null);
        // First load for this user: the account's language wins over this device's last choice.
        const profileLang = profile.data?.lang as Lang | undefined;
        if (loadedFor.current !== s.user.id && profileLang && profileLang !== readSavedLang()) setLang(profileLang);
        loadedFor.current = s.user.id;
        let saved: string | null = null;
        try {
          saved = localStorage.getItem(ORG_KEY);
        } catch {}
        setCurrentId(pickCurrentOrg(list, saved)?.orgId ?? null);
        setStatus("ready");
      } catch (e) {
        logError({ where: "session.load" }, e);
        setError((e as { message?: string }).message ?? String(e));
        setStatus("error");
      }
    },
    [setLang],
  );

  useEffect(() => {
    if (!supabaseConfigured()) {
      setStatus("notConfigured");
      return;
    }
    const sb = getSupabase();
    let active = true;
    sb.auth.getSession().then(({ data }) => {
      if (active) load(data.session);
    });
    const { data: sub } = sb.auth.onAuthStateChange((event, s) => {
      if (!active) return;
      if (event === "SIGNED_IN" && loadedFor.current === s?.user.id) return; // token refresh after tab focus
      if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED") load(s);
      else if (s) setSession(s);
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [load]);

  // Language changes are saved to the account too (best effort).
  useEffect(() => {
    langRef.current = (l: Lang) => {
      if (session) getSupabase().from("profiles").update({ lang: l }).eq("user_id", session.user.id).then(() => {});
    };
  }, [session, langRef]);

  // ---- Lihat sebagai: ?lihat=<org_id> for platform owners. Read in render so page guards wait for it.
  const pathname = usePathname();
  const [viewAs, setViewAs] = useState<Membership | null>(null);
  const [viewAsFailed, setViewAsFailed] = useState<string | null>(null);
  const logged = useRef<string | null>(null);
  const onPlatform = endsViewAs(pathname ?? "");
  const wanted = status === "ready" && typeof window !== "undefined" && !onPlatform ? viewAsTarget(window.location.search, isPlatformAdmin) : null;
  const resolving = wanted !== null && viewAs?.orgId !== wanted && viewAsFailed !== wanted;
  // The write guard follows the mode; it is switched on as soon as a target is wanted.
  if (typeof window !== "undefined") setReadOnlyGuard(Boolean(viewAs) || wanted !== null);

  const exitViewAs = useCallback(() => {
    setViewAs(null);
    logged.current = null;
    setReadOnlyGuard(false);
  }, []);

  useEffect(() => {
    if (status !== "ready") return;
    if (onPlatform) {
      if (viewAs) exitViewAs();
      return;
    }
    if (!resolving) {
      // Keep ?lihat= on the URL after internal navigation, so a reload stays in the mode.
      if (viewAs && !wanted) window.history.replaceState(window.history.state, "", `${window.location.pathname}${withViewAs(window.location.search, viewAs.orgId)}${window.location.hash}`);
      return;
    }
    let live = true;
    const sb = getSupabase();
    sb.from("organisations")
      .select(ORG_COLS)
      .eq("id", wanted!)
      .maybeSingle()
      .then(({ data, error: e }) => {
        if (!live) return;
        if (e || !data) {
          setViewAsFailed(wanted);
          return;
        }
        setViewAs(toMembership(data as OrgRow, "pentadbir"));
        if (logged.current !== wanted) {
          logged.current = wanted;
          sb.rpc("platform_log_view_as", { p_org: wanted }).then(({ error: le }) => {
            if (le) logError({ where: "view_as.log" }, le);
          });
        }
      });
    return () => {
      live = false;
    };
  }, [status, onPlatform, resolving, wanted, viewAs, exitViewAs, pathname]);

  const realCurrent = useMemo(() => orgs.find((o) => o.orgId === currentId) ?? null, [orgs, currentId]);
  const current = viewAs ?? realCurrent;
  useEffect(() => setMonitoringContext({ org_id: current?.orgId ?? "" }), [current?.orgId]);
  const value = useMemo<AdminSession>(
    () => ({
      status: resolving ? "loading" : status,
      error,
      session,
      email: session?.user.email ?? null,
      displayName,
      orgs,
      isPlatformAdmin,
      current,
      role: current?.role ?? null,
      refresh: () => load(session),
      signOut: async () => {
        exitViewAs();
        await getSupabase().auth.signOut();
      },
      viewAs,
      readOnly: Boolean(viewAs),
      exitViewAs,
    }),
    [status, resolving, error, session, displayName, orgs, isPlatformAdmin, current, load, viewAs, exitViewAs],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Language + session for every admin page. */
export function AdminProviders({ children }: { children: ReactNode }) {
  const langRef = useRef<(l: Lang) => void>(() => {});
  // Sentry (errors only; nothing without NEXT_PUBLIC_SENTRY_DSN).
  useEffect(() => initMonitoring("admin"), []);
  // Errors the error boundary cannot catch (async code, event handlers): logged with context.
  useEffect(() => {
    const onError = (e: ErrorEvent) => logError({ where: "window.error", source: e.filename ? e.filename.split("/").pop() : undefined, line: e.lineno }, e.error ?? e.message);
    const onRejection = (e: PromiseRejectionEvent) => logError({ where: "unhandledrejection" }, e.reason);
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  const onChange = useCallback((l: Lang) => langRef.current(l), []);
  return (
    <LangProvider onChange={onChange}>
      <SessionInner langRef={langRef}>{children}</SessionInner>
    </LangProvider>
  );
}

export function useAdmin(): AdminSession {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAdmin() must be used inside <AdminProviders>");
  return c;
}