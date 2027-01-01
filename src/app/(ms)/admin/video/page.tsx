"use client";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { VideoView } from "@/admin/video/VideoView";
import { AdminShell, AdminStatus } from "@/admin/shell/AdminShell";
import { useGuard } from "@/admin/shell/guard";

/** ?id= from the router, correct on a client-side navigation too (Kandungan links are <Link>s). */
function VideoFromUrl() {
  const q = useSearchParams();
  return <VideoView editIdParam={q.get("id")} />;
}

// _specs/98 V1: video slide upload. ?id= edits an existing video slide.
// useSearchParams needs a Suspense boundary in a static export: the loading state shows until the
// query string is available.
export default function VideoPage() {
  const ok = useGuard({ org: true });
  if (!ok) return <AdminStatus />;
  return (
    <AdminShell>
      <Suspense fallback={<AdminStatus />}>
        <VideoFromUrl />
      </Suspense>
    </AdminShell>
  );
}
