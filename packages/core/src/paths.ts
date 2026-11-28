/**
 * Find files inside the repository, no matter where the code runs from.
 *
 * A relative path like "../../infra" breaks once tsup bundles a file into
 * dist/index.js (the file moves, the relative path does not). Instead we walk up
 * from the running file until we find pnpm-workspace.yaml: that folder is the
 * repository root on both laptops.
 */

import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

let cachedRoot: string | undefined;

export function findRepoRoot(startFrom: string = fileURLToPath(import.meta.url)): string {
  if (cachedRoot) {
    return cachedRoot;
  }
  // REPO_ROOT lets Docker images or Windows services point at the checkout explicitly.
  if (process.env.REPO_ROOT) {
    cachedRoot = resolve(process.env.REPO_ROOT);
    return cachedRoot;
  }

  let dir = dirname(startFrom);
  while (true) {
    if (existsSync(join(dir, "pnpm-workspace.yaml"))) {
      cachedRoot = dir;
      return dir;
    }
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error("Could not find the repository root (pnpm-workspace.yaml). Set REPO_ROOT.");
    }
    dir = parent;
  }
}

/** Absolute path of a file or folder inside the repository, e.g. repoPath("infra/comfy/workflows"). */
export function repoPath(relative: string): string {
  return join(findRepoRoot(), relative);
}
