// Row Level Security check against a Supabase project (PRD Phase 2 §12.3).
//   npm run rls-check            (reads .env.local)
// The service-role key is used ONLY to create/delete test users, make P a platform admin, and
// verify afterwards that B's rows were not changed. Every permission check runs as a real signed-in
// test user (anon key + session) or as anon. All test data is deleted at the end, even on failure.
// Never prints any key.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

if (!URL || !ANON || !SERVICE) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY or SUPABASE_SERVICE_ROLE_KEY in .env.local (see .env.example).");
  process.exit(2);
}
if (ANON === SERVICE) {
  console.error("The anon key and the service-role key are the same value. Check .env.local.");
  process.exit(2);
}

const RUN = Date.now().toString(36);
const TAG = "rls-check";
const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const admin = createClient(URL, SERVICE, opts);
const anon = createClient(URL, ANON, opts);

// ---------------------------------------------------------------------------- reporting
let passed = 0;
let failed = 0;
const failures: string[] = [];
function report(ok: boolean, name: string, detail?: string) {
  if (ok) passed++;
  else {
    failed++;
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
  }
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? `\n        ↳ ${detail}` : ""}`);
}
/** Stops the remaining checks (cleanup still runs). */
class Fatal extends Error {}
type PgErr = { code?: string; message?: string } | null | undefined;
const fmt = (e: PgErr) => (e ? `${e.code ? `[${e.code}] ` : ""}${e.message ?? String(e)}` : "no error");
function must<T>(label: string, res: { data: T; error: PgErr }): T {
  if (res.error) throw new Fatal(`${label}: ${fmt(res.error)}`);
  return res.data;
}
/** The call must fail; optionally with a message containing `want`. */
function expectFail(name: string, res: { error: PgErr }, want?: string) {
  const e = res.error;
  if (!e) return report(false, name, "it succeeded but should have been rejected");
  if (want && !(e.message ?? "").includes(want) && e.code !== want) return report(false, name, `rejected, but with an unexpected error: ${fmt(e)}`);
  report(true, name);
}
function expectOk(name: string, res: { error: PgErr }) {
  report(!res.error, name, fmt(res.error));
}
/** For reads/updates RLS hides rows instead of erroring: no error and zero rows means blocked. */
function expectNoRows(name: string, res: { data: unknown[] | null; error: PgErr }) {
  if (res.error) return report(true, name); // an error is also a refusal
  report((res.data ?? []).length === 0, name, `returned ${(res.data ?? []).length} row(s)`);
}

// ---------------------------------------------------------------------------- users
interface TestUser {
  label: string;
  id: string;
  email: string;
  db: SupabaseClient;
}
const created: { id: string; email: string }[] = [];

async function makeUser(label: string): Promise<TestUser> {
  const email = `${TAG}-${label.toLowerCase()}-${RUN}@example.com`;
  const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true, user_metadata: { full_name: `RLS ${label}` } });
  if (error || !data.user) throw new Fatal(`create test user ${label}: ${fmt(error)}`);
  created.push({ id: data.user.id, email });
  return { label, id: data.user.id, email, db: await signIn(email) };
}

/** Sign in AS the user with the anon key: one-time magic-link token, no password, no email sent. */
async function signIn(email: string): Promise<SupabaseClient> {
  const link = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (link.error) throw new Fatal(`magic link for ${email}: ${fmt(link.error)}`);
  const db = createClient(URL, ANON, opts);
  const { error } = await db.auth.verifyOtp({ token_hash: link.data.properties.hashed_token, type: "magiclink" });
  if (error) throw new Fatal(`sign in ${email}: ${fmt(error)}`);
  return db;
}

/** Device secrets used in this run, so cleanup can remove their pairing codes. */
const secrets: string[] = [];
const secret = () => {
  const s = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
  secrets.push(s);
  return s;
};
// 1x1 WebP
const WEBP = Uint8Array.from(Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==", "base64"));
const kuliahFields = { series: "Kuliah Maghrib", topic: "[RLS check]", speaker: "[Ustaz]", date: "[Tarikh]", time: "[Masa]", venue: "[Dewan]" };
/** register_org answers a bare uuid before 0019 and {id, status, held_reason} after. */
const orgIdOf = (d: unknown) => (typeof d === "string" ? d : ((d as { id?: string } | null)?.id ?? ""));
const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();
/** Test takwim row: highest allowed Hijri year, Gregorian 2100, so no real TV ever shows it. */
const TEST_HIJRI_YEAR = 1600;

// ---------------------------------------------------------------------------- cleanup
async function cleanup(orgIds: string[]) {
  console.log("\nCleanup");
  // Also sweep leftovers from earlier interrupted runs.
  const { data: oldOrgs } = await admin.from("organisations").select("id").like("full_name", "RLS Check %");
  const ids = [...new Set([...orgIds, ...(oldOrgs ?? []).map((o) => o.id as string)])];
  for (const id of ids) {
    const { data: files } = await admin.storage.from("media").list(id, { limit: 1000 });
    if (files?.length) await admin.storage.from("media").remove(files.map((f) => `${id}/${f.name}`));
    // Bucket 'video' (migration 0020); an error before it exists is harmless.
    const { data: vids } = await admin.storage.from("video").list(id, { limit: 1000 });
    if (vids?.length) await admin.storage.from("video").remove(vids.map((f) => `${id}/${f.name}`));
  }
  if (ids.length) {
    // Order matters: slides reference media (on delete restrict); members must go with their org.
    await admin.from("slides").delete().in("org_id", ids);
    await admin.from("media").delete().in("org_id", ids);
    // Usage telemetry has no foreign keys (migration 0008); harmless if the table does not exist yet.
    await admin.from("usage_screen_daily").delete().in("org_id", ids);
    // Roster (migration 0012); harmless if the tables do not exist yet. Slots first, then petugas.
    await admin.from("roster_slots").delete().in("org_id", ids);
    await admin.from("petugas").delete().in("org_id", ids);
    const del = await admin.from("organisations").delete().in("id", ids);
    if (del.error) console.log(`  could not delete test orgs: ${fmt(del.error)}`);
  }
  // The test takwim row (hijri year 1600, year 2100: outside every bundle window). Deleted only when
  // found, because any delete on islamic_events bumps every active masjid's bundle_version.
  const { data: ev } = await admin.from("islamic_events").select("id").eq("hijri_year", TEST_HIJRI_YEAR).like("note", `[${TAG}%`);
  if (ev?.length) {
    const delEv = await admin.from("islamic_events").delete().in("id", ev.map((e) => e.id as string));
    if (delEv.error) console.log(`  could not delete the test takwim row: ${fmt(delEv.error)}`);
  }
  if (secrets.length) {
    const hashes = secrets.map((s) => createHash("sha256").update(s).digest("hex"));
    await admin.from("pairing_codes").delete().in("device_secret_hash", hashes);
  }
  // Users (cascades profiles, members, platform_admins, pair_attempts).
  const users: { id: string; email: string }[] = [...created];
  for (let page = 1; page <= 10; page++) {
    const { data } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    const batch = data?.users ?? [];
    for (const u of batch) if (u.email?.startsWith(`${TAG}-`) && !users.some((x) => x.id === u.id)) users.push({ id: u.id, email: u.email });
    if (batch.length < 200) break;
  }
  // Owner panel (migration 0017); harmless if the tables do not exist yet. Broadcasts and flags only
  // ever target the test masjid, so deleting them bumps no real masjid.
  const userIds = users.map((u) => u.id);
  if (userIds.length) await admin.from("support_tickets").delete().in("user_id", userIds);
  await admin.from("support_tickets").delete().like("message", `[${TAG}]%`);
  await admin.from("broadcasts").delete().like("title", `[${TAG}]%`);
  await admin.from("feature_flags").delete().like("key", "rls_check_%");
  for (const u of users) {
    const { error } = await admin.auth.admin.deleteUser(u.id);
    if (error) console.log(`  could not delete user ${u.email}: ${fmt(error)}`);
  }
  // Audit rows written by the test run (org, member and screen triggers, owner calls), last:
  // deleting the orgs and users above writes some too.
  if (ids.length) await admin.from("platform_audit").delete().in("org_id", ids);
  if (userIds.length) await admin.from("platform_audit").delete().in("actor", userIds);
  console.log(`  removed ${ids.length} test org(s) and ${users.length} test user(s)`);
}

// ---------------------------------------------------------------------------- checks
async function run(orgIds: string[]) {
  console.log(`Project: ${new globalThis.URL(URL).host}   run: ${RUN}\n`);

  const A = await makeUser("A");
  const B = await makeUser("B");
  const C = await makeUser("C");
  const P = await makeUser("P");
  const D = await makeUser("D");

  // 1. Registration ---------------------------------------------------------
  console.log("Registration");
  const regA = await A.db.rpc("register_org", { p_kind: "masjid", p_full_name: `RLS Check A ${RUN}`, p_short_name: "RA", p_state: "Selangor", p_district: "Petaling", p_zone: "SGR01" });
  expectOk("A registers org A (register_org)", regA);
  const regB = await B.db.rpc("register_org", { p_kind: "surau", p_full_name: `RLS Check B ${RUN}`, p_short_name: "RB", p_state: "Selangor", p_district: "Gombak", p_zone: "SGR01" });
  expectOk("B registers org B (register_org)", regB);
  if (regA.error || regB.error) throw new Fatal("registration failed; later checks depend on it");
  const orgA = orgIdOf(regA.data);
  const orgB = orgIdOf(regB.data);
  orgIds.push(orgA, orgB);
  expectFail("A calls register_org a second time -> already_has_org",
    await A.db.rpc("register_org", { p_kind: "masjid", p_full_name: `RLS Check A2 ${RUN}`, p_short_name: "RA2", p_state: "Selangor", p_district: "Petaling", p_zone: "SGR01" }), "already_has_org");
  expectFail("A cannot insert rows into members directly (adding D to org A)", await A.db.from("members").insert({ org_id: orgA, user_id: D.id, role: "pentadbir" }).select("user_id"));

  // 2. Before approval --------------------------------------------------------
  console.log("\nBefore approval (org A pending)");
  expectFail("A cannot insert a slide while org A is pending",
    await A.db.from("slides").insert({ org_id: orgA, type: "template", template_key: "kuliah", fields: kuliahFields }).select("id"));
  expectOk("A can upload a logo file to storage path A/… while pending",
    await A.db.storage.from("media").upload(`${orgA}/logo-${RUN}.webp`, WEBP, { contentType: "image/webp" }));

  // 3. Approval ----------------------------------------------------------------
  console.log("\nApproval");
  must("make P a platform admin", await admin.from("platform_admins").insert({ user_id: P.id }));
  const apA = await P.db.rpc("review_org", { p_org: orgA, p_action: "approve" });
  report(apA.data === "active", "P approves org A (review_org)", fmt(apA.error));
  const apB = await P.db.rpc("review_org", { p_org: orgB, p_action: "approve" });
  report(apB.data === "active", "P approves org B (review_org)", fmt(apB.error));
  if (apA.data !== "active" || apB.data !== "active") throw new Fatal("approval failed; later checks depend on it");
  expectFail("A (not a platform admin) cannot approve orgs", await A.db.rpc("review_org", { p_org: orgB, p_action: "suspend", p_reason: "x" }));

  // Platform list (migration 0003): registrant e-mails for platform owners only.
  const plP = await P.db.rpc("platform_org_list");
  const rowA = (plP.data as { id: string; registrant_email: string | null; status: string }[] | null)?.find((r) => r.id === orgA);
  report(!plP.error && rowA?.registrant_email === A.email && rowA?.status === "active", "P lists orgs with the registrant's e-mail (platform_org_list)", fmt(plP.error));
  expectFail("A (not a platform admin) cannot call platform_org_list", await A.db.rpc("platform_org_list"), "not_allowed");
  expectFail("anon cannot call platform_org_list", await anon.rpc("platform_org_list"));

  // Data in org B for the isolation checks (created by B itself).
  const bSlide = must("B creates a slide", await B.db.from("slides").insert({ org_id: orgB, type: "template", template_key: "kuliah", fields: kuliahFields, status: "published" }).select("id").single()) as { id: string };
  const bFile = `${orgB}/poster-${RUN}.webp`;
  must("B uploads a file", await B.db.storage.from("media").upload(bFile, WEBP, { contentType: "image/webp" }));
  const bMedia = must("B adds a media row", await B.db.from("media").insert({ org_id: orgB, path: bFile, kind: "poster", width: 1, height: 1, bytes: WEBP.length, created_by: B.id }).select("id").single()) as { id: string };
  const bPair = must("B's TV pair_start", await anon.rpc("pair_start", { p_secret: secret() })) as { code: string };
  const bScreen = must("B pairs a screen", await B.db.rpc("pair_claim", { p_code: bPair.code, p_org: orgB, p_name: "TV B" })) as string;

  // 4. Org A content + isolation from org B ----------------------------------
  console.log("\nOrg A content, isolation from org B");
  const aSlide = await A.db.from("slides").insert({ org_id: orgA, type: "template", template_key: "kuliah", fields: kuliahFields, status: "published" }).select("id").single();
  expectOk("A can create a kuliah slide in org A", aSlide);

  expectNoRows("A cannot read org B's organisation row", await A.db.from("organisations").select("id").eq("id", orgB));
  expectNoRows("A cannot read org B's slides", await A.db.from("slides").select("id").eq("org_id", orgB));
  expectNoRows("A cannot read org B's settings", await A.db.from("org_settings").select("org_id").eq("org_id", orgB));
  expectNoRows("A cannot read org B's screens", await A.db.from("screens").select("id").eq("org_id", orgB));
  expectNoRows("A cannot read org B's media", await A.db.from("media").select("id").eq("org_id", orgB));
  expectNoRows("A cannot read org B's members", await A.db.from("members").select("user_id").eq("org_id", orgB));

  expectFail("A cannot insert a slide into org B", await A.db.from("slides").insert({ org_id: orgB, type: "template", template_key: "kuliah", fields: kuliahFields }).select("id"));
  expectFail("A cannot insert a media row into org B", await A.db.from("media").insert({ org_id: orgB, path: `${orgB}/x-${RUN}.webp`, kind: "poster", width: 1, height: 1, bytes: 10, created_by: A.id }).select("id"));
  expectFail("A cannot insert an invitation directly (only invite_member)", await A.db.from("invitations").insert({ org_id: orgA, email: `${TAG}-x-${RUN}@example.com`, invited_by: A.id }).select("id"));
  expectFail("A cannot invite someone into org B (invite_member)", await A.db.rpc("invite_member", { p_org: orgB, p_email: `${TAG}-x-${RUN}@example.com` }), "not_allowed");
  expectFail("A cannot add itself as a member of org B", await A.db.from("members").insert({ org_id: orgB, user_id: A.id, role: "pentadbir" }).select("user_id"));

  expectNoRows("A cannot update org B's slides", await A.db.from("slides").update({ fields: { hacked: true } }).eq("org_id", orgB).select("id"));
  expectNoRows("A cannot update org B's settings", await A.db.from("org_settings").update({ ticker: ["hacked"] }).eq("org_id", orgB).select("org_id"));
  expectNoRows("A cannot update org B's screens", await A.db.from("screens").update({ name: "hacked" }).eq("org_id", orgB).select("id"));
  expectNoRows("A cannot update org B's organisation", await A.db.from("organisations").update({ full_name: "hacked hacked" }).eq("id", orgB).select("id"));
  expectNoRows("A cannot delete org B's slides", await A.db.from("slides").delete().eq("org_id", orgB).select("id"));
  expectNoRows("A cannot delete org B's media rows", await A.db.from("media").delete().eq("org_id", orgB).select("id"));

  expectFail("A cannot upload to storage path B/…", await A.db.storage.from("media").upload(`${orgB}/evil-${RUN}.webp`, WEBP, { contentType: "image/webp" }));
  const list = await A.db.storage.from("media").list(orgB);
  report(!list.error && (list.data ?? []).length === 0, "A cannot list storage path B/…", list.error ? fmt(list.error) : `listed ${(list.data ?? []).length} file(s)`);
  // The bucket is public by design (PRD §7: the TV needs it; paths are unguessable UUIDs), so a
  // known path is readable by anyone. What protects other orgs is that paths cannot be listed (above).
  const dl = await A.db.storage.from("media").download(bFile);
  report(!dl.error, "A can download B/… only with its exact path (public bucket by design, PRD §7; listing is blocked)", fmt(dl.error));
  await A.db.storage.from("media").remove([bFile]);
  expectFail("A cannot point org A's logo at a file in B/… (set_org_logo)", await A.db.rpc("set_org_logo", { p_org: orgA, p_path: bFile }));

  // Verify with the service role that B's data is untouched.
  // Playlist order (migration 0005): only members of the masjid can reorder its slides.
  const aSlideId = (aSlide.data as { id: string } | null)?.id;
  if (aSlideId) {
    const own = await A.db.rpc("reorder_slides", { p_org: orgA, p_ids: [aSlideId] });
    report(!own.error, "A can reorder org A's slides (reorder_slides)", fmt(own.error));
  }
  expectFail("A cannot reorder org B's slides (reorder_slides)", await A.db.rpc("reorder_slides", { p_org: orgB, p_ids: [bSlide.id] }), "not_allowed");
  const sneaky = await A.db.rpc("reorder_slides", { p_org: orgA, p_ids: [bSlide.id] });
  report(!sneaky.error && sneaky.data === 0, "A cannot move org B's slide by passing it under org A (0 rows changed)", fmt(sneaky.error) || `changed ${String(sneaky.data)}`);
  expectFail("anon cannot call reorder_slides", await anon.rpc("reorder_slides", { p_org: orgB, p_ids: [bSlide.id] }));

  const bAfter = await admin.from("slides").select("fields").eq("id", bSlide.id).single();
  report(!(bAfter.data?.fields as Record<string, unknown> | undefined)?.hacked, "Org B's slide is unchanged (checked with service role)");
  const bScreenAfter = await admin.from("screens").select("name").eq("id", bScreen).single();
  report(bScreenAfter.data?.name === "TV B", "Org B's screen is unchanged (checked with service role)");
  const bFiles = await admin.storage.from("media").list(orgB);
  report((bFiles.data ?? []).some((f) => bFile.endsWith(f.name)) && !(bFiles.data ?? []).some((f) => f.name.startsWith("evil-")), "Org B's storage folder is unchanged (checked with service role)");
  const bMediaAfter = await admin.from("media").select("id").eq("id", bMedia.id);
  report((bMediaAfter.data ?? []).length === 1, "Org B's media row still exists (checked with service role)");

  // Own files (migration 0004): members can list and really delete files in their own folder.
  const bOwn = await B.db.storage.from("media").list(orgB);
  report(!bOwn.error && (bOwn.data ?? []).some((f) => bFile.endsWith(f.name)), "B can list its own storage folder B/…", bOwn.error ? fmt(bOwn.error) : `listed ${(bOwn.data ?? []).length} file(s)`);
  const aTmp = `${orgA}/tmp-${RUN}.webp`;
  must("A uploads a temporary file", await A.db.storage.from("media").upload(aTmp, WEBP, { contentType: "image/webp" }));
  const aRm = await A.db.storage.from("media").remove([aTmp]);
  const aLeft = await admin.storage.from("media").list(orgA);
  report(!aRm.error && (aRm.data ?? []).length === 1 && !(aLeft.data ?? []).some((f) => aTmp.endsWith(f.name)), "A can really delete its own file in A/… (checked with service role)", aRm.error ? fmt(aRm.error) : `remove reported ${(aRm.data ?? []).length}`);

  // 5. Kematian rule -------------------------------------------------------------
  console.log("\nKematian");
  expectFail("kematian with ends_at more than 7 days ahead is rejected",
    await A.db.from("slides").insert({ org_id: orgA, type: "template", template_key: "kematian", fields: { name: "[Nama]" }, starts_at: inDays(0), ends_at: inDays(8) }).select("id"), "23514");
  expectFail("kematian without ends_at is rejected",
    await A.db.from("slides").insert({ org_id: orgA, type: "template", template_key: "kematian", fields: { name: "[Nama]" } }).select("id"), "23514");
  expectOk("kematian ending in 3 days is accepted",
    await A.db.from("slides").insert({ org_id: orgA, type: "template", template_key: "kematian", fields: { name: "[Nama]" }, starts_at: inDays(0), ends_at: inDays(3) }).select("id"));

  // 6. Second admin (v0.3: up to 2 equal admins, one masjid per account) -------
  console.log("\nSecond admin");
  expectFail("A invite_member(org A, B's email) -> user_has_org", await A.db.rpc("invite_member", { p_org: orgA, p_email: B.email }), "user_has_org");
  expectOk("A invites C -> ok", await A.db.rpc("invite_member", { p_org: orgA, p_email: C.email }));
  expectFail("A invites D while C's invitation is open -> invite_pending", await A.db.rpc("invite_member", { p_org: orgA, p_email: D.email }), "invite_pending");
  expectFail("B invite_member into org A -> not_allowed", await B.db.rpc("invite_member", { p_org: orgA, p_email: D.email }), "not_allowed");
  const acc = await C.db.rpc("accept_invitations");
  report(!acc.error && acc.data === orgA, "C signs in -> accept_invitations returns org A", acc.error ? fmt(acc.error) : `returned ${JSON.stringify(acc.data)}`);
  const cSet = await C.db.from("org_settings").update({ ticker: ["[C]"] }).eq("org_id", orgA).select("org_id");
  report(!cSet.error && (cSet.data ?? []).length === 1, "C can update org A settings (equal admin)", fmt(cSet.error));
  expectFail("C register_org -> already_has_org",
    await C.db.rpc("register_org", { p_kind: "surau", p_full_name: `RLS Check C ${RUN}`, p_short_name: "RC", p_state: "Selangor", p_district: "Gombak", p_zone: "SGR01" }), "already_has_org");
  expectFail("C invites D -> org_full", await C.db.rpc("invite_member", { p_org: orgA, p_email: D.email }), "org_full");
  const bSees = await B.db.rpc("org_members", { p_org: orgA });
  report(!bSees.error && (bSees.data ?? []).length === 0, "B cannot read org_members(org A)", bSees.error ? fmt(bSees.error) : `saw ${(bSees.data ?? []).length} row(s)`);
  const aSees = (await A.db.rpc("org_members", { p_org: orgA })).data as { email: string; is_me: boolean }[] | null;
  report((aSees ?? []).length === 2 && (aSees ?? []).some((m) => m.email === A.email && m.is_me), "A reads org_members(org A): 2 admins, own row marked is_me");
  expectNoRows("B cannot delete org A members", await B.db.from("members").delete().eq("org_id", orgA).eq("user_id", C.id).select("user_id"));
  const rmC = await A.db.from("members").delete().eq("org_id", orgA).eq("user_id", C.id).select("user_id");
  report(!rmC.error && (rmC.data ?? []).length === 1, "A removes C -> ok", fmt(rmC.error));
  expectFail("A removes self as the last admin -> last_pentadbir", await A.db.from("members").delete().eq("org_id", orgA).eq("user_id", A.id).select("user_id"), "last_pentadbir");

  // 7. Pairing --------------------------------------------------------------------
  console.log("\nPairing");
  const tvSecret = secret();
  const start = await anon.rpc("pair_start", { p_secret: tvSecret });
  const code = (start.data as { status?: string; code?: string } | null)?.code;
  report(!start.error && /^[0-9]{6}$/.test(code ?? ""), "anon pair_start → 6-digit code", start.error ? fmt(start.error) : JSON.stringify(start.data));
  if (!code) throw new Fatal("no pairing code; later checks depend on it");
  const wrong = code === "000000" ? "000001" : "000000";
  const wrongClaim = await A.db.rpc("pair_claim", { p_code: wrong, p_org: orgA, p_name: "TV A" });
  report(!wrongClaim.error && wrongClaim.data === null, "A pair_claim with a wrong code fails (returns null, migration 0002)",
    wrongClaim.error ? `raised ${fmt(wrongClaim.error)} — has migration 0002 been run?` : `returned ${JSON.stringify(wrongClaim.data)}`);
  const claim = await A.db.rpc("pair_claim", { p_code: code, p_org: orgA, p_name: "TV A", p_theme: "alam", p_layout: "bottom" });
  expectOk("A pair_claim with the right code succeeds", claim);
  const screenA = claim.data as string;
  const status = await anon.rpc("pair_status", { p_secret: tvSecret });
  report((status.data as { status?: string } | null)?.status === "paired", "anon pair_status → paired", JSON.stringify(status.data ?? status.error));
  const cStart = await anon.rpc("pair_start", { p_secret: secret() });
  const cCode = (cStart.data as { code?: string } | null)?.code ?? "";
  expectFail("D (no masjid) pair_claim for org A fails", await D.db.rpc("pair_claim", { p_code: cCode, p_org: orgA, p_name: "TV D" }), "not_allowed");
  expectNoRows("D (no masjid) cannot update org A's screens", await D.db.from("screens").update({ name: "D" }).eq("id", screenA).select("id"));
  expectFail("A cannot pair a TV into org B", await A.db.rpc("pair_claim", { p_code: cCode, p_org: orgB, p_name: "TV X" }), "not_allowed");
  expectNoRows("anon cannot read the screens table directly", await anon.from("screens").select("id").limit(5));
  expectNoRows("anon cannot read the pairing_codes table directly", await anon.from("pairing_codes").select("code").limit(5));

  // Extra (PRD §10): brute-force limit of 10 failed pair_claim attempts per user per hour.
  // Uses P (an active admin is needed) so A is unaffected.
  const pReg = orgIdOf(must("P registers an org for the limit check", await P.db.rpc("register_org", { p_kind: "surau", p_full_name: `RLS Check P ${RUN}`, p_short_name: "RP", p_state: "Selangor", p_district: "Klang", p_zone: "SGR01" })));
  orgIds.push(pReg);
  must("P approves its own org", await P.db.rpc("review_org", { p_org: pReg, p_action: "approve" }));
  for (let i = 0; i < 10; i++) await P.db.rpc("pair_claim", { p_code: String(100000 + i), p_org: pReg, p_name: "x" });
  // Note: with 0002 a wrong code returns null (not an error), so each of these is recorded.
  const recorded = await admin.from("pair_attempts").select("id", { count: "exact", head: true }).eq("user_id", P.id);
  expectFail(`after 10 wrong codes the 11th pair_claim is refused (too_many_attempts) [extra, PRD §10] — failed attempts recorded: ${recorded.count ?? "?"}`,
    await P.db.rpc("pair_claim", { p_code: "199999", p_org: pReg, p_name: "x" }), "too_many_attempts");

  await round2Checks(A, orgA);

  // 8. screen_bundle --------------------------------------------------------------
  console.log("\nScreen bundle (TV sync)");
  const b1 = await anon.rpc("screen_bundle", { p_secret: tvSecret, p_since: 0 });
  const v1 = (b1.data as { status?: string; version?: number } | null)?.version ?? 0;
  report((b1.data as { status?: string } | null)?.status === "ok" && v1 > 0, "anon screen_bundle → status ok + version", JSON.stringify((b1.data as object) ?? b1.error).slice(0, 160));
  const slidesInBundle = ((b1.data as { slides?: { templateKey?: string }[] } | null)?.slides ?? []).length;
  report(slidesInBundle >= 1, "bundle contains org A's published slide", `${slidesInBundle} slide(s)`);
  const b2 = await anon.rpc("screen_bundle", { p_secret: tvSecret, p_since: v1 });
  report((b2.data as { status?: string } | null)?.status === "unchanged", "second call with that version → unchanged", JSON.stringify(b2.data ?? b2.error));
  await usageChecks(A, P, screenA);
  await fullscreenFeedbackChecks(A, B, P, orgA, orgB, tvSecret, screenA);
  await soundChecks(A, B, tvSecret, screenA);
  await enhancementChecks(A, B, P, orgA, orgB, tvSecret, orgIds);
  await opsChecks(A, P);
  await ownerPanelChecks(A, B, P, orgA, tvSecret, screenA);
  await autoApproveChecks(A, P, orgIds);
  await videoChecks(A, B, P, orgA, orgB, tvSecret);
  const iq =await A.db.from("org_settings").update({ iqamah_min: { subuh: 10, zohor: 10, asar: 10, maghrib: 9, isyak: 10 } }).eq("org_id", orgA).select("org_id");
  report(!iq.error && (iq.data ?? []).length === 1, "A updates org A's iqamah minutes", fmt(iq.error));
  const b3 = await anon.rpc("screen_bundle", { p_secret: tvSecret, p_since: v1 });
  const v3 = (b3.data as { version?: number } | null)?.version ?? 0;
  report((b3.data as { status?: string } | null)?.status === "ok" && v3 > v1, "after the iqamah change the version increases", `v${v1} → v${v3}`);
  const maghrib = (b3.data as { settings?: { iqamahMin?: { maghrib?: number } } } | null)?.settings?.iqamahMin?.maghrib;
  report(maghrib === 9, "bundle carries the new Maghrib iqamah (9)", `maghrib = ${maghrib}`);
  // Friday settings (PRD §4.6): Tetapan merges the changed keys into durations, never overwriting the rest.
  const curDur = await A.db.from("org_settings").select("durations").eq("org_id", orgA).single();
  const before = (curDur.data?.durations ?? {}) as Record<string, unknown>;
  const dur = await A.db.from("org_settings").update({ durations: { ...before, jumaatSolatMin: 20, showFridayInfo: false } }).eq("org_id", orgA).select("org_id");
  report(!dur.error && (dur.data ?? []).length === 1, "A saves org A's Jumaat settings (durations merge)", fmt(dur.error ?? curDur.error));
  const b5 = await anon.rpc("screen_bundle", { p_secret: tvSecret, p_since: v3 });
  const v5 = (b5.data as { version?: number } | null)?.version ?? 0;
  report((b5.data as { status?: string } | null)?.status === "ok" && v5 > v3, "saving durations bumps bundle_version", `v${v3} → v${v5}`);
  const bd = ((b5.data as { settings?: { durations?: Record<string, unknown> } } | null)?.settings?.durations ?? {}) as Record<string, unknown>;
  report(bd.jumaatSolatMin === 20 && bd.showFridayInfo === false && bd.khutbahMin === before.khutbahMin && bd.preAzanMin === before.preAzanMin,
    "bundle carries jumaatSolatMin 20 + showFridayInfo false, other keys kept", JSON.stringify(bd));
  const bDur = await B.db.from("org_settings").update({ durations: { khutbahMin: 10 } }).eq("org_id", orgA).select("org_id");
  report(!bDur.error && (bDur.data ?? []).length === 0, "B cannot change org A's durations (0 rows)", fmt(bDur.error));
  const rev = await A.db.from("screens").update({ revoked_at: new Date().toISOString() }).eq("id", screenA).select("id");
  report(!rev.error && (rev.data ?? []).length === 1, "A revokes the screen", fmt(rev.error));
  const b4 = await anon.rpc("screen_bundle", { p_secret: tvSecret, p_since: v5 });
  report((b4.data as { status?: string } | null)?.status === "revoked", "after revoke → revoked", JSON.stringify(b4.data ?? b4.error));
  const bOther = await anon.rpc("screen_bundle", { p_secret: secret(), p_since: 0 });
  report((bOther.data as { status?: string } | null)?.status === "revoked", "an unknown device secret gets nothing (revoked)", JSON.stringify(bOther.data ?? bOther.error));

  // 9. Last admin ----------------------------------------------------------------
  console.log("\nLast admin");
  expectFail("removing the last admin fails", await A.db.from("members").delete().eq("org_id", orgA).eq("user_id", A.id).select("user_id"), "last_pentadbir");
  expectNoRows("members rows cannot be changed by users (no update policy)", await A.db.from("members").update({ created_at: new Date().toISOString() }).eq("org_id", orgA).eq("user_id", A.id).select("user_id"));
  const stillA = await admin.from("members").select("role").eq("org_id", orgA).eq("user_id", A.id).single();
  report(stillA.data?.role === "pentadbir", "A is still admin of org A (checked with service role)");

  // 10. Rejected registration can be replaced ----------------------------------------
  console.log("\nRejected registration");
  const rej = await P.db.rpc("review_org", { p_org: orgB, p_action: "reject", p_reason: "[RLS check]" });
  report(rej.data === "rejected", "P rejects org B", fmt(rej.error));
  const reB = await B.db.rpc("register_org", { p_kind: "surau", p_full_name: `RLS Check B2 ${RUN}`, p_short_name: "RB2", p_state: "Selangor", p_district: "Gombak", p_zone: "SGR01" });
  if (reB.data) orgIds.push(orgIdOf(reB.data));
  const oldB = await admin.from("organisations").select("id").eq("id", orgB);
  report(!reB.error && (oldB.data ?? []).length === 0, "B registers again -> succeeds and the rejected org is gone", reB.error ? fmt(reB.error) : `old org rows: ${(oldB.data ?? []).length}`);

  // 11. transfer_org (platform owner only) ---------------------------------------------
  console.log("\ntransfer_org");
  expectFail("A calls transfer_org -> not_allowed", await A.db.rpc("transfer_org", { p_org: orgA, p_email: D.email }), "not_allowed");
  expectOk("P adds D to org A (1 admin) -> ok", await P.db.rpc("transfer_org", { p_org: orgA, p_email: D.email }));
  expectFail("P adds C to org A (already 2) -> org_full", await P.db.rpc("transfer_org", { p_org: orgA, p_email: C.email }), "org_full");
  expectOk("P replaces A by C -> ok", await P.db.rpc("transfer_org", { p_org: orgA, p_email: C.email, p_replace_email: A.email }));
  const cOrgs = await C.db.from("members").select("org_id").eq("user_id", C.id);
  const aOrgs = await A.db.from("members").select("org_id").eq("user_id", A.id);
  report((cOrgs.data ?? []).some((m) => m.org_id === orgA) && (aOrgs.data ?? []).length === 0, "after the replace: C sees org A, A sees no masjid", `C: ${(cOrgs.data ?? []).length}, A: ${(aOrgs.data ?? []).length}`);
  expectFail("P adds an email that already manages a masjid (B) -> user_has_org", await P.db.rpc("transfer_org", { p_org: orgA, p_email: B.email }), "user_has_org");
}

// Themes round 2 (migration 0009, _specs/40-PRD-themes-round2.md §7): the new theme ids and the
// `poster` layout, and slide targeting between a full screen and a poster screen of one masjid.
// Every screen paired here belongs to org A, so cleanup (org delete + pairing codes) removes it.
type Bundle = { status?: string; screen?: { theme?: string; layout?: string }; slides?: { id?: string }[] } | null;
async function round2Checks(A: TestUser, orgA: string) {
  console.log("\nThemes round 2 (migration 0009)");
  /** Pairs a new TV into org A; returns its secret and screen id (null when pair_claim failed). */
  const pairTv = async (theme: string, layout: string) => {
    const tv = secret();
    const start = must(`pair_start (${theme}/${layout})`, await anon.rpc("pair_start", { p_secret: tv })) as { code: string };
    const res = await A.db.rpc("pair_claim", { p_code: start.code, p_org: orgA, p_name: `TV ${theme} ${layout}`, p_theme: theme, p_layout: layout });
    return { tv, res, screen: (res.data as string | null) ?? null };
  };
  const bundle = async (tv: string) => (await anon.rpc("screen_bundle", { p_secret: tv, p_since: 0 })).data as Bundle;

  let fullTv = "";
  for (const theme of ["falak", "garis", "kerawang", "seterusnya"]) {
    const { tv, res, screen } = await pairTv(theme, "full");
    if (res.error?.code === "22P02") {
      report(false, `pair_claim accepts theme ${theme}`, "invalid enum value — apply supabase/migrations/0009_themes_round2.sql first");
      return;
    }
    report(!res.error && !!screen, `pair_claim accepts theme ${theme}`, fmt(res.error));
    const b = await bundle(tv);
    report(b?.screen?.theme === theme && b?.screen?.layout === "full", `screen_bundle returns theme "${theme}"`, JSON.stringify(b?.screen ?? b));
    if (theme === "falak") fullTv = tv;
  }

  const poster = await pairTv("tenang", "poster");
  report(!poster.res.error && !!poster.screen, "pair_claim accepts layout poster", fmt(poster.res.error));
  const pb = await bundle(poster.tv);
  report(pb?.screen?.layout === "poster", 'screen_bundle returns layout "poster"', JSON.stringify(pb?.screen ?? pb));

  // Rejected by the enum before pair_claim runs, so no pairing attempt is used up.
  const bad = await pairTv("banana", "full");
  expectFail("pair_claim rejects an unknown theme (banana)", bad.res, "22P02");
  const badLayout = await pairTv("tenang", "carousel");
  expectFail("pair_claim rejects an unknown layout (carousel)", badLayout.res, "22P02");

  if (!poster.screen || !fullTv) return;
  const target = await A.db
    .from("slides")
    .insert({ org_id: orgA, type: "template", template_key: "kuliah", fields: kuliahFields, status: "published", screen_ids: [poster.screen] })
    .select("id")
    .single();
  expectOk("A creates a slide targeted only to the poster screen", target);
  const id = (target.data as { id: string } | null)?.id;
  if (!id) return;
  const onFull = (await bundle(fullTv))?.slides ?? [];
  report(!onFull.some((sl) => sl.id === id), "the targeted slide is NOT in the full screen's bundle", `${onFull.length} slide(s) in the full screen's bundle`);
  const onPoster = (await bundle(poster.tv))?.slides ?? [];
  report(onPoster.some((sl) => sl.id === id), "the targeted slide IS in the poster screen's bundle", `${onPoster.length} slide(s) in the poster screen's bundle`);
}

