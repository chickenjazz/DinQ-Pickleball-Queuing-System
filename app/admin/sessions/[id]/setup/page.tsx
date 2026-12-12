import type { Metadata } from "next";
import { Suspense } from "react";

import { AdminGate } from "@/components/admin/admin-gate";
import { SessionSetup } from "@/components/admin/session-setup";

export const metadata: Metadata = { title: "Session setup" };

export default function SessionSetupPage({ params }: PageProps<"/admin/sessions/[id]/setup">) {
  return (
    <AdminGate>
      <Suspense>
        {params.then(({ id }) => (
          <SessionSetup sessionId={id} />
        ))}
      </Suspense>
    </AdminGate>
  );
}
