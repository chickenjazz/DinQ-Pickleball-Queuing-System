import type { Metadata } from "next";

import { PlaceholderPage } from "@/components/placeholder-page";

export const metadata: Metadata = { title: "Join" };

export default function JoinPage() {
  return (
    <PlaceholderPage
      title="Join open play"
      phase={1}
      description="QR landing: anonymous sign-in, then pick a name and skill level to join the queue."
    />
  );
}
