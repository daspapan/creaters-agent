/**
 * Hashing helpers for idempotency and "did this change since approval?" checks.
 */

import { createHash } from "node:crypto";

/**
 * Turn any JSON-like value into a string with object keys sorted, so that
 * { a: 1, b: 2 } and { b: 2, a: 1 } produce the same text (and the same hash).
 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    const items = value.map((item) => stableStringify(item));
    return `[${items.join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined) // match JSON.stringify, which drops undefined
    .sort();
  const pairs = keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`);
  return `{${pairs.join(",")}}`;
}

/** sha256 of a string or Buffer, as lowercase hex. */
export function sha256Hex(input: string | Buffer): string {
  return createHash("sha256").update(input).digest("hex");
}

/**
 * Hash of a post's content (caption, hashtags, asset hashes...).
 *
 * Stored when Ananya approves a post. The publisher recomputes it right before
 * publishing; if the two differ, something changed after approval and the
 * publish is refused (test P4-T02).
 */
export function contentHash(content: unknown): string {
  return sha256Hex(stableStringify(content));
}

/**
 * Build an idempotency key from a few parts, e.g. ("publish", postId, "instagram").
 *
 * Jobs and platform calls carry this key. Running the same job twice with the
 * same key must have the same effect as running it once.
 */
export function idempotencyKey(...parts: Array<string | number>): string {
  return sha256Hex(parts.map(String).join("|")).slice(0, 32);
}