// TV full-screen status and admin feedback (migration 0010). B is still a member of org B here.
async function fullscreenFeedbackChecks(A: TestUser, B: TestUser, P: TestUser, orgA: string, orgB: string, tvSecret: string, screenA: string) {
  console.log("\nFull-screen status + feedback (migration 0010)");
  const probe = await A.db.rpc("send_feedback", { p_org: orgA, p_message: `[RLS check] ${RUN}`, p_page: "/admin/maklum-balas/", p_app_version: "rls-check" });
  if (probe.error?.code === "PGRST202") {
    report(false, "migration 0010 is applied", "send_feedback not found — apply supabase/migrations/0010_fullscreen_feedback.sql first");
    return;
  }
  report(!probe.error && typeof probe.data === "string", "A sends feedback for org A (send_feedback)", fmt(probe.error));
  expectOk("A can send a second feedback", await A.db.rpc("send_feedback", { p_org: orgA, p_message: "Kedua" }));
  expectFail("A cannot send feedback as org B", await A.db.rpc("send_feedback", { p_org: orgB, p_message: "x" }), "not_allowed");
  expectFail("an empty feedback is rejected", await A.db.rpc("send_feedback", { p_org: orgA, p_message: "   " }), "empty_message");
  expectFail("anon cannot execute send_feedback", await anon.rpc("send_feedback", { p_org: orgA, p_message: "x" }), "42501");
  expectFail("A cannot insert into feedback directly", await A.db.from("feedback").insert({ org_id: orgA, user_id: A.id, message: "direct" }).select("id"));
  const own = await A.db.from("feedback").select("message").order("created_at");
  report(!own.error && (own.data ?? []).length === 2, "A reads its own 2 feedback rows", own.error ? fmt(own.error) : `${(own.data ?? []).length} row(s)`);
  expectNoRows("B cannot read A's feedback", await B.db.from("feedback").select("id").eq("user_id", A.id));
  expectNoRows("anon cannot read feedback", await anon.from("feedback").select("id").limit(5));
  const all = await P.db.rpc("platform_feedback");
  const row = ((all.data ?? []) as { message: string; org_name: string | null; sender_email: string | null }[]).find((r) => r.message === `[RLS check] ${RUN}`);
  report(!all.error && row?.sender_email === A.email && Boolean(row?.org_name), "P (platform owner) platform_feedback → message with masjid name and sender e-mail", all.error ? fmt(all.error) : JSON.stringify(row ?? null));
  expectFail("A (not a platform owner) platform_feedback → not_allowed", await A.db.rpc("platform_feedback"), "not_allowed");
  expectFail("anon cannot execute platform_feedback", await anon.rpc("platform_feedback"), "42501");

  const tab = await anon.rpc("screen_bundle", { p_secret: tvSecret, p_since: 0, p_app_version: "rls-check", p_view_mode: "tab" });
  const mode1 = (await admin.from("screens").select("view_mode").eq("id", screenA).single()).data?.view_mode;
  report(!tab.error && mode1 === "tab", "screen_bundle stores the TV's view mode (tab)", tab.error ? fmt(tab.error) : `view_mode = ${mode1}`);
  const bad = await anon.rpc("screen_bundle", { p_secret: tvSecret, p_since: 0, p_app_version: "rls-check", p_view_mode: "banana" });
  const mode2 = (await admin.from("screens").select("view_mode").eq("id", screenA).single()).data?.view_mode;
  report(!bad.error && mode2 === "tab", "an unknown view mode is ignored (stays tab)", bad.error ? fmt(bad.error) : `view_mode = ${mode2}`);
  const old = await anon.rpc("screen_bundle", { p_secret: tvSecret, p_since: 0, p_app_version: "rls-check" });
  report(!old.error && (old.data as { status?: string } | null)?.status === "ok", "an older TV (3 arguments, no view mode) still syncs", fmt(old.error));
}

