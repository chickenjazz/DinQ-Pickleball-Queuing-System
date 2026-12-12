import type { Metadata } from "next";
import { Suspense } from "react";

import { DisplayBoard, DisplaySkeleton } from "@/components/board/display-board";

export const metadata: Metadata = { title: "Court display" };

/** Courtside TV board (DESIGN §5). Public, read-only; the join QR needs a staff login. */
export default function DisplayPage({ params }: PageProps<"/display/[sessionId]">) {
  return (
    <Suspense fallback={<DisplaySkeleton />}>
      <DisplayBoard params={params} />
    </Suspense>
  );
}
