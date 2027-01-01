// Supabase Edge Function `notify` (Deno). Sends PRD §4.3 e-mails through Resend:
//   POST { "type": "registered", "org_id": "…" }  → platform owners: new registration
//   POST { "type": "reviewed",   "org_id": "…" }  → registrant: approved / rejected
//   POST { "type": "ticket_reply", "ticket_id": 123 } → ticket sender: the owner's reply (_specs/95 §6.3)
// The app calls it after register_org / review_org succeed. It checks the caller itself
// (deployed with --no-verify-jwt so the browser's CORS preflight works), reads data with the
// service role that Supabase injects, and never returns e-mail addresses.
// Secrets: RESEND_API_KEY (required), NOTIFY_FROM (default "Masjid View <onboarding@resend.dev>"),
//          APP_URL (default https://masjidview.my).
import { createClient } from "npm:@supabase/supabase-js@2";
import { autoApproved, decisionEmail, mayNotify, mayNotifyTicket, ownerEmail, ticketReplyEmail, type Email, type Lang, type NotifyType, type OrgForEmail, type TicketForEmail } from "./email.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";
const FROM = Deno.env.get("NOTIFY_FROM") ?? "Masjid View <onboarding@resend.dev>";
const APP_URL = (Deno.env.get("APP_URL") ?? "https://masjidview.my").replace(/\/+$/, "");

async function send(mail: Email): Promise<{ ok: boolean; status: number }> {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": mail.idempotencyKey },
    body: JSON.stringify({ from: FROM, to: mail.to, subject: mail.subject, html: mail.html, text: mail.text }),
  });
  if (!res.ok) console.error("resend", res.status, await res.text());
  return { ok: res.ok, status: res.status };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" });
  if (!RESEND_API_KEY) return json(503, { error: "not_configured" });

  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: who, error: authError } = await admin.auth.getUser(token);
  if (authError || !who.user) return json(401, { error: "not_signed_in" });

  let body: { type?: NotifyType; org_id?: string; ticket_id?: number };
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "bad_json" });
  }
  const { data: owners } = await admin.from("platform_admins").select("user_id");
  const ownerIds = (owners ?? []).map((o) => o.user_id as string);
  const emailOf = async (id: string | null) => (id ? ((await admin.auth.admin.getUserById(id)).data.user?.email ?? null) : null);
  const langOf = async (id: string) => ((await admin.from("profiles").select("lang").eq("user_id", id).maybeSingle()).data?.lang as Lang) ?? "ms";

  if (body.type === "ticket_reply") {
    if (!Number.isSafeInteger(body.ticket_id) || (body.ticket_id as number) <= 0) return json(400, { error: "bad_request" });
    const { data: ticket } = await admin.from("support_tickets").select("id, owner_reply, replied_at, user_id").eq("id", body.ticket_id).maybeSingle();
    if (!ticket) return json(404, { error: "not_found" });
    const ok = mayNotifyTicket(ticket as TicketForEmail, ownerIds.includes(who.user.id), Date.now());
    if (!ok.ok) return json(ok.status, { error: ok.error });
    const to = await emailOf(ticket.user_id);
    if (!to) return json(200, { sent: 0 });
    const r = await send(ticketReplyEmail(ticket as TicketForEmail, to, await langOf(ticket.user_id), APP_URL));
    return r.ok ? json(200, { sent: 1 }) : json(502, { error: "send_failed", status: r.status });
  }

  if ((body.type !== "registered" && body.type !== "reviewed") || typeof body.org_id !== "string") return json(400, { error: "bad_request" });

  const { data: org } = await admin
    .from("organisations")
    .select("id, kind, full_name, short_name, state, district, zone, contact_phone, status, status_reason, created_by, created_at, reviewed_at, reviewed_by")
    .eq("id", body.org_id)
    .maybeSingle();
  if (!org) return json(404, { error: "not_found" });

  const decision = mayNotify(body.type, org as OrgForEmail, who.user.id, ownerIds.includes(who.user.id), Date.now());
  if (!decision.ok) return json(decision.status, { error: decision.error });

  let mail: Email;
  if (body.type === "registered") {
    const o = org as OrgForEmail;
    const registrant = await emailOf(org.created_by);
    // Why it was held (audit detail.held, written by register_org since 0019); null when approved automatically.
    const { data: reg } = await admin
      .from("platform_audit").select("detail")
      .eq("org_id", org.id).eq("action", "org.register")
      .order("id", { ascending: false }).limit(1).maybeSingle();
    const held = typeof reg?.detail?.held === "string" ? reg.detail.held : null;
    const to = (await Promise.all(ownerIds.map(emailOf))).filter((e): e is string => Boolean(e));
    let sent = 0;
    let failed = false;
    if (to.length > 0) {
      const r = await send(ownerEmail(o, registrant, to, APP_URL, held));
      if (r.ok) sent += to.length; else failed = true;
    }
    // Approved automatically → the registrant also gets the "approved" e-mail with the TV steps (§12.3).
    if (autoApproved(o) && registrant) {
      const r = await send(decisionEmail(o, registrant, await langOf(org.created_by), APP_URL));
      if (r.ok) sent += 1; else failed = true;
    }
    return failed && sent === 0 ? json(502, { error: "send_failed" }) : json(200, { sent });
  } else {
    const to = await emailOf(org.created_by);
    if (!to) return json(200, { sent: 0 });
    mail = decisionEmail(org as OrgForEmail, to, await langOf(org.created_by), APP_URL);
  }
  const r = await send(mail);
  return r.ok ? json(200, { sent: mail.to.length }) : json(502, { error: "send_failed", status: r.status });
});