// TV sound cues (migration 0011, _specs/50-PRD-sound.md D4, D8). B is an admin of another masjid
// (org B) here. Screen A was paired before these checks without any sound, so it shows the default.
async function soundChecks(A: TestUser, B: TestUser, tvSecret: string, screenA: string) {
  console.log("\nSound cues (migration 0011)");
  const DEFAULT = { enabled: false, volume: 70, azan: "chime", iqamah: "hayya" };
  const same = (a: unknown, b: unknown) => JSON.stringify(a, Object.keys((a ?? {}) as object).sort()) === JSON.stringify(b, Object.keys((b ?? {}) as object).sort());
  const read = async () => (await admin.from("screens").select("sound").eq("id", screenA).single()).data?.sound as unknown;
  const probe = await admin.from("screens").select("sound").eq("id", screenA).single();
  if (probe.error) {
    report(false, "migration 0011 is applied", `${fmt(probe.error)} — apply supabase/migrations/0011_screen_sound.sql first`);
    return;
  }
  report(same(probe.data?.sound, DEFAULT), "a screen without sound settings has the default (enabled=false, volume 70, chime, hayya)", JSON.stringify(probe.data?.sound));
  const on = (await admin.from("screens").select("id", { count: "exact", head: true }).eq("org_id", (await admin.from("screens").select("org_id").eq("id", screenA).single()).data?.org_id).eq("sound->>enabled", "true")).count;
  report(on === 0, "no screen of the test masjid has sound on by default", `${on} with sound on`);

  type Bundle = { status?: string; version?: number; screen?: { sound?: unknown } } | null;
  const b0 = (await anon.rpc("screen_bundle", { p_secret: tvSecret, p_since: 0 })).data as Bundle;
  const v0 = b0?.version ?? 0;
  report(b0?.status === "ok" && same(b0?.screen?.sound, DEFAULT), "screen_bundle returns screen.sound (the default)", JSON.stringify(b0?.screen ?? b0));

  const ON = { enabled: true, volume: 40, azan: "beep", iqamah: "hayya" };
  const upd = await A.db.from("screens").update({ sound: ON }).eq("id", screenA).select("id");
  report(!upd.error && (upd.data ?? []).length === 1, "A (pentadbir) turns sound on for org A's screen", fmt(upd.error));
  const b1 = (await anon.rpc("screen_bundle", { p_secret: tvSecret, p_since: v0 })).data as Bundle;
  const v1 = b1?.version ?? 0;
  report(b1?.status === "ok" && v1 > v0, "changing sound bumps bundle_version", `v${v0} → v${v1} (${b1?.status})`);
  report(same(b1?.screen?.sound, ON), "screen_bundle returns the new screen.sound", JSON.stringify(b1?.screen?.sound));
  await A.db.from("screens").update({ sound: ON }).eq("id", screenA);
  const b2 = (await anon.rpc("screen_bundle", { p_secret: tvSecret, p_since: v1 })).data as Bundle;
  report(b2?.status === "unchanged", "saving the same sound again does not bump the version", JSON.stringify(b2));

  const bad: [string, unknown][] = [
    ["volume 150", { ...ON, volume: 150 }],
    ["volume -1", { ...ON, volume: -1 }],
    ["volume 70.5 (not an integer)", { ...ON, volume: 70.5 }],
    ['volume "70" (a string)', { ...ON, volume: "70" }],
    ["azan 'banana'", { ...ON, azan: "banana" }],
    ["iqamah 'banana'", { ...ON, iqamah: "banana" }],
    ['enabled "yes" (not a boolean)', { ...ON, enabled: "yes" }],
    ["an extra key", { ...ON, extra: 1 }],
    ["a missing key (no iqamah)", { enabled: true, volume: 40, azan: "beep" }],
    ["a non-object (string)", "on"],
    ["a non-object (array)", [true, 40, "beep", "hayya"]],
    ["null", null],
  ];
  for (const [name, value] of bad) {
    // 23514 = check constraint, 23502 = not null.
    const res = await A.db.from("screens").update({ sound: value }).eq("id", screenA).select("id");
    const e = res.error;
    report(!!e && (e.code === "23514" || e.code === "23502"), `sound with ${name} is rejected`, e ? fmt(e) : "it was saved");
  }
  report(same(await read(), ON), "after the rejected updates the screen keeps its sound (service role)", JSON.stringify(await read()));

  expectNoRows("B (admin of another masjid) cannot change org A's screen sound", await B.db.from("screens").update({ sound: DEFAULT }).eq("id", screenA).select("id"));
  expectNoRows("anon cannot change a screen's sound", await anon.from("screens").update({ sound: DEFAULT }).eq("id", screenA).select("id"));
  report(same(await read(), ON), "org A's screen sound is unchanged after B and anon tried (service role)", JSON.stringify(await read()));
}

