/**
 * Create a dashboard user from the command line.
 *
 * Usage (on the MacBook, from the repo root):
 *   pnpm --filter @kids/api create-user -- --email ananya@example.com --name "Ananya" --role creator
 *
 * It asks for the password interactively (so it never lands in shell history),
 * then prints an otpauth:// link. Open it on the phone, or paste it into any QR
 * code generator and scan it with the authenticator app.
 */

import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { createDb, recordAudit, users } from "@kids/db";
import { hashPassword } from "../auth/password";
import { generateTotpSecret, totpUri } from "../auth/totp";

const { values } = parseArgs({
  options: {
    email: { type: "string" },
    name: { type: "string" },
    role: { type: "string" },
  },
});

if (!values.email || !values.name || (values.role !== "creator" && values.role !== "operator")) {
  console.error('Usage: create-user --email <email> --name "<display name>" --role creator|operator');
  process.exit(1);
}

const readline = createInterface({ input: process.stdin, output: process.stdout });
const password = await readline.question("Password (at least 12 characters): ");
readline.close();

const handle = createDb();
try {
  const totpSecret = generateTotpSecret();
  const [created] = await handle.db
    .insert(users)
    .values({
      email: values.email.toLowerCase(),
      displayName: values.name,
      role: values.role,
      passwordHash: await hashPassword(password),
      totpSecret,
    })
    .returning({ id: users.id });

  await recordAudit(handle.db, {
    actorType: "operator",
    actorId: "cli",
    action: "user.created",
    entityType: "user",
    entityId: created!.id,
    after: { email: values.email, role: values.role },
  });

  console.log(`\nUser created: ${values.email} (${values.role})`);
  console.log("Add this to the authenticator app (scan as QR code or open on the phone):");
  console.log(totpUri(totpSecret, values.email));
} finally {
  await handle.close();
}
