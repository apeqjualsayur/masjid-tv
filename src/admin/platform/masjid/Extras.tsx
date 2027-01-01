"use client";
// Small owner-only additions shown on Kad cards, Jadual rows and in the drawer (_specs/95 §4).
import { useT } from "../../i18n";
import { pill } from "../../usage/ui";
import { contactHref, daysSince, zoneStateMismatch, type OwnerOrg } from "./model";

const amber = "rounded-xl bg-[#FFF4DF] px-3 py-2.5 text-[13px] leading-[1.45] text-[#6B4A12]";

/** Pending masjid: waiting days, possible duplicates (with links), zone in another state. */
export function PendingContext({ o, now, onOpenOrg }: { o: OwnerOrg; now: number; onOpenOrg: (id: string) => void }) {
  const { t } = useT();
  if (o.status !== "pending") return null;
  const days = daysSince(o.created_at, now);
  const other = zoneStateMismatch(o.zone, o.state);
  const dups = o.duplicates ?? [];
  return (
    <div className="flex flex-col gap-2">
      <span className={`self-start rounded-full px-2.5 py-1 text-[12px] font-extrabold ${days >= 3 ? pill.warn : pill.grey}`}>
        {days === 0 ? t("platform.masjid.waitingToday") : t("platform.masjid.waitingDays", { n: days })}
      </span>
      {dups.length > 0 && (
        <div className={amber} role="note">
          <strong className="font-extrabold">{t("platform.masjid.dupTitle")}</strong>{" "}
          {dups.map((d, i) => (
            <span key={d.org_id}>
              {i > 0 && ", "}
              <button type="button" onClick={() => onOpenOrg(d.org_id)} className="font-bold underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-adm-green">
                {d.name}
              </button>{" "}
              ({t(`pending.badge.${d.status}`)} · {t(`platform.masjid.dupWhy.${d.why}`)})
            </span>
          ))}
        </div>
      )}
      {other && (
        <p className={amber} role="note">
          {t("platform.masjid.zoneMismatch", { zone: o.zone, zoneState: other, state: o.state })}
        </p>
      )}
    </div>
  );
}

export function StalePill({ o }: { o: OwnerOrg }) {
  const { t } = useT();
  if (!o.stale) return null;
  return <span className={`flex-none rounded-full px-2.5 py-1 text-[12px] font-extrabold ${pill.warn}`}>{t("platform.masjid.stale")}</span>;
}

/** WhatsApp the masjid's phone, else e-mail its admins; BM text prefilled. */
export function ContactButton({ o, compact = false }: { o: OwnerOrg; compact?: boolean }) {
  const { t } = useT();
  const href = contactHref(o, t("platform.masjid.contactText", { name: o.short_name }), t("platform.masjid.contactSubject", { name: o.short_name }));
  if (!href) return null;
  const wa = href.startsWith("https://wa.me/");
  return (
    <a
      href={href}
      target={wa ? "_blank" : undefined}
      rel={wa ? "noopener noreferrer" : undefined}
      className={`inline-flex items-center justify-center rounded-xl border-[1.5px] border-adm-line bg-white font-bold text-adm-green hover:bg-adm-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-adm-green ${
        compact ? "h-10 px-3.5 text-[13px]" : "h-[46px] px-4 text-[14px]"
      }`}
    >
      {t(wa ? "platform.masjid.contactWa" : "platform.masjid.contactEmail")}
    </a>
  );
}