// Enhancements (migration 0012, _specs/60-PRD-enhancements.md §9, acceptance 2, 6, 7): activity
// notices, the 3 new template keys, the platform takwim, petugas and the roster, and the two new
// bundle keys. Org A and org B are both active here; E registers a pending masjid.
async function enhancementChecks(A: TestUser, B: TestUser, P: TestUser, orgA: string, orgB: string, tvSecret: string, orgIds: string[]) {
  console.log("\nEnhancements: notices, takwim, petugas, roster (migration 0012)");
  const probe = await admin.from("petugas").select("id").limit(1);
  if (probe.error) {
    report(false, "migration 0012 is applied", `${fmt(probe.error)} — apply supabase/migrations/0012_enhancements.sql first`);
    return;
  }

  // Notices (fields.notice) -------------------------------------------------------
  const slide = (template_key: string, fields: Record<string, unknown>) =>
    A.db.from("slides").insert({ org_id: orgA, type: "template", template_key, fields }).select("id");
  const notice = (n: Record<string, unknown>) => ({ ...kuliahFields, notice: { setAt: new Date().toISOString(), prevPriority: false, ...n } });
  expectOk("a Tangguh notice (with newAt and reason) is accepted on kuliah", await slide("kuliah", notice({ kind: "tangguh", newAt: "2026-11-28T20:45", reason: "Penceramah uzur" })));
  expectOk("a Batal notice without newAt is accepted on kuliah", await slide("kuliah", notice({ kind: "batal", newAt: null, reason: null })));
  expectFail("a notice on pengumuman is rejected", await slide("pengumuman", { title: "[RLS]", body: "[RLS]", notice: { kind: "batal", newAt: null, reason: null } }), "23514");
  expectFail("Batal with a newAt is rejected", await slide("kuliah", notice({ kind: "batal", newAt: "2026-11-28T20:45" })), "23514");
  expectFail("a notice kind other than tangguh/batal is rejected", await slide("kuliah", notice({ kind: "ubah" })), "23514");
  expectFail("a notice reason of 101 characters is rejected", await slide("kuliah", notice({ kind: "tangguh", newAt: null, reason: "x".repeat(101) })), "23514");
  expectOk("a notice reason of 100 characters is accepted", await slide("kuliah", notice({ kind: "tangguh", newAt: null, reason: "x".repeat(100) })));
  for (const key of ["penangguhan", "hari_kebesaran", "jadual_petugas"]) expectOk(`template key ${key} is accepted`, await slide(key, {}));

  // Takwim (islamic_events) ------------------------------------------------------
  const TEST_EVENT = { event_key: "awal_muharram", hijri_year: TEST_HIJRI_YEAR, greg_date: "2100-01-01", status: "jangkaan", note: `[${TAG} ${RUN}]` };
  expectFail("a masjid admin (A) cannot insert into islamic_events", await A.db.from("islamic_events").insert(TEST_EVENT).select("id"), "42501");
  const E = await makeUser("E");
  const orgE = orgIdOf(must("E registers a masjid (stays pending)", await E.db.rpc("register_org", { p_kind: "surau", p_full_name: `RLS Check E ${RUN}`, p_short_name: "RE", p_state: "Selangor", p_district: "Klang", p_zone: "SGR01" })));
  orgIds.push(orgE);
  const versions = async () =>
    Object.fromEntries(((await admin.from("organisations").select("id, bundle_version").in("id", [orgA, orgB, orgE])).data ?? []).map((r) => [r.id as string, Number(r.bundle_version)]));
  const before = await versions();
  expectOk("the platform owner (P) can insert into islamic_events", await P.db.from("islamic_events").insert(TEST_EVENT).select("id"));
  const after = await versions();
  report(after[orgA] > before[orgA] && after[orgB] > before[orgB], "a takwim change bumps every active masjid's bundle_version (A and B)", `A v${before[orgA]} → v${after[orgA]}, B v${before[orgB]} → v${after[orgB]}`);
  report(after[orgE] === before[orgE], "a takwim change does not bump a pending masjid's bundle_version (E)", `E v${before[orgE]} → v${after[orgE]}`);
  const aReads = await A.db.from("islamic_events").select("id").eq("hijri_year", TEST_HIJRI_YEAR);
  report(!aReads.error && (aReads.data ?? []).length === 1, "a signed-in masjid admin (A) can read the takwim", aReads.error ? fmt(aReads.error) : `${(aReads.data ?? []).length} row(s)`);
  expectNoRows("a masjid admin (A) cannot update the takwim", await A.db.from("islamic_events").update({ status: "rasmi" }).eq("hijri_year", TEST_HIJRI_YEAR).select("id"));
  expectNoRows("anon cannot read the takwim", await anon.from("islamic_events").select("id").limit(5));

  // Petugas ------------------------------------------------------------------------
  const addP = (u: TestUser, org: string, name: string, roles: string[], sort_order = 0) =>
    u.db.from("petugas").insert({ org_id: org, name, roles, sort_order }).select("id").single();
  const r1 = await addP(A, orgA, "Ahmad Zaki", ["imam", "bilal"], 1);
  expectOk("A adds a petugas (imam + bilal) to org A", r1);
  const p1 = (r1.data as { id: string } | null)?.id;
  const p2 = (must("A adds a bilal-only petugas to org A", await addP(A, orgA, "Hamid Yusof", ["bilal"], 2)) as { id: string }).id;
  if (!p1) throw new Fatal("no petugas in org A; the roster checks depend on it");
  expectFail("A cannot add a petugas to org B", await A.db.from("petugas").insert({ org_id: orgB, name: "[RLS]", roles: ["imam"] }).select("id"), "42501");
  const pB = (must("B adds a petugas to org B", await addP(B, orgB, "Imam Surau B", ["imam"])) as { id: string }).id;
  expectNoRows("B cannot read org A's petugas", await B.db.from("petugas").select("id").eq("org_id", orgA));
  expectNoRows("B cannot update org A's petugas", await B.db.from("petugas").update({ name: "hacked" }).eq("org_id", orgA).select("id"));
  expectFail("a pending masjid (E) cannot add a petugas", await E.db.from("petugas").insert({ org_id: orgE, name: "[RLS]", roles: ["imam"] }).select("id"), "42501");
  expectFail("a petugas with an unknown role (khatib) is rejected", await A.db.from("petugas").insert({ org_id: orgA, name: "[RLS]", roles: ["khatib"] }).select("id"), "23514");

  // Roster (roster_save) --------------------------------------------------------------
  const grid = [
    { day: 1, waktu: null, role: "imam", petugasId: p1 },
    { day: 1, waktu: null, role: "bilal", petugasId: p2 },
    { day: 2, waktu: "maghrib", role: "imam", petugasId: p1 },
    { day: 2, waktu: null, role: "bilal", petugasId: p1 },
  ];
  const slotCount = async () => (await admin.from("roster_slots").select("id", { count: "exact", head: true }).eq("org_id", orgA)).count;
  const saved = await A.db.rpc("roster_save", { p_org: orgA, p_slots: grid });
  report(!saved.error && saved.data === 4, "A saves org A's roster (roster_save → 4 slots)", saved.error ? fmt(saved.error) : `returned ${JSON.stringify(saved.data)}`);
  expectFail("A cannot save org B's roster (roster_save → not_allowed)", await A.db.rpc("roster_save", { p_org: orgB, p_slots: [] }), "not_allowed");
  expectFail("roster_save rejects a petugas without that role (bilal-only as imam)", await A.db.rpc("roster_save", { p_org: orgA, p_slots: [{ day: 3, waktu: null, role: "imam", petugasId: p2 }] }), "bad_petugas");
  expectFail("roster_save rejects another masjid's petugas", await A.db.rpc("roster_save", { p_org: orgA, p_slots: [{ day: 3, waktu: null, role: "imam", petugasId: pB }] }), "bad_petugas");
  expectFail("roster_save rejects a duplicate slot", await A.db.rpc("roster_save", { p_org: orgA, p_slots: [...grid, grid[0]] }), "23505");
  expectFail("roster_save rejects more than 100 slots", await A.db.rpc("roster_save", { p_org: orgA, p_slots: Array.from({ length: 101 }, (_, i) => ({ day: (i % 7) + 1, waktu: null, role: "imam", petugasId: p1 })) }), "bad_slots");
  const kept = await slotCount();
  report(kept === 4, "after the rejected saves org A keeps its previous grid (4 slots, service role)", `${kept} slot(s)`);
  expectFail("A cannot insert into roster_slots directly", await A.db.from("roster_slots").insert({ org_id: orgA, day_of_week: 3, role: "imam", petugas_id: p1 }).select("id"), "42501");
  expectFail("anon cannot execute roster_save", await anon.rpc("roster_save", { p_org: orgA, p_slots: [] }), "42501");
  expectNoRows("B cannot read org A's roster", await B.db.from("roster_slots").select("id").eq("org_id", orgA));

  // Role removal: the imam slots of that petugas go, the bilal slot stays.
  expectOk("A removes the imam role from the first petugas", await A.db.from("petugas").update({ roles: ["bilal"] }).eq("id", p1).select("id"));
  const left = ((await admin.from("roster_slots").select("role, day_of_week").eq("petugas_id", p1)).data ?? []) as { role: string; day_of_week: number }[];
  report(left.length === 1 && left[0].role === "bilal", "removing the imam role deletes that petugas' imam slots (bilal slot kept)", JSON.stringify(left));

  // Bundle ------------------------------------------------------------------------------
  type RB = { status?: string; version?: number; islamicEvents?: { hijriYear?: number }[]; roster?: { petugas?: { id?: string }[]; slots?: { petugasId?: string }[] } } | null;
  const bundle = async (since = 0) => (await anon.rpc("screen_bundle", { p_secret: tvSecret, p_since: since })).data as RB;
  const b1 = await bundle();
  report(b1?.status === "ok" && Array.isArray(b1.islamicEvents) && Array.isArray(b1.roster?.petugas) && Array.isArray(b1.roster?.slots),
    "screen_bundle returns islamicEvents and roster", JSON.stringify(b1 ? { status: b1.status, islamicEvents: b1.islamicEvents, roster: b1.roster } : null).slice(0, 200));
  report(!(b1?.islamicEvents ?? []).some((e) => e.hijriYear === TEST_HIJRI_YEAR), "the test takwim row (year 2100) is outside the bundle window");
  report((b1?.roster?.petugas ?? []).some((p) => p.id === p2) && (b1?.roster?.slots ?? []).some((x) => x.petugasId === p2), "the bundle lists the active bilal-only petugas and its slot");
  report(!(b1?.roster?.petugas ?? []).some((p) => p.id === pB), "org B's petugas is not in org A's bundle");
  expectOk("A deactivates the bilal-only petugas", await A.db.from("petugas").update({ active: false }).eq("id", p2).select("id"));
  const b2 = await bundle();
  report(b2?.status === "ok" && !(b2.roster?.petugas ?? []).some((p) => p.id === p2) && !(b2.roster?.slots ?? []).some((x) => x.petugasId === p2),
    "a deactivated petugas disappears from the bundle (with its slots)", JSON.stringify(b2?.roster ?? b2).slice(0, 200));
  const un = (await bundle(b2?.version ?? 0)) as Record<string, unknown> | null;
  report(un?.status === "unchanged" && !("islamicEvents" in (un ?? {})) && !("roster" in (un ?? {})), "the 'unchanged' reply does not include islamicEvents or roster", JSON.stringify(un));

  // Limit: 40 petugas per masjid (2 above + 38 in one insert = 40; the 41st is refused).
  const fill = await A.db.from("petugas").insert(Array.from({ length: 38 }, (_, i) => ({ org_id: orgA, name: `[RLS] Petugas ${i + 3}`, roles: ["imam"], sort_order: i + 3 }))).select("id");
  report(!fill.error && (fill.data ?? []).length === 38, "A adds petugas up to 40 in org A", fill.error ? fmt(fill.error) : `${(fill.data ?? []).length} added`);
  expectFail("the 41st petugas is rejected (petugas_full)", await A.db.from("petugas").insert({ org_id: orgA, name: "[RLS] Petugas 41", roles: ["imam"] }).select("id"), "petugas_full");
}

