import type { Metadata } from "next";

import { AdminGate } from "@/components/admin/admin-gate";
import { Dashboard } from "@/components/admin/dashboard";

export const metadata: Metadata = { title: "Organizer" };

export default function AdminPage() {
  return (
    <AdminGate>
      <Dashboard />
    </AdminGate>
  );
}
