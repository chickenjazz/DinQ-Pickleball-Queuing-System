import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const steps = [
  { n: 1, title: "Scan the QR", body: "Point your camera at the code on the courtside TV. No app, no account." },
  { n: 2, title: "Join the line", body: "Pick a name and your level. Your phone keeps your spot, even if you close it." },
  { n: 3, title: "Hear your call", body: "When a court frees up, your phone tells you where to go. Play, then rejoin." },
];

export default function Home() {
  return (
    <div className="flex flex-1 flex-col">
      <section className="bg-court text-line">
        <div className="mx-auto flex w-full max-w-xl flex-col gap-6 px-5 pt-10 pb-12">
          <p className="text-xl font-bold tracking-tight">
            Dinq<span className="text-ball">.</span>
          </p>
          <h1 className="text-[2.5rem] leading-[1.05] font-extrabold tracking-tight">
            Open play, without the paddle pile.
          </h1>
          <p className="text-xl text-line/90">
            Scan the code at the venue to join the queue. Dinq fills courts fairly and calls you when you&apos;re up.
          </p>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Button asChild size="lg" className="h-12 rounded-full bg-ball px-6 text-base text-ink hover:bg-ball/90">
              <Link href="#how">How it works</Link>
            </Button>
            <Button
              asChild
              size="lg"
              variant="outline"
              className="h-12 rounded-full border-line/60 bg-transparent px-6 text-base text-line hover:bg-court-2 hover:text-line"
            >
              <Link href="/admin">I&apos;m organizing</Link>
            </Button>
          </div>
        </div>
      </section>
      <main id="how" className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 px-5 py-10">
        <h2 className="text-[1.75rem] font-bold tracking-tight">Scan to join</h2>
        <ol className="flex flex-col gap-3">
          {steps.map((s) => (
            <li key={s.n}>
              <Card>
                <CardHeader className="flex flex-row items-center gap-4">
                  <span className="tabular flex size-12 shrink-0 items-center justify-center rounded-full bg-court text-xl font-bold text-ball">
                    {s.n}
                  </span>
                  <CardTitle className="text-xl font-bold">{s.title}</CardTitle>
                </CardHeader>
                <CardContent className="text-base">{s.body}</CardContent>
              </Card>
            </li>
          ))}
        </ol>
      </main>
    </div>
  );
}
