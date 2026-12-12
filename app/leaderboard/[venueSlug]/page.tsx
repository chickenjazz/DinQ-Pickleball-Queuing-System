import type { Metadata } from "next";

import { PlaceholderPage } from "@/components/placeholder-page";

export const metadata: Metadata = { title: "Venue leaderboard" };

export default function VenueLeaderboardPage() {
  return (
    <PlaceholderPage
      title="Venue leaderboard"
      phase={3}
      description="Top rated and most improved players this week, this month and all time."
    />
  );
}
