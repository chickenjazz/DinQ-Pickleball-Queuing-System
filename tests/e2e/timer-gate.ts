/**
 * Timer gate for e2e pages: setInterval(fn, 15000) is captured instead of
 * scheduled. That turns off useSessionChannel's 15 s polling fallback (so updates
 * a test sees came over realtime) and holds the organizer console's 15 s /tick
 * auto-fill loop until the test runs it with window.__fireGated(), so a manual
 * Fill isn't raced by auto-fill. Install with context.addInitScript(gateScript).
 */
export function gateScript() {
  const w = window as unknown as {
    __gated: Map<number, { fn: (...a: unknown[]) => void; args: unknown[] }>;
    __fireGated: () => number;
  };
  const realSet = window.setInterval.bind(window);
  const realClear = window.clearInterval.bind(window);
  w.__gated = new Map();
  window.setInterval = ((fn: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) => {
    if (ms === 15_000) {
      const id = realSet(() => undefined, 2 ** 30);
      w.__gated.set(id, { fn, args });
      return id;
    }
    return realSet(fn, ms, ...args);
  }) as typeof window.setInterval;
  window.clearInterval = ((id?: number) => {
    if (id !== undefined) w.__gated.delete(id);
    realClear(id);
  }) as typeof window.clearInterval;
  w.__fireGated = () => {
    for (const g of w.__gated.values()) g.fn(...g.args);
    return w.__gated.size;
  };
}

