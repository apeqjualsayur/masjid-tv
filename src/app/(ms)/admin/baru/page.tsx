"use client";
import { PickerView } from "@/admin/editor/PickerView";
import { useAdmin } from "@/admin/session";
import { AdminShell, AdminStatus } from "@/admin/shell/AdminShell";
import { useGuard } from "@/admin/shell/guard";
import { useVideoOn } from "@/admin/video/useVideoOn";

/** The picker, with the video card when the platform has video switched on (_specs/98). */
function Picker() {
  return <PickerView videoOn={useVideoOn(useAdmin().current?.orgId)} />;
}

// designs/admin/Picker: poster, video or one of the templates.
export default function BaruPage() {
  const ok = useGuard({ org: true });
  if (!ok) return <AdminStatus />;
  return (
    <AdminShell>
      <Picker />
    </AdminShell>
  );
}
