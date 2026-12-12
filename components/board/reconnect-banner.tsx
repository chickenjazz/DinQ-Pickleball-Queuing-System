import type { SessionChannelStatus } from "@/lib/realtime/useSessionChannel";
import { cn } from "@/lib/utils";

/** Sticky amber "Reconnecting…" banner, shown once data has loaded and the channel isn't live. */
export function ReconnectBanner({
  status,
  loaded,
  className,
}: {
  status: SessionChannelStatus;
  loaded: boolean;
  className?: string;
}) {
  if (!loaded || status === "live") return null;
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="reconnect-banner"
      className={cn("sticky top-0 z-40 bg-warn px-4 py-2 text-center font-semibold text-ink", className)}
    >
      Reconnecting…
    </div>
  );
}
