import type { Metadata } from "next";
import { Suspense } from "react";

import { AdminGate } from "@/components/admin/admin-gate";
import { LiveConsole } from "@/components/admin/console/live-console";

export const metadata: Metadata = { title: "Live console" };

export default function AdminSessionPage({ params }: PageProps<"/admin/sessions/[id]">) {
  return (
    <AdminGate wide>
      <Suspense>
        {params.then(({ id }) => (
          <LiveConsole sessionId={id} />
        ))}
      </Suspense>
    </AdminGate>
  );
}
