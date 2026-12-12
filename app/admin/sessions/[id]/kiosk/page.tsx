import type { Metadata } from "next";
import { Suspense } from "react";

import { AdminGate } from "@/components/admin/admin-gate";
import { Kiosk } from "@/components/admin/kiosk/kiosk";

export const metadata: Metadata = { title: "Kiosk" };

export default function KioskPage({ params }: PageProps<"/admin/sessions/[id]/kiosk">) {
  return (
    <AdminGate bare>
      <Suspense>
        {params.then(({ id }) => (
          <Kiosk sessionId={id} />
        ))}
      </Suspense>
    </AdminGate>
  );
}
