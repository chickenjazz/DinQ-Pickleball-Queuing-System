import type { Metadata } from "next";

import { PlaceholderPage } from "@/components/placeholder-page";

export const metadata: Metadata = { title: "Me" };

export default function MePage() {
  return (
    <PlaceholderPage
      title="Your profile"
      phase={3}
      description="Claim your profile with email or phone, see your history, and control leaderboard visibility."
    />
  );
}