// Ops (migration 0015, _specs/90-PRD-maintenance.md §10). Read-only or rejected calls only: nothing
// here writes to the ops tables (ops_update_settings is only called with a key it must refuse).
async function opsChecks(A: TestUser, P: TestUser) {
  console.log("\nOps (migration 0015)");
  const own = await P.db.rpc("platform_ops");
  if (own.error?.code === "PGRST202") {
    report(false, "migration 0015 (ops) is applied", "platform_ops not found — apply supabase/migrations/0015_ops.sql first");
    return;
  }
  const keys = Object.keys((own.data as Record<string, unknown> | null) ?? {});
  report(!own.error && ["backups", "screens", "tasks"].every((k) => keys.includes(k)), "P (platform owner) platform_ops → JSON with backups, screens, tasks",
    own.error ? fmt(own.error) : `keys: ${keys.join(", ")}`);
  expectFail("A (not a platform owner) platform_ops → not_allowed", await A.db.rpc("platform_ops"), "not_allowed");
  expectFail("anon cannot execute platform_ops", await anon.rpc("platform_ops"), "42501");

  const denied = "42501";
  const writers: [string, Record<string, unknown>][] = [
    ["ops_ingest", { p_kind: "rls_check", p_ok: true, p_detail: {} }],
    ["ops_scan_screens", {}],
    ["ops_report", {}],
    ["ops_mark_alert", { p_key: "rls_check", p_level: "warn" }],
  ];
  for (const [fn, args] of writers) {
    expectFail(`anon cannot execute ${fn}`, await anon.rpc(fn, args), denied);
    expectFail(`a signed-in non-owner (A) cannot execute ${fn}`, await A.db.rpc(fn, args), denied);
  }
  expectFail("A cannot mark an ops task done (ops_mark_task → not_allowed)", await A.db.rpc("ops_mark_task", { p_key: "restore_drill" }), "not_allowed");
  expectFail("A cannot change ops settings (ops_update_settings → not_allowed)", await A.db.rpc("ops_update_settings", { p: { notes: "x" } }), "not_allowed");
  expectFail("ops_update_settings rejects an unknown key (bad_key)", await P.db.rpc("ops_update_settings", { p: { hacked: 1 } }), "bad_key");
  for (const t of ["ops_settings", "ops_events", "ops_status", "ops_screen_outages", "ops_alerts", "ops_tasks"]) {
    expectNoRows(`A cannot read ${t} directly`, await A.db.from(t).select("*").limit(1));
  }
  expectNoRows("anon cannot read ops_settings directly", await anon.from("ops_settings").select("*").limit(1));
}

