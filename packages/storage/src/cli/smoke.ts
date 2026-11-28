/**
 * Storage smoke test. Run once on the Mac after `make up`:
 *
 *   pnpm --filter @kids/storage smoke
 *
 * It creates the bucket if needed, uploads a small file through a presigned PUT
 * URL (exactly how the Vivobook uploads renders), downloads it through a
 * presigned GET URL, and checks the bytes match.
 *
 * Run it a second time FROM THE VIVOBOOK's point of view by setting
 * S3_PUBLIC_LAN_ENDPOINT=http://macbook.local:8333, to prove the LAN path works.
 */

import { randomBytes } from "node:crypto";
import { Storage, storageConfigFromEnv } from "../index";

const storage = new Storage(storageConfigFromEnv());
const key = `smoke/${Date.now()}.bin`;
const payload = randomBytes(1024);

await storage.ensureBucket();

const putUrl = await storage.presignPut(key, "application/octet-stream", 300);
const put = await fetch(putUrl, {
  method: "PUT",
  headers: { "content-type": "application/octet-stream" },
  body: new Uint8Array(payload),
});
if (!put.ok) {
  console.error(`Presigned PUT failed: ${put.status} ${await put.text()}`);
  process.exit(1);
}

const getUrl = await storage.presignGet(key, 300);
const get = await fetch(getUrl);
const roundTrip = Buffer.from(await get.arrayBuffer());

if (!get.ok || !roundTrip.equals(payload)) {
  console.error(`Presigned GET failed or bytes differ (status ${get.status}).`);
  process.exit(1);
}

console.log(`Storage OK: uploaded and downloaded ${payload.length} bytes via presigned URLs (${key}).`);
