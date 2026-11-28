/**
 * Load the tracker data into an empty database.
 *
 * Command line: pnpm db:seed (see src/cli/seed.ts)
 *
 * Idempotent: rows that already exist are left alone (ON CONFLICT DO NOTHING),
 * so running it twice does not duplicate anything.
 */

import { engagementRatePercent, idempotencyKey } from "@kids/core";
import type { Database } from "./client";
import { brands, metricSnapshots, posts, stories } from "./schema";
import { SEED_BRANDS, SEED_METRICS, SEED_POSTS, SEED_STORIES } from "./seed-data";

export async function seed(db: Database): Promise<void> {
  await db.transaction(async (tx) => {
    // Stories first, because posts point at them.
    await tx
      .insert(stories)
      .values(SEED_STORIES.map((s) => ({ ...s, language: "en" as const })))
      .onConflictDoNothing();

    await tx
      .insert(posts)
      .values(
        SEED_POSTS.map((p) => ({
          ...p,
          scheduledAt: new Date(p.scheduledAt),
          idempotencyKey: idempotencyKey("publish", p.id, p.platform),
        })),
      )
      .onConflictDoNothing();

    // Metrics have no natural key, so only insert them when the table is empty.
    const existing = await tx.select({ id: metricSnapshots.id }).from(metricSnapshots).limit(1);
    if (existing.length === 0) {
      await tx.insert(metricSnapshots).values(
        SEED_METRICS.map((m) => ({
          ...m,
          capturedAt: new Date(m.capturedAt),
          engagementRate: engagementRatePercent(m),
        })),
      );
    }

    await tx.insert(brands).values(SEED_BRANDS).onConflictDoNothing();
  });
}
