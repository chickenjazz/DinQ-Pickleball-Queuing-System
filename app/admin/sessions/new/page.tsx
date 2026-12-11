import type { Metadata } from "next";

import { AdminGate } from "@/components/admin/admin-gate";
import { SessionSetup } from "@/components/admin/session-setup";

export const metadata: Metadata = { title: "New session" };

export default function NewSessionPage() {
  return (
    <AdminGate>
      <SessionSetup />
    </AdminGate>
  );
}
