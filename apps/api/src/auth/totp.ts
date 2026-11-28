/**
 * Time-based one-time passwords (TOTP, RFC 6238), the 6-digit codes from
 * Google Authenticator, 1Password, Authy and similar apps.
 *
 * Written out by hand (about 60 lines) instead of pulling in a library, so it is
 * easy to read and has no dependencies. Settings match what every authenticator
 * app expects by default: SHA-1, 6 digits, 30-second steps.
 */

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const STEP_SECONDS = 30;
const DIGITS = 6;
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** New random secret (160 bits), base32-encoded as authenticator apps expect. */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

/**
 * The otpauth:// link for a QR code. Ananya scans it once with her
 * authenticator app when her account is created.
 */
export function totpUri(secret: string, accountEmail: string, issuer = "Kids Content Agent"): string {
  const label = encodeURIComponent(`${issuer}:${accountEmail}`);
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: "SHA1",
    digits: String(DIGITS),
    period: String(STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

/** The code for a given moment. Exported for tests and the create-user script. */
export function totpCode(secret: string, at: Date = new Date()): string {
  const counter = Math.floor(at.getTime() / 1000 / STEP_SECONDS);
  return hotp(base32Decode(secret), counter);
}

/**
 * Check a code typed by the user.
 *
 * We accept the previous and next 30-second window too (`window = 1`), because
 * phone and server clocks are rarely in perfect sync.
 */
export function verifyTotp(secret: string, code: string, at: Date = new Date(), window = 1): boolean {
  if (!/^\d{6}$/.test(code)) {
    return false;
  }
  const key = base32Decode(secret);
  const counter = Math.floor(at.getTime() / 1000 / STEP_SECONDS);

  for (let offset = -window; offset <= window; offset += 1) {
    const candidate = hotp(key, counter + offset);
    if (timingSafeEqual(Buffer.from(candidate), Buffer.from(code))) {
      return true;
    }
  }
  return false;
}

/** HOTP (RFC 4226): HMAC the counter, then pick 31 bits from a position given by the last nibble. */
function hotp(key: Buffer, counter: number): string {
  const counterBytes = Buffer.alloc(8);
  counterBytes.writeBigUInt64BE(BigInt(counter));

  const digest = createHmac("sha1", key).update(counterBytes).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary =
    ((digest[offset]! & 0x7f) << 24) |
    (digest[offset + 1]! << 16) |
    (digest[offset + 2]! << 8) |
    digest[offset + 3]!;

  return String(binary % 10 ** DIGITS).padStart(DIGITS, "0");
}

function base32Encode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function base32Decode(text: string): Buffer {
  const clean = text.replace(/=+$/, "").replace(/\s+/g, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) {
      throw new Error("Invalid base32 character in TOTP secret");
    }
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}
