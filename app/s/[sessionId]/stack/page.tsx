import type { Metadata } from "next";
import { Suspense } from "react";

import { PlayerShell } from "@/components/player/PlayerShell";
import { StackScreen } from "@/components/player/StackScreen";

export const metadata: Metadata = { title: "Stack with friends" };

export default function StackPage(props: PageProps<"/s/[sessionId]/stack">) {
  return (
    <Suspense fallback={<PlayerShell>{null}</PlayerShell>}>
      <StackContent params={props.params} searchParams={props.searchParams} />
    </Suspense>
  );
}

async function StackContent({
  params,
  searchParams,
}: Pick<PageProps<"/s/[sessionId]/stack">, "params" | "searchParams">) {
  const { sessionId } = await params;
  const { code } = await searchParams;
  return <StackScreen key={sessionId} sessionId={sessionId} initialCode={typeof code === "string" ? code : null} />;
}
