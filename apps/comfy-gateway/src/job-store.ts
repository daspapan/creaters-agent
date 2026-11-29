/**
 * Render jobs, kept in memory and saved to disk as one JSON file per job.
 *
 * Saving to disk is what lets the gateway survive a restart (Windows update,
 * crash, laptop reboot): on start-up it reloads unfinished jobs and carries on
 * with the same ComfyUI prompt instead of rendering again (test X-T06).
 *
 * Note: the file includes the presigned upload URLs. They expire within an hour
 * and only allow uploading these specific files, so this is acceptable on the
 * Vivobook's own disk.
 */

import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { RenderJobView, RenderRequest } from "@kids/contracts";

export interface StoredJob {
  request: RenderRequest;
  view: RenderJobView;
}

export class JobStore {
  private readonly jobs = new Map<string, StoredJob>();

  constructor(private readonly dir: string) {}

  /** Load every saved job. Call once at start-up. */
  async load(): Promise<StoredJob[]> {
    await mkdir(this.dir, { recursive: true });
    const files = (await readdir(this.dir)).filter((name) => name.endsWith(".json"));
    for (const file of files) {
      const job = JSON.parse(await readFile(join(this.dir, file), "utf8")) as StoredJob;
      this.jobs.set(job.view.renderId, job);
    }
    return [...this.jobs.values()];
  }

  get(renderId: string): StoredJob | undefined {
    return this.jobs.get(renderId);
  }

  /** Jobs that were queued or in progress when the gateway stopped. */
  unfinished(): StoredJob[] {
    return [...this.jobs.values()].filter(
      (job) => job.view.status !== "succeeded" && job.view.status !== "failed",
    );
  }

  countUnfinished(): number {
    return this.unfinished().length;
  }

  /**
   * Save a job. We write to a temporary file and then rename it, so a power cut
   * in the middle of writing never leaves a half-written (unreadable) file.
   */
  async save(job: StoredJob): Promise<void> {
    this.jobs.set(job.view.renderId, job);
    await mkdir(this.dir, { recursive: true });
    const finalPath = join(this.dir, `${job.view.renderId}.json`);
    const tempPath = `${finalPath}.tmp`;
    await writeFile(tempPath, JSON.stringify(job, null, 2));
    await rename(tempPath, finalPath);
  }
}
