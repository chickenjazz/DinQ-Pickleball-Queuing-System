import type { Metadata } from "next";

import { PlaceholderPage } from "@/components/placeholder-page";

export const metadata: Metadata = { title: "Your queue" };

export default function SessionPage() {
  return (
    <PlaceholderPage
      title="Your queue"
      phase={1}
      description="Your spot in line, the court call when you're up, and your on-court view."
    />
  );
}
