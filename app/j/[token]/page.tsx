import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { JoinForm } from "@/components/player/JoinForm";
import { PlayerMessage, PlayerShell } from "@/components/player/PlayerShell";
import { getMyMembership } from "@/lib/player/data";
import { lookupJoinToken } from "@/lib/player/token.server";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Join" };

export default function JoinPage(props: PageProps<"/j/[token]">) {
  return (
    <Suspense
      fallback={
        <PlayerShell>
          <div className="flex flex-col gap-4" aria-busy="true">
            <div className="h-9 w-48 animate-pulse rounded-lg bg-muted" />
            <div className="h-14 w-full animate-pulse rounded-xl bg-muted" />
            <div className="h-24 w-full animate-pulse rounded-xl bg-muted" />
          </div>
        </PlayerShell>
      }
    >
      <JoinContent params={props.params} searchParams={props.searchParams} />
    </Suspense>
  );
}

async function JoinContent({ params, searchParams }: Pick<PageProps<"/j/[token]">, "params" | "searchParams">) {
  const { token } = await params;
  const { claim } = await searchParams;
  await connection(); // token validity is per request
  const lookup = await lookupJoinToken(token);

  if (!lookup.ok && lookup.reason === "invalid") {
    return (
      <PlayerMessage
        title="This QR code has expired"
        body="Ask the organizer for the current code, then scan it again."
      />
    );
  }
  if (!lookup.ok && lookup.reason === "ended") {
    return <PlayerMessage title="This session has ended" body="Thanks for playing! Catch you at the next one." />;
  }

  // Already joined on this device? Go straight to the queue (F2).
  if (lookup.ok) {
    const supabase = await createClient();
    const { data } = await supabase.auth.getUser();
    if (data.user) {
      const membership = await getMyMembership(supabase, lookup.sessionId).catch(() => null);
      if (membership?.row.kicked_at) {
        return (
          <PlayerMessage
            sessionTitle={lookup.sessionName}
            title="You were removed from this session"
            body="Talk to the organizer if you think this is a mistake."
          />
        );
      }
      if (membership && membership.row.status !== "left") {
        redirect(`/s/${lookup.sessionId}`);
      }
    }
  }

  return (
    <JoinForm
      token={token}
      openClaim={claim === "1"}
      session={
        lookup.ok
          ? {
              id: lookup.sessionId,
              name: lookup.sessionName,
              venueName: lookup.venueName,
              ratingMode: lookup.ratingMode,
              paused: lookup.sessionStatus === "paused",
            }
          : null
      }
    />
  );
}
