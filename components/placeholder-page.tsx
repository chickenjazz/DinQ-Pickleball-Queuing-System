import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

type PlaceholderPageProps = {
  title: string;
  phase: number;
  description: string;
  /** Render in night-court colours regardless of the user's theme (TV display). */
  forceDark?: boolean;
};

/** Temporary page shell for routes that are not built yet. */
export function PlaceholderPage({ title, phase, description, forceDark }: PlaceholderPageProps) {
  return (
    <div className={cn("flex flex-1 flex-col bg-background text-foreground", forceDark && "dark")}>
      <header className="bg-court text-line">
        <div className="mx-auto flex w-full max-w-xl items-center justify-between px-5 py-4">
          <Link href="/" className="text-xl font-bold tracking-tight">
            Dinq<span className="text-ball">.</span>
          </Link>
          <Badge className="bg-ball text-ink">Phase {phase}</Badge>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col px-5 py-8">
        <Card>
          <CardHeader>
            <CardTitle className="text-[1.75rem] leading-tight font-bold">{title}</CardTitle>
            <CardDescription className="text-base text-muted-foreground">{description}</CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-base font-medium">Coming in phase {phase}.</p>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
