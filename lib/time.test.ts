import { describe, expect, it } from "vitest";

import { epochMs } from "./time";

describe("epochMs", () => {
  it("keeps microseconds below the millisecond", () => {
    const a = epochMs("2026-12-12T00:47:11.682892+00:00");
    const b = epochMs("2026-12-12T00:47:11.682206+00:00");
    expect(Math.floor(a)).toBe(Date.parse("2026-12-12T00:47:11.682Z"));
    expect(b).toBeLessThan(a);
    expect(a - b).toBeCloseTo(0.686, 3);
  });

  it("matches Date.parse at millisecond precision or coarser", () => {
    for (const s of ["2026-12-12T00:47:11+00:00", "2026-12-12T00:47:11.5Z", "2026-12-12T00:47:11.123+08:00"]) {
      expect(epochMs(s)).toBe(Date.parse(s));
    }
    expect(epochMs("nope")).toBeNaN();
  });
});
