import type { Metadata } from "next";

import { PlaceholderPage } from "@/components/placeholder-page";

export const metadata: Metadata = { title: "Session leaderboard" };

export default function SessionLeaderboardPage() {
  return (
    <PlaceholderPage
      title="Session leaderboard"
      phase={2}
      description="Wins and games for everyone in tonight's session."
    />
  );
}