// Owner panel (migration 0017, _specs/95-PRD-owner-panel.md §10.1–2, §7.5). Runs while screen A is
// paired and org A is active. Broadcasts and flags target org A only, so no real masjid is bumped.
async function ownerPanelChecks(A: TestUser, B: TestUser, P: TestUser, orgA: string, tvSecret: string, screenA: string) {
  console.log("\nOwner panel (migration 0017)");
  const probe = await P.db.rpc("platform_overview", { p_days: 90 });
  if (probe.error?.code === "PGRST202") {
    report(false, "migration 0017 (owner panel) is applied", "platform_overview not found — apply supabase/migrations/0017_owner_panel.sql first");
    return;
  }
  const keys = Object.keys((probe.data as Record<string, unknown> | null) ?? {});
  report(!probe.error && ["orgs", "screens", "funnel", "pending", "tickets"].every((k) => keys.includes(k)), "P (platform owner) platform_overview → JSON with orgs, screens, funnel, pending, tickets",
    probe.error ? fmt(probe.error) : `keys: ${keys.join(", ")}`);

  // Who may call what ------------------------------------------------------------
  const nobody = "00000000-0000-0000-0000-000000000000";
  const calls: [string, Record<string, unknown>][] = [
    ["platform_overview", { p_days: 90 }], ["platform_orgs", {}], ["platform_screens", {}], ["platform_growth", {}],
    ["platform_audit_list", {}], ["platform_tickets", {}], ["platform_ticket_update", { p_id: 0, p: {} }],
    ["platform_broadcast_save", { p: {} }], ["platform_broadcast_cancel", { p_id: nobody }], ["platform_broadcasts", {}],
    ["platform_flag_save", { p_key: "rls_check_x", p_description: null, p_enabled_all: false, p_org_ids: [] }],
    ["platform_flag_delete", { p_key: "rls_check_x" }], ["platform_flags", {}],
    ["platform_command", { p_scope: "screen", p_id: nobody, p_kind: "reload" }], ["platform_bump", { p_org: nobody }],
    ["platform_org_note_save", { p_org: nobody, p_note: "x", p_tags: [] }], ["platform_contribution_save", { p: {} }],
    ["platform_contribution_delete", { p_id: 0 }], ["platform_contributions", {}], ["platform_log_view_as", { p_org: nobody }],
    ["platform_delete_org_prepare", { p_org: nobody, p_confirm: "x" }], ["platform_delete_org_finish", { p_org: nobody, p_actor: nobody }],
    ["support_submit", { p_category: "soalan", p_message: "[rls-check] anon" }], ["my_tickets", {}], ["my_broadcasts", {}], ["my_flags", {}],
  ];
  for (const [fn, args] of calls) expectFail(`anon cannot execute ${fn}`, await anon.rpc(fn, args), "42501");
  for (const fn of ["platform_overview", "platform_orgs", "platform_screens"]) expectFail(`A (masjid admin) ${fn} → not_allowed`, await A.db.rpc(fn, {}), "not_allowed");
  expectFail("A (masjid admin) platform_command → not_allowed", await A.db.rpc("platform_command", { p_scope: "screen", p_id: screenA, p_kind: "reload" }), "not_allowed");
  expectFail("A (masjid admin) platform_bump → not_allowed", await A.db.rpc("platform_bump", { p_org: orgA }), "not_allowed");
  expectFail("a signed-in user (P, even the owner) cannot execute platform_delete_org_finish (service role only)",
    await P.db.rpc("platform_delete_org_finish", { p_org: nobody, p_actor: P.id }), "42501");

  // Audit (§7.2): org A was approved once by P at the start of the run -------------
  const aud = await admin.from("platform_audit").select("actor, action").eq("org_id", orgA).eq("action", "org.approve");
  report(!aud.error && (aud.data ?? []).length === 1 && aud.data?.[0]?.actor === P.id, "approving org A wrote exactly one org.approve audit row, actor P (service role)",
    aud.error ? fmt(aud.error) : JSON.stringify(aud.data));
  const reg = await admin.from("platform_audit").select("action").eq("org_id", orgA).eq("action", "org.register");
  report((reg.data ?? []).length === 1, "registering org A wrote one org.register audit row", JSON.stringify(reg.data ?? reg.error));

  // Tickets (§6.3) -----------------------------------------------------------------
  const t1 = await A.db.rpc("support_submit", { p_category: "soalan", p_message: `[rls-check] soalan ${RUN}`, p_context: { page: "/admin/", evil: "x".repeat(50) } });
  const ref = (t1.data as { ref?: string } | null)?.ref ?? "";
  report(!t1.error && /^MV-\d{6}$/.test(ref), "A submits a ticket → reference MV-000000 style", t1.error ? fmt(t1.error) : JSON.stringify(t1.data));
  const mineA = ((await A.db.rpc("my_tickets")).data ?? []) as { ref: string }[];
  report(mineA.some((x) => x.ref === ref), "A sees the ticket in my_tickets");
  const mineB = await B.db.rpc("my_tickets");
  report(!mineB.error && ((mineB.data ?? []) as unknown[]).length === 0, "B sees no tickets in my_tickets", mineB.error ? fmt(mineB.error) : `${((mineB.data ?? []) as unknown[]).length} ticket(s)`);
  const own = ((await P.db.rpc("platform_tickets", { p_status: "baru" })).data ?? []) as { ref: string; user_email: string | null; context: Record<string, unknown> }[];
  const row = own.find((x) => x.ref === ref);
  report(row?.user_email === A.email && row.context.page === "/admin/" && !("evil" in row.context), "P sees it in platform_tickets with A's e-mail; unknown context keys are dropped", JSON.stringify(row ?? null));
  expectFail("a ticket message under 10 characters is rejected", await A.db.rpc("support_submit", { p_category: "soalan", p_message: "pendek" }), "23514");
  for (let i = 2; i <= 5; i++) must(`A submits ticket ${i}`, await A.db.rpc("support_submit", { p_category: "lain", p_message: `[rls-check] tiket ${i} ${RUN}` }));
  expectFail("the 6th ticket in 24 h → too_many_tickets", await A.db.rpc("support_submit", { p_category: "lain", p_message: `[rls-check] tiket 6 ${RUN}` }), "too_many_tickets");

  // TV commands (§7.5) ----------------------------------------------------------------
  type TB = Record<string, unknown> & { status?: string; cmd?: { id?: number; kind?: string }; broadcasts?: { id?: string }[]; flags?: string[] };
  const bundle = async (since: number) => (await anon.rpc("screen_bundle", { p_secret: tvSecret, p_since: since })).data as TB | null;
  const quiet = await bundle(1e12);
  report(quiet?.status === "unchanged" && JSON.stringify(Object.keys(quiet ?? {}).sort()) === '["status","version"]',
    "with no command pending, 'unchanged' has only status and version (same size as before 0017)", JSON.stringify(quiet));
  const cmd = await P.db.rpc("platform_command", { p_scope: "screen", p_id: screenA, p_kind: "reload" });
  report(!cmd.error && cmd.data === 1, "P platform_command('screen', screen A, 'reload') → 1 screen", cmd.error ? fmt(cmd.error) : JSON.stringify(cmd.data));
  const withCmd = await bundle(1e12);
  report(withCmd?.status === "unchanged" && withCmd.cmd?.kind === "reload" && typeof withCmd.cmd.id === "number", "the next 'unchanged' reply carries cmd.kind = reload", JSON.stringify(withCmd));
  const full = await bundle(0);
  report(full?.status === "ok" && full.cmd?.id === withCmd?.cmd?.id, "the full ('ok') reply carries the same cmd", JSON.stringify(full?.cmd ?? null));
  expectFail("platform_command rejects an unknown kind", await P.db.rpc("platform_command", { p_scope: "screen", p_id: screenA, p_kind: "wipe" }), "bad_kind");

  // Broadcasts (§6.5) --------------------------------------------------------------------
  const bc = await P.db.rpc("platform_broadcast_save", { p: {
    audience: "tv", level: "info", title: `[rls-check] Ujian ${RUN}`, body: "[rls-check] makluman ujian",
    starts_at: new Date(Date.now() - 60_000).toISOString(), ends_at: new Date(Date.now() + 3_600_000).toISOString(), org_ids: [orgA] } });
  const bcId = bc.data as string | null;
  report(!bc.error && !!bcId, "P saves a TV broadcast for org A only", fmt(bc.error));
  const withBc = await bundle(0);
  report((withBc?.broadcasts ?? []).some((x) => x.id === bcId), "org A's full bundle lists the broadcast under broadcasts", JSON.stringify(withBc?.broadcasts ?? null).slice(0, 200));
  const aAdmin = ((await A.db.rpc("my_broadcasts")).data ?? []) as { id: string }[];
  report(!aAdmin.some((x) => x.id === bcId), "a TV-only broadcast is not in A's my_broadcasts (admin banners)");
  expectFail("a broadcast longer than 14 days is rejected", await P.db.rpc("platform_broadcast_save", { p: {
    audience: "tv", title: "[rls-check] panjang", body: "[rls-check]", starts_at: new Date().toISOString(), ends_at: inDays(15), org_ids: [orgA] } }), "23514");
  if (bcId) {
    expectOk("P cancels the broadcast", await P.db.rpc("platform_broadcast_cancel", { p_id: bcId }));
    const after = await bundle(0);
    report(!(after?.broadcasts ?? []).some((x) => x.id === bcId), "after Batal the broadcast is gone from the bundle", JSON.stringify(after?.broadcasts ?? null));
  }

  // Feature flags (acceptance 6) ---------------------------------------------------------
  const key = `rls_check_${RUN}`;
  expectOk("P saves a flag for org A only", await P.db.rpc("platform_flag_save", { p_key: key, p_description: "[rls-check]", p_enabled_all: false, p_org_ids: [orgA] }));
  const fa = ((await A.db.rpc("my_flags")).data ?? []) as string[];
  const fb = ((await B.db.rpc("my_flags")).data ?? []) as string[];
  report(fa.includes(key) && !fb.includes(key), "my_flags: A has the flag, B does not", `A: ${JSON.stringify(fa)}, B: ${JSON.stringify(fb)}`);
  const withFlag = await bundle(0);
  report((withFlag?.flags ?? []).includes(key), "org A's full bundle lists the flag under flags", JSON.stringify(withFlag?.flags ?? null));
  expectOk("P deletes the flag", await P.db.rpc("platform_flag_delete", { p_key: key }));

  // Direct table access ---------------------------------------------------------------------
  for (const t of ["platform_audit", "support_tickets", "broadcasts", "feature_flags", "screen_commands", "org_admin_notes", "contributions"]) {
    expectNoRows(`A cannot read ${t} directly`, await A.db.from(t).select("*").limit(1));
  }
  expectFail("A cannot insert into support_tickets directly", await A.db.from("support_tickets").insert({ category: "soalan", message: "[rls-check] direct" }).select("id"), "42501");
}

