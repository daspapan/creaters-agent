/**
 * Push notifications to Ananya's phone through a self-hosted ntfy server.
 * (ntfy is the local replacement for Amazon SNS in the original design.)
 *
 * Notifications are best effort: if ntfy is down we log and carry on, because a
 * missing push must never break the job that triggered it.
 */

import type { Logger } from "@kids/telemetry";

export interface Notifier {
  send(title: string, message: string, priority?: "default" | "high"): Promise<void>;
}

export function createNtfyNotifier(log: Logger, env: NodeJS.ProcessEnv = process.env): Notifier {
  const baseUrl = env.NTFY_URL ?? "http://localhost:8090";
  const topic = env.NTFY_TOPIC ?? "kids-agent-alerts";

  return {
    async send(title, message, priority = "default") {
      try {
        const response = await fetch(`${baseUrl}/${topic}`, {
          method: "POST",
          headers: { Title: title, Priority: priority },
          body: message,
          signal: AbortSignal.timeout(5_000),
        });
        if (!response.ok) {
          log.warn({ status: response.status }, "ntfy rejected the notification");
        }
      } catch (error) {
        log.warn({ err: error }, "could not reach ntfy");
      }
    },
  };
}
