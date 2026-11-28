// Senarai AJK (80-PRD §3, D2): validation mirroring the DB check valid_ajk (migration 0013), the
// Malaysian phone format, and the text the TV shows. Pure: no React, no DOM.

export interface AjkMember {
  /** 2–60 */
  name: string;
  /** optional ≤ 20: Hj., Ustaz, Dr., Tuan Hj. … */
  title?: string;
  /** 1–40 */
  position: string;
  /** optional; ^\+?[0-9 -]{7,20}$ (stored as typed) */
  phone?: string;
  /** optional ≤ 120 */
  email?: string;
  /** Papar di TV (default false) */
  showContact?: boolean;
}

export interface AjkFieldsShape {
  /** ≤ 60 */
  title?: string;
  /** optional ≤ 40 */
  sesi?: string;
  /** 1–10, in display order */
  members?: AjkMember[];
  /** default true */
  highlightFirst?: boolean;
  /** Required when any member has a phone or email (PDPA, D2). */
  contactConsent?: { at: string };
}

export const AJK_MAX_MEMBERS = 10;
export const AJK_LIMITS = { title: 60, sesi: 40, name: 60, nameMin: 2, memberTitle: 20, position: 40, email: 120 } as const;
export const AJK_TITLE_DEFAULT = "Ahli Jawatankuasa";
const PHONE = /^\+?[0-9 -]{7,20}$/;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export const AJK_POSITIONS = [
  "Pengerusi", "Timbalan Pengerusi", "Setiausaha", "Penolong Setiausaha", "Bendahari", "Penolong Bendahari",
  "Nazir", "Imam", "Bilal", "Siak", "AJK", "Ahli Jawatankuasa", "Pemeriksa Kira-kira",
] as const;
export const AJK_MEMBER_TITLES = ["Hj.", "Hjh.", "Ustaz", "Ustazah", "Dr.", "Tuan Hj.", "Puan Hjh.", "Datuk", "Dato'"] as const;

const str = (v: unknown) => (typeof v === "string" ? v : "");
const chars = (v: unknown) => [...str(v)].length;
const trimmedChars = (v: unknown) => [...str(v).trim()].length;

/** True when the member has a phone or an email (D2: these need consent). */
export function memberHasContact(m: Partial<AjkMember> | null | undefined): boolean {
  return Boolean(str(m?.phone).trim() || str(m?.email).trim());
}

/** True when any member has a phone or an email. */
export function ajkHasContact(f: AjkFieldsShape): boolean {
  return Array.isArray(f.members) && f.members.some(memberHasContact);
}

export type AjkErrorCode =
  | "members.count"
  | "title.tooLong"
  | "sesi.tooLong"
  | "name.required"
  | "name.length"
  | "position.required"
  | "position.tooLong"
  | "memberTitle.tooLong"
  | "phone.format"
  | "email.format"
  | "email.tooLong"
  | "consent.required";

/** Errors by path ("members.2.phone", "contactConsent" …), the same rules as valid_ajk. Empty = valid. */
export function validateAjk(f: AjkFieldsShape): Record<string, AjkErrorCode> {
  const e: Record<string, AjkErrorCode> = {};
  const members = Array.isArray(f.members) ? f.members : [];
  if (members.length < 1 || members.length > AJK_MAX_MEMBERS) e.members = "members.count";
  if (chars(f.title) > AJK_LIMITS.title) e.title = "title.tooLong";
  if (chars(f.sesi) > AJK_LIMITS.sesi) e.sesi = "sesi.tooLong";
  members.forEach((m, i) => {
    const p = `members.${i}`;
    const name = trimmedChars(m?.name);
    if (name === 0) e[`${p}.name`] = "name.required";
    else if (name < AJK_LIMITS.nameMin || name > AJK_LIMITS.name) e[`${p}.name`] = "name.length";
    const pos = trimmedChars(m?.position);
    if (pos === 0) e[`${p}.position`] = "position.required";
    else if (pos > AJK_LIMITS.position) e[`${p}.position`] = "position.tooLong";
    if (chars(m?.title) > AJK_LIMITS.memberTitle) e[`${p}.title`] = "memberTitle.tooLong";
    const phone = str(m?.phone);
    if (phone !== "" && !PHONE.test(phone)) e[`${p}.phone`] = "phone.format";
    const email = str(m?.email);
    if (chars(email) > AJK_LIMITS.email) e[`${p}.email`] = "email.tooLong";
    else if (email !== "" && !EMAIL.test(email)) e[`${p}.email`] = "email.format";
  });
  if (ajkHasContact(f) && !(f.contactConsent && typeof f.contactConsent === "object")) e.contactConsent = "consent.required";
  return e;
}

/**
 * A Malaysian mobile number in the usual written form: "0123456789" → "012-345 6789", "01123456789" →
 * "011-2345 6789", "+60123456789" → "+60 12-345 6789". Anything else is shown as typed (trimmed).
 */
export function formatPhoneMy(raw: string): string {
  const typed = raw.trim();
  const digits = typed.replace(/[\s-]/g, "");
  const local = /^(01\d)(\d{3,4})(\d{4})$/.exec(digits);
  if (local) return `${local[1]}-${local[2]} ${local[3]}`;
  const intl = /^\+?60(1\d)(\d{3,4})(\d{4})$/.exec(digits);
  if (intl) return `+60 ${intl[1]}-${intl[2]} ${intl[3]}`;
  return typed;
}

/**
 * Admin warning "nama akan dipendekkan" (§3.2): a name (with gelaran) longer than fits the bottom
 * area at 18 px: about 30 characters in two columns (6–10 members), 50 in one.
 */
export function ajkNamesTooLong(f: AjkFieldsShape): boolean {
  const members = Array.isArray(f.members) ? f.members : [];
  const max = members.length > 5 ? 30 : 50;
  return members.some((m) => [...[str(m?.title).trim(), str(m?.name).trim()].filter(Boolean).join(" ")].length > max);
}

/** 6+ members showing more than 5 contacts: the tightest themes put contacts on the name's line, shortened. */
export function ajkContactsCrowded(f: AjkFieldsShape): boolean {
  const members = Array.isArray(f.members) ? f.members : [];
  return members.length > 5 && members.filter((m) => m?.showContact === true && memberHasContact(m)).length > 5;
}

export interface AjkLive {
  title: string;
  sesi?: string;
  highlightFirst: boolean;
  /** In display order; `contact` only when showContact and a phone/email exist (§3.1). */
  members: { position: string; name: string; contact?: string }[];
}

/** senarai_ajk → the text the TV shows (§3.3). Contacts only for members with "Papar di TV". */
export function ajkLive(fields: Record<string, unknown>): AjkLive {
  const f = fields as AjkFieldsShape;
  const members = (Array.isArray(f.members) ? f.members : []).slice(0, AJK_MAX_MEMBERS).map((m) => {
    const name = [str(m?.title).trim(), str(m?.name).trim()].filter(Boolean).join(" ");
    const out: AjkLive["members"][number] = { position: str(m?.position).trim(), name };
    if (m?.showContact === true && memberHasContact(m)) {
      out.contact = [str(m.phone).trim() ? formatPhoneMy(str(m.phone)) : "", str(m.email).trim()].filter(Boolean).join(" · ");
    }
    return out;
  });
  const sesi = str(f.sesi).trim();
  return {
    title: str(f.title).trim() || AJK_TITLE_DEFAULT,
    ...(sesi ? { sesi } : {}),
    highlightFirst: f.highlightFirst !== false,
    members,
  };
}