// Usage monitoring (migration 0008, _specs/30-PRD-usage.md §10.1). Runs after the screen above
// has made one full and one unchanged screen_bundle call.
async function usageChecks(A: TestUser, P: TestUser, screenA: string) {
  console.log("\nUsage monitoring (migration 0008)");
  const own = await P.db.rpc("platform_usage");
  if (own.error?.code === "PGRST202") {
    report(false, "migration 0008 (usage) is applied", "platform_usage not found — apply supabase/migrations/0008_usage.sql first");
    return;
  }
  const keys = Object.keys((own.data as Record<string, unknown> | null) ?? {});
  const want = ["cycle", "live", "cycle_to_date", "settings"];
  report(!own.error && want.every((k) => keys.includes(k)), "P (platform owner) platform_usage → JSON with cycle, live, cycle_to_date, settings",
    own.error ? fmt(own.error) : `keys: ${keys.join(", ")}`);
  expectFail("A (not a platform owner) platform_usage → not_allowed", await A.db.rpc("platform_usage"), "not_allowed");

  const denied = "42501"; // permission denied for function
  expectFail("anon cannot execute platform_usage", await anon.rpc("platform_usage"), denied);
  expectFail("anon cannot execute usage_report", await anon.rpc("usage_report"), denied);
  expectFail("anon cannot execute usage_note_ping",
    await anon.rpc("usage_note_ping", { p_screen: screenA, p_org: screenA, p_full: true, p_body_bytes: 1 }), denied);
  expectFail("anon cannot execute usage_set_emails", await anon.rpc("usage_set_emails", { p_day: "2000-01-01", p_sent: 1 }), denied);
  expectFail("anon cannot execute usage_mark_alert", await anon.rpc("usage_mark_alert", { p_metric: "rls-check", p_level: "warn" }), denied);

  const row = await admin.from("usage_screen_daily").select("pings").eq("screen_id", screenA);
  const pings = (row.data ?? []).reduce((n, r) => n + Number(r.pings), 0);
  report(!row.error && pings >= 1, "screen_bundle counts the TV in usage_screen_daily (pings ≥ 1, checked with service role)",
    row.error ? fmt(row.error) : `${(row.data ?? []).length} row(s), pings = ${pings}`);

  const tomorrow = new Date(Date.now() + (8 + 24) * 3_600_000).toISOString().slice(0, 10); // Malaysian date + 1
  expectFail("usage_calibrate with tomorrow's date → bad_date",
    await P.db.rpc("usage_calibrate", { p_measured_on: tomorrow, p_egress_gb: 1 }), "bad_date");
}

// ---------------------------------------------------------------------------- auto-approval (0019, _specs/95 §12)
/** The owner's auto-approval settings, put back after the run. null = migration 0019 not applied. */
type AutoSettings = { auto_approve: boolean; auto_approve_daily_max: number };
async function readAutoSettings(): Promise<AutoSettings | null> {
  const { data, error } = await admin.from("ops_settings").select("auto_approve, auto_approve_daily_max").eq("id", true).maybeSingle();
  return error || typeof data?.auto_approve !== "boolean" ? null : (data as AutoSettings);
}
const writeAutoSettings = (v: Partial<AutoSettings>) => admin.from("ops_settings").update(v).eq("id", true);

