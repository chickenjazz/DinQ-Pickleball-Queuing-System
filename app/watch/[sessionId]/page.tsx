import type { Metadata } from "next";

import { PlaceholderPage } from "@/components/placeholder-page";

export const metadata: Metadata = { title: "Watch" };

export default function WatchPage() {
  return (
    <PlaceholderPage
      title="Live board"
      phase={1}
      description="Read-only view of the courts, the queue and who's up next. No joining needed."
    />
  );
}
