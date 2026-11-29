/**
 * Workflow templates.
 *
 * A workflow is a ComfyUI graph exported with "Save (API Format)" and stored in
 * infra/comfy/workflows/<id>.json. Values that change per render are written as
 * placeholders:
 *
 *   "{{positive_prompt}}"    filled from request.params.positive_prompt
 *   "{{seed}}"               filled from request.seed
 *   "{{output_prefix}}"      filled by the gateway (render id), used by SaveImage
 *   "{{input:reference}}"    filled with the uploaded reference image's name
 *
 * When a placeholder is the WHOLE string, the value keeps its type (a number stays
 * a number). When it is part of a longer string, it is substituted as text.
 */

import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { sha256Hex } from "@kids/core";

const PLACEHOLDER = /\{\{([a-zA-Z0-9_:.-]+)\}\}/g;
const WHOLE_PLACEHOLDER = /^\{\{([a-zA-Z0-9_:.-]+)\}\}$/;

export interface LoadedWorkflow {
  id: string;
  sha256: string;
  /** Parsed JSON with placeholders still in it. */
  template: unknown;
}

export class WorkflowError extends Error {
  constructor(
    readonly code: "WORKFLOW_NOT_FOUND" | "BAD_REQUEST",
    message: string,
  ) {
    super(message);
    this.name = "WorkflowError";
  }
}

export async function loadWorkflow(dir: string, id: string): Promise<LoadedWorkflow> {
  if (!/^[a-zA-Z0-9._-]+$/.test(id)) {
    throw new WorkflowError("BAD_REQUEST", `Invalid workflow id "${id}"`);
  }
  let bytes: Buffer;
  try {
    bytes = await readFile(join(dir, `${id}.json`));
  } catch {
    throw new WorkflowError(
      "WORKFLOW_NOT_FOUND",
      `Workflow "${id}" is not on this laptop. Pull the latest repo.`,
    );
  }
  // Hash the exact bytes on disk, the same way the Mac does (apps/workers/src/render/workflows.ts).
  return { id, sha256: sha256Hex(bytes), template: JSON.parse(bytes.toString("utf8")) };
}

/** Id and hash of every workflow, for /healthz. */
export async function listWorkflows(dir: string): Promise<Array<{ id: string; sha256: string }>> {
  let files: string[];
  try {
    files = (await readdir(dir)).filter((name) => name.endsWith(".json")).sort();
  } catch {
    return []; // folder missing: report no workflows rather than crash /healthz
  }
  const result = [];
  for (const file of files) {
    const id = file.slice(0, -".json".length);
    const workflow = await loadWorkflow(dir, id);
    result.push({ id, sha256: workflow.sha256 });
  }
  return result;
}

/**
 * Replace every placeholder in the template. Throws if any placeholder has no
 * value, so a half-filled workflow never reaches ComfyUI.
 */
export function fillTemplate(template: unknown, values: Record<string, string | number | boolean>): unknown {
  const missing = new Set<string>();

  const visit = (node: unknown): unknown => {
    if (typeof node === "string") {
      const whole = WHOLE_PLACEHOLDER.exec(node);
      if (whole) {
        const key = whole[1]!;
        if (!(key in values)) {
          missing.add(key);
          return node;
        }
        return values[key]; // keeps number/boolean types
      }
      return node.replace(PLACEHOLDER, (match, key: string) => {
        if (!(key in values)) {
          missing.add(key);
          return match;
        }
        return String(values[key]);
      });
    }
    if (Array.isArray(node)) {
      return node.map(visit);
    }
    if (node && typeof node === "object") {
      const result: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(node)) {
        result[key] = visit(value);
      }
      return result;
    }
    return node;
  };

  const filled = visit(template);
  if (missing.size > 0) {
    throw new WorkflowError("BAD_REQUEST", `Missing values for placeholders: ${[...missing].join(", ")}`);
  }
  return filled;
}
