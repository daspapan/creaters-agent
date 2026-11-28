/**
 * Engagement rate, computed one way everywhere.
 *
 * Formula: (likes + comments + shares/saves) / views x 100, rounded to 1 decimal.
 *
 * Note: the original tracker spreadsheet did not use one consistent formula
 * (PUB-001 was entered as 8.3% but its own numbers give 9.0%). The seed data uses
 * this function, so the database is consistent from day one (test P4-T18).
 */

export interface EngagementInput {
  views: number;
  likes: number;
  comments: number;
  sharesSaves: number;
}

export function engagementRatePercent(input: EngagementInput): number {
  if (input.views <= 0) {
    // No views yet (or an audio platform that does not report likes): nothing to divide by.
    return 0;
  }
  const interactions = input.likes + input.comments + input.sharesSaves;
  const percent = (interactions / input.views) * 100;
  return Math.round(percent * 10) / 10;
}
