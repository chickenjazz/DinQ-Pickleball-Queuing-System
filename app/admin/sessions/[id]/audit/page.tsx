import type { Metadata } from "next";
import { Suspense } from "react";

import { AdminGate } from "@/components/admin/admin-gate";
import { AuditLog } from "@/components/admin/audit-log";

export const metadata: Metadata = { title: "Audit log" };

export default function AuditPage({ params }: PageProps<"/admin/sessions/[id]/audit">) {
  return (
    <AdminGate>
      <Suspense>
        {params.then(({ id }) => (
          <AuditLog sessionId={id} />
        ))}
      </Suspense>
    </AdminGate>
  );
}
