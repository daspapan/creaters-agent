/**
 * API configuration, read once from environment variables and validated.
 *
 * If something required is missing the API refuses to start and says exactly
 * which variable is wrong, instead of failing later in a confusing way.
 */

import { z } from "zod";

const ConfigSchema = z.object({
  DATABASE_URL: z.string().min(1),
  API_PORT: z.coerce.number().int().positive().default(4000),
  API_HOST: z.string().default("0.0.0.0"), // listen on the LAN so the Vivobook can call back
  WEB_ORIGIN: z.string().default("http://localhost:3000"),
  /** Shared secret the render gateway sends on /internal/* calls. */
  COMFY_GATEWAY_TOKEN: z.string().min(16, "COMFY_GATEWAY_TOKEN must be at least 16 characters"),
  SESSION_TTL_HOURS: z.coerce.number().positive().default(12),
  /** Set to true when the dashboard is served over HTTPS (cookies then get the Secure flag). */
  COOKIE_SECURE: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  LOG_LEVEL: z.string().default("info"),
});

export type ApiConfig = z.infer<typeof ConfigSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const result = ConfigSchema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid API configuration:\n${problems}\nSee .env.example.`);
  }
  return result.data;
}
