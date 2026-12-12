import Link from "next/link";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** Court-green header + centred phone column used by the player screens. */
export function PlayerShell({
  title,
  right,
  children,
  className,
}: {
  title?: string;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-h-dvh flex-1 flex-col bg-background text-foreground", className)}>
      <header className="bg-court text-line">
        <div className="mx-auto flex min-h-14 w-full max-w-md items-center justify-between gap-3 px-5 py-3">
          <p className="min-w-0 truncate text-lg font-bold tracking-tight">
            <Link href="/" className="font-extrabold">
              DINQ<span className="text-ball">.</span>
            </Link>
            {title && <span className="font-semibold"> · {title}</span>}
          </p>
          {right}
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col px-5 py-6">{children}</main>
    </div>
  );
}

/** Full-page message for dead ends (expired QR, session ended, removed). */
export function PlayerMessage({
  title,
  body,
  action,
  sessionTitle,
}: {
  title: string;
  body: string;
  action?: ReactNode;
  sessionTitle?: string;
}) {
  return (
    <PlayerShell title={sessionTitle}>
      <div className="flex flex-1 flex-col justify-center gap-4 text-center" role="alert">
        <h1 className="text-[1.75rem] leading-tight font-bold">{title}</h1>
        <p className="text-lg">{body}</p>
        {action}
      </div>
    </PlayerShell>
  );
}

export const bigButton = "h-14 w-full rounded-full text-lg font-bold";
export const ballButton = cn(bigButton, "bg-ball text-ink hover:bg-ball/85 shadow-sm");
