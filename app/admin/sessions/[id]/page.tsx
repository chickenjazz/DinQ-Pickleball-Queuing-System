import type { Metadata } from "next";

import { PlaceholderPage } from "@/components/placeholder-page";

export const metadata: Metadata = { title: "Live console" };

export default function AdminSessionPage() {
  return (
    <PlaceholderPage
      title="Live console"
      phase={1}
      description="Fill courts, end matches, undo, pause, add walk-ins and drag players onto courts."
    />
  );
}
