/** Sticky amber "Reconnecting…" banner (DESIGN §6) while live updates are down. */
export function ReconnectBanner() {
  return (
    <div
      role="status"
      className="sticky top-0 z-40 bg-warn px-4 py-2 text-center text-base font-bold text-ink shadow"
    >
      Reconnecting… your place in line is safe.
    </div>
  );
}
