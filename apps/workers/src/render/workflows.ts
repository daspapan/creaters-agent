/**
 * ComfyUI workflow files, as the Mac sees them.
 *
 * The workflows live in infra/comfy/workflows/*.json and both laptops have a
 * copy of the repo. The Mac sends the sha256 of its copy with every render; the
 * gateway compares it with its own copy and refuses on mismatch (test X-T03).
 */

import { readFile } from "node:fs/promises";
import { repoPath, sha256Hex } from "@kids/core";

export const WORKFLOWS_DIR = process.env.COMFY_WORKFLOWS_DIR ?? repoPath("infra/comfy/workflows");

/** sha256 of the workflow file's exact bytes. */
export async function workflowSha256(workflowId: string, dir = WORKFLOWS_DIR): Promise<string> {
  if (!/^[a-zA-Z0-9._-]+$/.test(workflowId)) {
    throw new Error(`Invalid workflow id: ${workflowId}`);
  }
  const bytes = await readFile(`${dir}/${workflowId}.json`);
  return sha256Hex(bytes);
}
