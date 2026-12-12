import type { Metadata } from "next";
import { Suspense } from "react";

import { LeaderboardScreen } from "@/components/player/LeaderboardScreen";
import { PlayerShell } from "@/components/player/PlayerShell";
import { isCategory } from "@/lib/player/leaderboard";

export const metadata: Metadata = { title: "Session leaderboard" };

export default function SessionLeaderboardPage(props: PageProps<"/s/[sessionId]/leaderboard">) {
  return (
    <Suspense fallback={<PlayerShell>{null}</PlayerShell>}>
      <LeaderboardContent params={props.params} searchParams={props.searchParams} />
    </Suspense>
  );
}

async function LeaderboardContent({
  params,
  searchParams,
}: Pick<PageProps<"/s/[sessionId]/leaderboard">, "params" | "searchParams">) {
  const { sessionId } = await params;
  const { cat } = await searchParams;
  const category = typeof cat === "string" && isCategory(cat) ? cat : "wins";
  return <LeaderboardScreen key={sessionId} sessionId={sessionId} initialCategory={category} />;
}
