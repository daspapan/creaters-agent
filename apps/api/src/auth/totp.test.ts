import { describe, expect, it } from "vitest";
import { generateTotpSecret, totpCode, totpUri, verifyTotp } from "./totp";
import { hashPassword, verifyPassword } from "./password";

describe("TOTP", () => {
  // Official test vector from RFC 6238 (SHA-1, secret "12345678901234567890").
  const RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

  it("matches the RFC 6238 test vectors", () => {
    expect(totpCode(RFC_SECRET, new Date(59 * 1000))).toBe("287082");
    expect(totpCode(RFC_SECRET, new Date(1111111109 * 1000))).toBe("081804");
    expect(totpCode(RFC_SECRET, new Date(2000000000 * 1000))).toBe("279037");
  });

  it("accepts the current code and one step of clock drift, rejects older ones", () => {
    const secret = generateTotpSecret();
    const now = new Date("2026-12-01T10:00:00Z");
    expect(verifyTotp(secret, totpCode(secret, now), now)).toBe(true);
    expect(verifyTotp(secret, totpCode(secret, new Date(now.getTime() - 30_000)), now)).toBe(true);
    expect(verifyTotp(secret, totpCode(secret, new Date(now.getTime() - 120_000)), now)).toBe(false);
  });

  it("rejects malformed codes", () => {
    const secret = generateTotpSecret();
    expect(verifyTotp(secret, "12345")).toBe(false);
    expect(verifyTotp(secret, "abcdef")).toBe(false);
  });

  it("builds an otpauth link authenticator apps understand", () => {
    expect(totpUri("ABC", "ananya@example.com")).toMatch(/^otpauth:\/\/totp\/.+secret=ABC/);
  });
});

describe("password hashing", () => {
  it("verifies the right password and rejects the wrong one", async () => {
    const stored = await hashPassword("correct horse battery");
    expect(await verifyPassword("correct horse battery", stored)).toBe(true);
    expect(await verifyPassword("wrong horse battery", stored)).toBe(false);
  });

  it("refuses short passwords", async () => {
    await expect(hashPassword("short")).rejects.toThrow(/at least 12/);
  });
});
