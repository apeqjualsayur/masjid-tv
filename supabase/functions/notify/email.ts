// E-mails sent by the `notify` Edge Function (PRD Phase 2 §4.3). Pure: no Deno, no network,
// so the rules and texts are unit-tested with Vitest (email.test.ts).

export type NotifyType = "registered" | "reviewed" | "ticket_reply";
export type Lang = "ms" | "en";

export interface OrgForEmail {
  id: string;
  kind: "masjid" | "surau";
  full_name: string;
  short_name: string;
  state: string;
  district: string;
  zone: string;
  contact_phone: string | null;
  status: "pending" | "active" | "rejected" | "suspended";
  status_reason: string | null;
  created_by: string | null;
  created_at: string;
  reviewed_at: string | null;
  /** null on an active org = approved automatically by register_org (_specs/95 §12). */
  reviewed_by?: string | null;
}

/** Approved automatically: active, with reviewed_at set but no reviewer. */
export const autoApproved = (org: OrgForEmail) => org.status === "active" && !!org.reviewed_at && org.reviewed_by == null;

export type HeldReason = "off" | "duplicate" | "zone_state" | "daily_max";
/** Why register_org kept a registration pending (owner e-mail, BM). */
export const HELD_TEXT: Record<HeldReason, string> = {
  off: "Kelulusan automatik dimatikan",
  duplicate: "Mungkin sama dengan masjid lain di zon yang sama",
  zone_state: "Zon tidak sepadan dengan negeri",
  daily_max: "Had kelulusan automatik harian dicapai",
};
export const heldText = (h: string | null | undefined) => (h && h in HELD_TEXT ? HELD_TEXT[h as HeldReason] : null);

export interface Email {
  to: string[];
  subject: string;
  html: string;
  text: string;
  /** Resend Idempotency-Key: the same event never sends twice. */
  idempotencyKey: string;
}

/** Only events this recent may send (stops replaying old events to spam inboxes). */
export const FRESH_MS = 15 * 60_000;

export type Decision = { ok: true } | { ok: false; status: number; error: string };

/**
 * Who may trigger what:
 * - registered: the user who created the org, created in the last 15 min, while it is pending or was
 *   approved automatically (_specs/95 §12.3);
 * - reviewed: a platform owner, for an org approved or rejected in the last 15 min.
 */
export function mayNotify(type: NotifyType, org: OrgForEmail, callerId: string, callerIsOwner: boolean, now: number): Decision {
  if (type === "registered") {
    if (org.created_by !== callerId) return { ok: false, status: 403, error: "not_registrant" };
    if (org.status !== "pending" && !autoApproved(org)) return { ok: false, status: 409, error: "not_pending" };
    if (now - Date.parse(org.created_at) > FRESH_MS) return { ok: false, status: 409, error: "too_old" };
    return { ok: true };
  }
  if (!callerIsOwner) return { ok: false, status: 403, error: "not_owner" };
  if (org.status !== "active" && org.status !== "rejected") return { ok: false, status: 409, error: "not_decided" };
  if (!org.reviewed_at || now - Date.parse(org.reviewed_at) > FRESH_MS) return { ok: false, status: 409, error: "too_old" };
  return { ok: true };
}

export interface TicketForEmail {
  id: number;
  owner_reply: string | null;
  replied_at: string | null;
  user_id: string | null;
}

/** ticket_reply: a platform owner, for a ticket whose reply was set in the last 15 min. */
export function mayNotifyTicket(t: TicketForEmail, callerIsOwner: boolean, now: number): Decision {
  if (!callerIsOwner) return { ok: false, status: 403, error: "not_owner" };
  if (!t.owner_reply?.trim()) return { ok: false, status: 409, error: "no_reply" };
  if (!t.user_id) return { ok: false, status: 409, error: "no_user" };
  if (!t.replied_at || now - Date.parse(t.replied_at) > FRESH_MS) return { ok: false, status: 409, error: "too_old" };
  return { ok: true };
}

/** "MV-000123", the same as public.ticket_ref(). */
export const ticketRef = (id: number) => `MV-${String(id).padStart(6, "0")}`;

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

const wrap = (title: string, rows: string) => `<!doctype html><html><body style="margin:0;background:#F4F7F5;font-family:Arial,Helvetica,sans-serif;color:#12261E">
<div style="max-width:520px;margin:0 auto;padding:24px 20px">
<div style="font-size:14px;font-weight:700;color:#146C4A;margin-bottom:12px">Masjid View</div>
<div style="background:#FFFFFF;border-radius:16px;padding:22px">
<h1 style="font-size:20px;margin:0 0 14px">${title}</h1>
${rows}
</div></div></body></html>`;
const p = (s: string) => `<p style="font-size:15px;line-height:1.55;margin:0 0 12px">${s}</p>`;
const button = (href: string, label: string) =>
  `<p style="margin:18px 0 4px"><a href="${escapeHtml(href)}" style="display:inline-block;background:#146C4A;color:#FFFFFF;text-decoration:none;font-weight:700;padding:12px 18px;border-radius:12px">${escapeHtml(label)}</a></p>`;