async function autoApproveChecks(A: TestUser, P: TestUser, orgIds: string[]) {
  console.log("\nAuto-approval (0019)");
  if (!savedAuto) {
    report(false, "migration 0019 (auto-approval) is applied", "ops_settings.auto_approve not found — apply supabase/migrations/0019_auto_approve.sql first");
    return;
  }
  // The registrations earlier in this run were made with the switch off → held 'off'.
  const heldOff = await admin.from("platform_audit").select("detail").eq("action", "org.register").in("org_id", orgIds.slice(0, 1));
  report((heldOff.data?.[0]?.detail as { held?: string } | undefined)?.held === "off", "with the switch off, a registration stays pending (audit detail.held = off)", JSON.stringify(heldOff.data ?? heldOff.error));

  must("switch auto-approval on for the test", await writeAutoSettings({ auto_approve: true, auto_approve_daily_max: 100 }));
  const reg = async (u: TestUser, full: string, short: string, state = "Selangor") => {
    const r = await u.db.rpc("register_org", { p_kind: "masjid", p_full_name: full, p_short_name: short, p_state: state, p_district: "Gombak", p_zone: "SGR01" });
    const d = (r.data ?? null) as { id?: string; status?: string; held_reason?: string | null } | null;
    if (d?.id) orgIds.push(d.id);
    return { error: r.error, id: d?.id ?? "", status: d?.status, held: d?.held_reason ?? null };
  };
  const F = await makeUser("F");
  const f = await reg(F, `RLS Check Auto ${RUN}`, `AU${RUN}`);
  report(!f.error && f.status === "active" && f.held === null, "a unique registration is active straight away (held_reason null)", f.error ? fmt(f.error) : JSON.stringify(f));
  const fRow = await admin.from("organisations").select("status, reviewed_at, reviewed_by").eq("id", f.id).maybeSingle();
  report(fRow.data?.status === "active" && Boolean(fRow.data?.reviewed_at) && fRow.data?.reviewed_by === null, "…with reviewed_at set and reviewed_by null (approved automatically)", JSON.stringify(fRow.data ?? fRow.error));
  const fAud = await admin.from("platform_audit").select("detail").eq("org_id", f.id).eq("action", "org.register");
  report((fAud.data?.[0]?.detail as { auto?: boolean } | undefined)?.auto === true, "…and its org.register audit row has detail.auto = true", JSON.stringify(fAud.data ?? fAud.error));

  const G = await makeUser("G");
  const g = await reg(G, `Masjid RLS Check Auto ${RUN}`, `AG${RUN}`);
  report(!g.error && g.status === "pending" && g.held === "duplicate", "the same name in the same zone stays pending (held duplicate)", g.error ? fmt(g.error) : JSON.stringify(g));
  const H = await makeUser("H");
  const h = await reg(H, `RLS Check Negeri ${RUN}`, `AH${RUN}`, "Johor");
  report(!h.error && h.status === "pending" && h.held === "zone_state", "a zone from another state stays pending (held zone_state)", h.error ? fmt(h.error) : JSON.stringify(h));
  must("set the daily maximum to 1", await writeAutoSettings({ auto_approve_daily_max: 1 }));
  const I = await makeUser("I");
  const i = await reg(I, `RLS Check Had ${RUN}`, `AI${RUN}`);
  report(!i.error && i.status === "pending" && i.held === "daily_max", "over the daily maximum stays pending (held daily_max)", i.error ? fmt(i.error) : JSON.stringify(i));

  // §12.5.6: only the owner can mark checked; a masjid admin cannot set their own org's status or reviewer.
  expectFail("A (masjid admin) platform_mark_checked → not_allowed", await A.db.rpc("platform_mark_checked", { p_org: f.id }), "not_allowed");
  expectFail("F (admin of the auto-approved masjid) platform_mark_checked on it → not_allowed", await F.db.rpc("platform_mark_checked", { p_org: f.id }), "not_allowed");
  expectFail("anon cannot execute platform_mark_checked", await anon.rpc("platform_mark_checked", { p_org: f.id }), "42501");
  expectFail("anon cannot execute platform_new_unchecked", await anon.rpc("platform_new_unchecked"), "42501");
  expectFail("A (masjid admin) platform_new_unchecked → not_allowed", await A.db.rpc("platform_new_unchecked"), "not_allowed");
  expectFail("F cannot set its own org's reviewed_by", await F.db.from("organisations").update({ reviewed_by: F.id }).eq("id", f.id).select("id"));
  expectNoRows("G cannot set its own (held) org's status to active", await G.db.from("organisations").update({ status: "active" }).eq("id", g.id).select("id"));
  const gRow = await admin.from("organisations").select("status").eq("id", g.id).maybeSingle();
  report(gRow.data?.status === "pending", "G's org is still pending", JSON.stringify(gRow.data ?? gRow.error));

  const listed = await P.db.rpc("platform_new_unchecked");
  const row = ((listed.data ?? []) as { org_id: string }[]).find((x) => x.org_id === f.id);
  report(!listed.error && Boolean(row), "P sees F's masjid under Baru didaftar — semak (platform_new_unchecked)", fmt(listed.error));
  expectOk("P marks F's masjid checked (platform_mark_checked)", await P.db.rpc("platform_mark_checked", { p_org: f.id }));
  const after = await P.db.rpc("platform_new_unchecked");
  report(!((after.data ?? []) as { org_id: string }[]).some((x) => x.org_id === f.id), "…and it leaves the list", fmt(after.error));
  expectFail("marking it checked again → not_unchecked", await P.db.rpc("platform_mark_checked", { p_org: f.id }), "not_unchecked");
  const chk = await admin.from("platform_audit").select("actor").eq("org_id", f.id).eq("action", "org.checked");
  report((chk.data ?? []).length === 1 && chk.data?.[0]?.actor === P.id, "platform_mark_checked wrote one org.checked audit row, actor P", JSON.stringify(chk.data ?? chk.error));
}

let savedAuto: AutoSettings | null = null;
/** video_enabled before the run (null before migration 0020). */
let savedVideo: boolean | null = null;

// ---------------------------------------------------------------------------- video (0020)
const MP4 = new Uint8Array(64).fill(7); // content is not inspected; the bucket checks the type and size

async function videoChecks(A: TestUser, B: TestUser, P: TestUser, orgA: string, orgB: string, tvSecret: string) {
  console.log("\nVideo slides (0020)");
  if (savedVideo === null) {
    report(false, "migration 0020 (video) is applied", "ops_settings.video_enabled not found — apply supabase/migrations/0020_video.sql first");
    return;
  }
  const vPath = `${orgA}/v-${RUN}.mp4`;
  const tPath = `${orgA}/v-${RUN}.webp`;
  // Switch off (set by main()): nothing can be uploaded.
  const q0 = await A.db.rpc("video_quota", { p_org: orgA });
  report(!q0.error && (q0.data as { enabled?: boolean } | null)?.enabled === false, "video_quota: off by default for the run", JSON.stringify(q0.data ?? q0.error));
  expectFail("with video off, A cannot upload a video file", await A.db.storage.from("video").upload(`${orgA}/off-${RUN}.mp4`, MP4, { contentType: "video/mp4" }));
  expectFail("B cannot read org A's video quota", await B.db.rpc("video_quota", { p_org: orgA }), "not_allowed");
  expectFail("anon cannot execute video_quota", await anon.rpc("video_quota", { p_org: orgA }), "42501");
  expectFail("A cannot switch video on (ops_update_settings is owner only)", await A.db.rpc("ops_update_settings", { p: { video_enabled: true } }), "not_allowed");

  expectOk("P switches video on (ops_update_settings video_enabled)", await P.db.rpc("ops_update_settings", { p: { video_enabled: true } }));
  expectOk("A uploads an MP4 to video/A/…", await A.db.storage.from("video").upload(vPath, MP4, { contentType: "video/mp4" }));
  expectFail("A cannot upload a PNG to bucket video", await A.db.storage.from("video").upload(`${orgA}/x-${RUN}.png`, WEBP, { contentType: "image/png" }));
  expectFail("A cannot upload a video into org B's folder", await A.db.storage.from("video").upload(`${orgB}/x-${RUN}.mp4`, MP4, { contentType: "video/mp4" }));
  const bList = await B.db.storage.from("video").list(orgA);
  report((bList.data ?? []).length === 0, "B cannot list org A's videos", `${(bList.data ?? []).length} file(s)`);
  must("A uploads the thumbnail to media/A/…", await A.db.storage.from("media").upload(tPath, WEBP, { contentType: "image/webp" }));

  const row = { org_id: orgA, kind: "video", width: 1920, height: 1080, created_by: A.id, thumb_path: tPath };
  const m = await A.db.from("media").insert({ ...row, path: vPath, bytes: 999, duration_s: 30.4 }).select("id, bytes").single();
  report(!m.error && (m.data as { bytes?: number } | null)?.bytes === MP4.length, "A adds the video's media row; the real file size is stored", m.error ? fmt(m.error) : JSON.stringify(m.data));
  expectFail("a video row without an uploaded file → video_missing", await A.db.from("media").insert({ ...row, path: `${orgA}/none-${RUN}.mp4`, bytes: 10, duration_s: 10 }).select("id"), "video_missing");
  expectFail("a video longer than 60 s is refused", await A.db.from("media").insert({ ...row, path: vPath.replace(".mp4", "b.mp4"), bytes: 10, duration_s: 75 }).select("id"));
  expectFail("a video row without a thumbnail is refused", await A.db.from("media").insert({ ...row, thumb_path: null, path: vPath.replace(".mp4", "c.mp4"), bytes: 10, duration_s: 10 }).select("id"));
  const mediaId = (m.data as { id?: string } | null)?.id ?? "";

  const s = await A.db.from("slides").insert({ org_id: orgA, type: "video", media_id: mediaId, status: "published", duration_s: 15 }).select("id, duration_s").single();
  report(!s.error && (s.data as { duration_s?: number } | null)?.duration_s === 31, "A creates a video slide; its length is the video's (31 s)", s.error ? fmt(s.error) : JSON.stringify(s.data));
  expectFail("a poster slide cannot use a video file", await A.db.from("slides").insert({ org_id: orgA, type: "poster", media_id: mediaId, status: "draft" }).select("id"), "video_media_kind");
  expectFail("B cannot use org A's video in org B", await B.db.from("slides").insert({ org_id: orgB, type: "video", media_id: mediaId, status: "draft" }).select("id"));

  const bundleVideo = async () => {
    const r = await anon.rpc("screen_bundle", { p_secret: tvSecret, p_since: 0 });
    const list = ((r.data as { slides?: { type?: string; media?: { kind?: string; thumbPath?: string } | null }[] } | null)?.slides ?? []).filter((x) => x.type === "video");
    return list[0] ?? null;
  };
  const inOn = await bundleVideo();
  report(inOn?.media?.kind === "video" && inOn.media.thumbPath === tPath, "with video on, the bundle carries the video slide (media.kind, thumbPath)", JSON.stringify(inOn));
  expectOk("P switches video off again", await P.db.rpc("ops_update_settings", { p: { video_enabled: false } }));
  report((await bundleVideo()) === null, "with video off, the bundle leaves video slides out");
  expectFail("with video off, a new video row is refused (video_disabled)", await A.db.from("media").insert({ ...row, path: vPath, bytes: 10, duration_s: 10 }).select("id"));

  // Storage cap: 4 files per masjid (3 in use + 1 while replacing).
  must("switch video on for the cap check", await admin.from("ops_settings").update({ video_enabled: true }).eq("id", true));
  for (const n of [2, 3, 4]) must(`A uploads video ${n}`, await A.db.storage.from("video").upload(`${orgA}/v${n}-${RUN}.mp4`, MP4, { contentType: "video/mp4" }));
  expectFail("a 5th video file for one masjid is refused", await A.db.storage.from("video").upload(`${orgA}/v5-${RUN}.mp4`, MP4, { contentType: "video/mp4" }));
  const q1 = await A.db.rpc("video_quota", { p_org: orgA });
  report((q1.data as { count?: number; maxCount?: number } | null)?.count === 1 && (q1.data as { maxCount?: number }).maxCount === 3, "video_quota counts the masjid's video rows (1 of 3)", JSON.stringify(q1.data ?? q1.error));
  must("switch video off", await admin.from("ops_settings").update({ video_enabled: false }).eq("id", true));
}

async function main() {
  const orgIds: string[] = [];
  let fatal: string | null = null;
  try {
    // 0019: the checks before the auto-approval section expect registrations to stay pending.
    savedAuto = await readAutoSettings();
    if (savedAuto) await writeAutoSettings({ auto_approve: false });
    const v = await admin.from("ops_settings").select("video_enabled").eq("id", true).maybeSingle();
    savedVideo = !v.error && typeof v.data?.video_enabled === "boolean" ? v.data.video_enabled : null;
    if (savedVideo !== null) await admin.from("ops_settings").update({ video_enabled: false }).eq("id", true);
    await run(orgIds);
  } catch (e) {
    fatal = e instanceof Fatal ? e.message : `unexpected error: ${(e as Error).message}`;
    console.log(`\nSTOPPED: ${fatal}`);
  } finally {
    if (savedAuto) {
      const back = await writeAutoSettings(savedAuto);
      console.log(back.error ? `\nCOULD NOT RESTORE auto-approval settings (${fmt(back.error)}): set them back in Kawalan → Tetapan operasi` : "\nAuto-approval settings restored");
    }
    if (savedVideo !== null) {
      const back = await admin.from("ops_settings").update({ video_enabled: savedVideo }).eq("id", true);
      console.log(back.error ? `\nCOULD NOT RESTORE the video switch (${fmt(back.error)}): set it back in Kawalan → Tetapan operasi` : "Video switch restored");
    }
    await cleanup(orgIds);
  }
  console.log(`\n${passed} passed, ${failed} failed${fatal ? " (stopped early)" : ""}`);
  if (failures.length) console.log(`\nFailed:\n${failures.map((f) => `  - ${f}`).join("\n")}`);
  process.exit(failed || fatal ? 1 : 0);
}

main();