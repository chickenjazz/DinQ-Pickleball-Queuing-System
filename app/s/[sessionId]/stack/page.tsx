import type { Metadata } from "next";

import { PlaceholderPage } from "@/components/placeholder-page";

export const metadata: Metadata = { title: "Stacks" };

export default function StackPage() {
  return (
    <PlaceholderPage
      title="Stacks"
      phase={2}
      description="Request a stack of 4 or a partner pair, join one by code, or unstack."
    />
  );
}
