/**
 * Gateway configuration (Windows laptop). Read from apps/comfy-gateway/.env
 * or from the Windows service's environment (see infra/windows/setup.ps1).
 */

import { z } from "zod";
import { repoPath } from "@kids/core";

const ConfigSchema = z.object({
  /** The LAN port the Mac calls. Windows Firewall should allow it from the Mac only. */
  GATEWAY_PORT: z.coerce.number().int().positive().default(7860),
  GATEWAY_HOST: z.string().default("0.0.0.0"),
  /** Must equal COMFY_GATEWAY_TOKEN in the Mac's .env. */
  GATEWAY_TOKEN: z.string().min(16, "GATEWAY_TOKEN must be at least 16 characters"),
  /**
   * Extra safety on top of Windows Firewall: comma-separated IPs allowed to call.
   * Leave empty to rely on the firewall alone. Example: "192.168.1.20"
   */
  ALLOWED_IPS: z
    .string()
    .default("")
    .transform((value) =>
      value
        .split(",")
        .map((ip) => ip.trim())
        .filter(Boolean),
    ),
  /** ComfyUI Desktop on this same laptop. It keeps listening on localhost only. */
  COMFY_URL: z.string().default("http://127.0.0.1:8000"),
  /** ComfyUI's models folder, used to check model files against models.yaml. */
  COMFY_MODELS_DIR: z.string().default(""),
  WORKFLOWS_DIR: z.string().default(repoPath("infra/comfy/workflows")),
  MODELS_MANIFEST: z.string().default(repoPath("infra/comfy/models.yaml")),
  /** Where job state is saved so a restart can pick up where it left off (X-T06). */
  DATA_DIR: z.string().default(repoPath("apps/comfy-gateway/data")),
  /** Give up on one ComfyUI prompt after this long. */
  RENDER_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(10 * 60_000),
  /** How often to ask ComfyUI whether a prompt has finished. */
  POLL_INTERVAL_MS: z.coerce.number().int().positive().default(1_000),
  LOG_LEVEL: z.string().default("info"),
});

export type GatewayConfig = z.infer<typeof ConfigSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig {
  const result = ConfigSchema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid gateway configuration:\n${problems}\nSee apps/comfy-gateway/.env.example.`);
  }
  return result.data;
}
