/**
 * Model manifest check (test X-T04).
 *
 * infra/comfy/models.yaml lists every model file the workflows need, with its
 * sha256. If a file is missing or different (a half-finished download, a
 * different version), images would quietly change style. So the gateway
 * reports "degraded" on /healthz and refuses renders until it is fixed.
 *
 * Model files are several GB, so hashes are cached by file size + modified time
 * and only recomputed when the file changes.
 */

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";

const ManifestSchema = z.object({
  models: z.array(
    z.object({
      /** Path inside ComfyUI's models folder, e.g. "checkpoints/sd_xl_base_1.0.safetensors". */
      file: z.string(),
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
      /** Optional models (e.g. FLUX) do not make the gateway unhealthy when missing. */
      required: z.boolean().default(true),
      note: z.string().optional(),
    }),
  ),
});

export interface ModelCheck {
  file: string;
  expectedSha256: string;
  ok: boolean;
  problem?: string;
}

const hashCache = new Map<string, { size: number; mtimeMs: number; sha256: string }>();

async function hashFile(path: string): Promise<string> {
  const info = await stat(path);
  const cached = hashCache.get(path);
  if (cached && cached.size === info.size && cached.mtimeMs === info.mtimeMs) {
    return cached.sha256;
  }
  const hash = createHash("sha256");
  await new Promise<void>((resolve, reject) => {
    createReadStream(path)
      .on("data", (chunk) => hash.update(chunk))
      .on("end", () => resolve())
      .on("error", reject);
  });
  const sha256 = hash.digest("hex");
  hashCache.set(path, { size: info.size, mtimeMs: info.mtimeMs, sha256 });
  return sha256;
}

/**
 * Check every model in the manifest.
 * Returns one entry per model; `ok` is false for missing or mismatched files.
 * When `modelsDir` is empty (not configured) the check is skipped.
 */
export async function checkModels(manifestPath: string, modelsDir: string): Promise<ModelCheck[]> {
  if (!modelsDir) {
    return [];
  }
  const manifest = ManifestSchema.parse(parse(await readFile(manifestPath, "utf8")));
  const results: ModelCheck[] = [];

  for (const model of manifest.models) {
    const path = join(modelsDir, model.file);
    try {
      const actual = await hashFile(path);
      const ok = actual === model.sha256;
      results.push({
        file: model.file,
        expectedSha256: model.sha256,
        ok,
        problem: ok ? undefined : "sha256 differs",
      });
    } catch {
      // A missing optional model is fine; a missing required one is a problem.
      results.push({
        file: model.file,
        expectedSha256: model.sha256,
        ok: !model.required,
        problem: model.required ? "file missing" : "optional, not installed",
      });
    }
  }
  return results;
}
