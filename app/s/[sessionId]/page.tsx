import type { Metadata } from "next";
import { Suspense } from "react";

import { PlayerSession } from "@/components/player/PlayerSession";
import { PlayerShell } from "@/components/player/PlayerShell";

export const metadata: Metadata = { title: "Your queue" };

export default function SessionPage(props: PageProps<"/s/[sessionId]">) {
  return (
    <Suspense fallback={<PlayerShell>{null}</PlayerShell>}>
      <SessionContent params={props.params} searchParams={props.searchParams} />
    </Suspense>
  );
}

async function SessionContent({
  params,
  searchParams,
}: Pick<PageProps<"/s/[sessionId]">, "params" | "searchParams">) {
  const { sessionId } = await params;
  const { welcome } = await searchParams;
  return <PlayerSession key={sessionId} sessionId={sessionId} welcome={welcome === "1"} />;
}
