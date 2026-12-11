import Link from "next/link";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** Court-green header bar for every /admin screen. */
export function AdminShell({
  children,
  email,
  onSignOut,
  wide,
}: {
  children: ReactNode;
  email?: string | null;
  onSignOut?: () => void;
  wide?: boolean;
}) {
  return (
    <div className="flex min-h-dvh flex-1 flex-col bg-background text-foreground">
      <header className="bg-court text-line">
        <div className={cn("mx-auto flex w-full items-center gap-4 px-5 py-3", wide ? "max-w-none" : "max-w-5xl")}>
          <Link href="/admin" className="text-xl font-bold tracking-tight">
            Dinq<span className="text-ball">.</span> <span className="font-medium opacity-80">Organizer</span>
          </Link>
          <div className="ml-auto flex items-center gap-3 text-sm">
            {email ? <span className="hidden opacity-80 sm:inline">{email}</span> : null}
            {onSignOut ? (
              <button
                onClick={onSignOut}
                className="h-10 rounded-full border border-line/40 px-4 font-medium hover:bg-court-2"
              >
                Sign out
              </button>
            ) : null}
          </div>
        </div>
      </header>
      <main className={cn("mx-auto flex w-full flex-1 flex-col px-5 py-6", wide ? "max-w-none px-4 py-4" : "max-w-5xl")}>
        {children}
      </main>
    </div>
  );
}
