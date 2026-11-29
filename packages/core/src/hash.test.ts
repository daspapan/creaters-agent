import { describe, expect, it } from "vitest";
import { contentHash, idempotencyKey, stableStringify } from "./hash";
import { FakeClock, formatIst, parseIst } from "./clock";

describe("stableStringify / contentHash", () => {
  it("ignores object key order", () => {
    expect(stableStringify({ a: 1, b: [2, { d: 4, c: 3 }] })).toBe(
      stableStringify({ b: [2, { c: 3, d: 4 }], a: 1 }),
    );
    expect(contentHash({ caption: "hi", tags: 2 })).toBe(contentHash({ tags: 2, caption: "hi" }));
  });

  it("changes when the content changes (catches edits after approval)", () => {
    expect(contentHash({ caption: "Rainy days" })).not.toBe(contentHash({ caption: "Rainy days!" }));
  });
});

describe("idempotencyKey", () => {
  it("is stable for the same parts and different for different parts", () => {
    expect(idempotencyKey("publish", "PUB-001", "instagram")).toBe(
      idempotencyKey("publish", "PUB-001", "instagram"),
    );
    expect(idempotencyKey("publish", "PUB-001", "instagram")).not.toBe(
      idempotencyKey("publish", "PUB-001", "youtube"),
    );
  });
});

describe("IST helpers", () => {
  it("Sunday 20:00 IST is 14:30 UTC (P1-T01 relies on this)", () => {
    const date = parseIst("2026-11-29 20:00");
    expect(date.toISOString()).toBe("2026-11-29T14:30:00.000Z");
    expect(formatIst(date)).toBe("2026-11-29 20:00");
  });

  it("FakeClock only moves when told to", () => {
    const clock = new FakeClock("2026-12-03T12:30:00Z");
    clock.advanceMinutes(30);
    expect(formatIst(clock.now())).toBe("2026-12-03 18:30");
  });
});

import { engagementRatePercent } from "./engagement";

describe("engagementRatePercent (P4-T18)", () => {
  it("uses one formula for the tracker's posts", () => {
    // PUB-001: 142,000 views, 8,400 likes, 1,230 comments, 3,200 shares/saves
    expect(engagementRatePercent({ views: 142_000, likes: 8_400, comments: 1_230, sharesSaves: 3_200 })).toBe(
      9,
    );
    // PUB-002: 67,000 reach, 4,200 likes, 890 comments, 4,100 saves
    expect(engagementRatePercent({ views: 67_000, likes: 4_200, comments: 890, sharesSaves: 4_100 })).toBe(
      13.7,
    );
  });

  it("returns 0 when there are no views", () => {
    expect(engagementRatePercent({ views: 0, likes: 5, comments: 0, sharesSaves: 0 })).toBe(0);
  });
});
