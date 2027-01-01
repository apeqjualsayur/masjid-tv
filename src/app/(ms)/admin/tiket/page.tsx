"use client";
import { useRouter } from "next/navigation";
import { useT } from "@/admin/i18n";
import { ROUTES } from "@/admin/routing";
import { useAdmin } from "@/admin/session";
import { AdminShell, AdminStatus } from "@/admin/shell/AdminShell";
import { useGuard } from "@/admin/shell/guard";
import { SimplePage } from "@/admin/SimplePage";
import { TicketsView } from "@/admin/support/TicketsView";

// Tiket saya (_specs/95 §6.3): any signed-in account, also one whose masjid is still pending.
export default function TiketPage() {
  const ok = useGuard();
  const a = useAdmin();
  const { t } = useT();
  const router = useRouter();
  if (!ok) return <AdminStatus />;
  if (!a.current)
    return (
      <SimplePage title={t("support.myTickets")} back={() => router.push(a.orgs.length ? ROUTES.pending : ROUTES.register)}>
        <TicketsView />
      </SimplePage>
    );
  return (
    <AdminShell title={t("support.myTickets")} subtitle={t("support.ticketsSubtitle")}>
      <h1 className="text-[26px] font-extrabold tracking-[-0.3px] lg:hidden">{t("support.myTickets")}</h1>
      <TicketsView />
    </AdminShell>
  );
}
