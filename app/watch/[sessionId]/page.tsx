import type { Metadata } from "next";
import { Suspense } from "react";

import { WatchBoard, WatchSkeleton } from "@/components/board/watch-board";

export const metadata: Metadata = { title: "Watch" };

/** Phone-sized live board (DESIGN §3.2a). Public; `?t=<token>` enables the join footer. */
export default function WatchPage({ params, searchParams }: PageProps<"/watch/[sessionId]">) {
  return (
    <Suspense fallback={<WatchSkeleton />}>
      <WatchBoard params={params} searchParams={searchParams} />
    </Suspense>
  );
}
