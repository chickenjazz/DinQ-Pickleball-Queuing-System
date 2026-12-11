import type { Metadata } from "next";

import { PlaceholderPage } from "@/components/placeholder-page";

export const metadata: Metadata = { title: "Admin" };

export default function AdminPage() {
  return (
    <PlaceholderPage
      title="Venue dashboard"
      phase={1}
      description="Set up sessions and see the venue's session list."
    />
  );
}
