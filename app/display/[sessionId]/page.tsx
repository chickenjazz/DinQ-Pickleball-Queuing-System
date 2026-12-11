import type { Metadata } from "next";

import { PlaceholderPage } from "@/components/placeholder-page";

export const metadata: Metadata = { title: "Court display" };

export default function DisplayPage() {
  return (
    <PlaceholderPage
      title="Court display"
      phase={1}
      description="Courtside TV board: who's playing, who's up next, and the rotating join QR."
      forceDark
    />
  );
}