/** (a) New registration → platform owners (BM). Auto-approved, or held with the reason (_specs/95 §12.3). */
export function ownerEmail(org: OrgForEmail, registrantEmail: string | null, ownerEmails: string[], appUrl: string, held: string | null = null): Email {
  const auto = autoApproved(org);
  const link = `${appUrl}/admin/platform/`;
  const kind = org.kind === "surau" ? "Surau" : "Masjid";
  const lines: [string, string][] = [
    ["Nama", org.full_name],
    ["Jenis", kind],
    ["Lokasi", `${org.district}, ${org.state} · ${org.zone}`],
    ["Didaftar oleh", registrantEmail ?? "-"],
    ["Telefon", org.contact_phone ?? "-"],
  ];
  const why = auto ? null : heldText(held);
  if (why) lines.push(["Sebab menunggu", why]);
  const table = `<table style="font-size:14px;border-collapse:collapse;margin:0 0 6px">${lines
    .map(([k, v]) => `<tr><td style="color:#51655C;padding:3px 14px 3px 0;vertical-align:top">${k}</td><td style="font-weight:700;padding:3px 0">${escapeHtml(v)}</td></tr>`)
    .join("")}</table>`;
  const title = auto ? "Masjid baharu diluluskan automatik" : "Pendaftaran baharu menunggu kelulusan";
  const note = auto ? p("Semak di Ringkasan → Baru didaftar — semak. Tekan OK jika sah, atau Gantung.") : "";
  return {
    to: ownerEmails,
    subject: auto ? `Masjid baharu (diluluskan automatik): ${org.full_name}` : `Pendaftaran baharu: ${org.full_name}`,
    html: wrap(title, table + note + button(link, "Buka halaman Platform")),
    text: `${title}.\n\n${lines.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\nBuka: ${link}`,
    idempotencyKey: `registered-${org.id}`,
  };
}

/** (b) Approved / rejected → the registrant, in their app language. */
export function decisionEmail(org: OrgForEmail, to: string, lang: Lang, appUrl: string): Email {
  const admin = `${appUrl}/admin/`;
  const tv = `${appUrl.replace(/^https?:\/\//, "")}/tv`;
  const name = org.full_name;
  const en = lang === "en";
  const key = `reviewed-${org.id}-${org.status}-${org.reviewed_at ?? ""}`;
  const cta = en ? "Open Masjid View" : "Buka Masjid View";
  let subject: string, title: string, paras: string[];
  if (org.status === "active") {
    subject = en ? `${name} has been approved` : `${name} telah diluluskan`;
    title = en ? "Registration approved" : "Pendaftaran diluluskan";
    paras = en
      ? [`${name} is now active on Masjid View.`, `Next: open ${tv} on the masjid TV to get a pairing code, then add the screen in the app under Screens.`]
      : [`${name} kini aktif di Masjid View.`, `Seterusnya: buka ${tv} pada TV masjid untuk mendapatkan kod pemasangan, kemudian tambah skrin dalam aplikasi di bahagian Skrin.`];
  } else {
    const reason = org.status_reason?.trim() || "-";
    subject = en ? `Registration of ${name} was not approved` : `Pendaftaran ${name} tidak diluluskan`;
    title = en ? "Registration not approved" : "Pendaftaran tidak diluluskan";
    paras = en
      ? [`The registration of ${name} was not approved.`, `Reason: ${reason}`, "You can correct the details and register again."]
      : [`Pendaftaran ${name} tidak diluluskan.`, `Sebab: ${reason}`, "Anda boleh membetulkan butiran dan mendaftar semula."];
  }
  return {
    to: [to],
    subject,
    html: wrap(escapeHtml(title), paras.map((x) => p(escapeHtml(x))).join("") + button(admin, cta)),
    text: `${title}\n\n${paras.join("\n\n")}\n\n${admin}`,
    idempotencyKey: key,
  };
}

/** (c) The owner replied to a ticket → the user who sent it, in their app language. */
export function ticketReplyEmail(t: TicketForEmail, to: string, lang: Lang, appUrl: string): Email {
  const ref = ticketRef(t.id);
  const link = `${appUrl}/admin/tiket/`;
  const en = lang === "en";
  const reply = (t.owner_reply ?? "").trim();
  const subject = en ? `Reply to ticket ${ref}` : `Balasan tiket ${ref}`;
  const intro = en ? `Masjid View has replied to your ticket ${ref}:` : `Masjid View telah membalas tiket anda ${ref}:`;
  const after = en ? "All your tickets and replies are on the My tickets page." : "Semua tiket dan balasan anda ada di halaman Tiket saya.";
  const cta = en ? "Open My tickets" : "Buka Tiket saya";
  const quote = `<div style="font-size:15px;line-height:1.55;margin:0 0 12px;padding:12px 14px;background:#F4F7F5;border-left:4px solid #146C4A;border-radius:8px;white-space:pre-wrap">${escapeHtml(reply)}</div>`;
  return {
    to: [to],
    subject,
    html: wrap(escapeHtml(subject), p(escapeHtml(intro)) + quote + p(escapeHtml(after)) + button(link, cta)),
    text: `${intro}\n\n${reply}\n\n${after}\n${link}`,
    idempotencyKey: `ticket-reply-${t.id}-${t.replied_at ?? ""}`,
  };
}
