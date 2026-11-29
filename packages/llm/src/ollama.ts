/**
 * Ollama client that returns validated JSON.
 *
 * How it works:
 *   1. We turn a Zod schema into a JSON schema and pass it as Ollama's `format`.
 *      Ollama then constrains the model's output to that shape (structured outputs).
 *   2. We still validate the answer with Zod, because constraints such as string
 *      lengths and patterns are not all enforced by Ollama.
 *   3. If the answer is invalid, we ask once more and tell the model what was wrong.
 *      A second failure throws LlmJsonError (test P1-T06).
 */

import { z, type ZodType } from "zod";
import { METRICS, counter, histogramSeconds, withSpan } from "@kids/telemetry";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface OllamaOptions {
  baseUrl?: string; // default http://localhost:11434
  model?: string; // default qwen3:8b
  timeoutMs?: number; // default 5 minutes (a 16 GB Mac is not fast)
  /** Injected in tests. */
  fetchFn?: typeof fetch;
}

export interface JsonResult<T> {
  data: T;
  model: string;
  promptTokens: number;
  outputTokens: number;
  attempts: number;
}

/** The model did not produce valid JSON for the schema, even after one retry. */
export class LlmJsonError extends Error {
  constructor(
    message: string,
    readonly lastOutput: string,
  ) {
    super(message);
    this.name = "LlmJsonError";
  }
}

const tokensCounter = counter(METRICS.llmTokens, "LLM tokens in and out");
const latencyHistogram = histogramSeconds(METRICS.llmLatency, "LLM call latency");
const parseFailures = counter(
  METRICS.llmJsonParseFailures,
  "LLM answers that were not valid JSON for the schema",
);

/**
 * A JSON schema Ollama is happy with.
 *
 * Ollama converts the schema into a grammar; some keywords (regex patterns,
 * string lengths, the "$schema" header) are unsupported or slow it down. We drop
 * them here and rely on Zod to check them afterwards.
 */
export function toOllamaSchema(schema: ZodType): unknown {
  const json = z.toJSONSchema(schema);
  const strip = (node: unknown): unknown => {
    if (Array.isArray(node)) {
      return node.map(strip);
    }
    if (node && typeof node === "object") {
      const result: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(node)) {
        if (["$schema", "pattern", "minLength", "maxLength", "minimum", "maximum", "format"].includes(key)) {
          continue;
        }
        result[key] = strip(value);
      }
      return result;
    }
    return node;
  };
  return strip(json);
}

export class OllamaClient {
  private readonly baseUrl: string;
  readonly model: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(options: OllamaOptions = {}) {
    this.baseUrl = options.baseUrl ?? process.env.OLLAMA_URL ?? "http://localhost:11434";
    this.model = options.model ?? process.env.OLLAMA_MODEL ?? "qwen3:8b";
    this.timeoutMs = options.timeoutMs ?? 5 * 60_000;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  /** Ask for JSON matching `schema`. Retries once with feedback if the answer is invalid. */
  async chatJson<T>(
    schema: ZodType<T>,
    messages: ChatMessage[],
    promptVersion: string,
  ): Promise<JsonResult<T>> {
    const format = toOllamaSchema(schema);
    const conversation = [...messages];
    let promptTokens = 0;
    let outputTokens = 0;
    let lastOutput = "";

    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const reply = await this.chat(conversation, format, promptVersion);
      promptTokens += reply.promptTokens;
      outputTokens += reply.outputTokens;
      lastOutput = reply.content;

      const problem = this.validate(schema, reply.content);
      if (problem.ok) {
        return { data: problem.data, model: this.model, promptTokens, outputTokens, attempts: attempt };
      }

      parseFailures.add(1, { model: this.model, prompt_version: promptVersion });
      // Show the model its own answer and what was wrong, then ask again.
      conversation.push({ role: "assistant", content: reply.content });
      conversation.push({
        role: "user",
        content: `That answer did not match the required JSON format: ${problem.error}. Reply again with ONLY the corrected JSON.`,
      });
    }

    throw new LlmJsonError("The model did not return valid JSON after 2 attempts.", lastOutput);
  }

  private validate<T>(
    schema: ZodType<T>,
    content: string,
  ): { ok: true; data: T } | { ok: false; error: string } {
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch {
      return { ok: false, error: "the reply was not valid JSON" };
    }
    const result = schema.safeParse(parsed);
    if (result.success) {
      return { ok: true, data: result.data };
    }
    const issues = result.error.issues
      .slice(0, 5)
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    return { ok: false, error: issues };
  }

  /** One call to Ollama's /api/chat, with tracing and metrics. */
  private async chat(messages: ChatMessage[], format: unknown, promptVersion: string) {
    return withSpan(
      "llm.chat",
      { "llm.model": this.model, "llm.prompt_version": promptVersion },
      async () => {
        const started = performance.now();
        const response = await this.fetchFn(`${this.baseUrl}/api/chat`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            model: this.model,
            messages,
            format,
            stream: false,
            think: false, // qwen3 can "think" first; we only want the JSON answer
            options: { temperature: 0.7, num_ctx: 8192 },
          }),
          signal: AbortSignal.timeout(this.timeoutMs),
        });

        if (!response.ok) {
          throw new Error(`Ollama answered ${response.status}: ${await response.text()}`);
        }
        const body = (await response.json()) as {
          message?: { content?: string };
          prompt_eval_count?: number;
          eval_count?: number;
        };

        const promptTokens = body.prompt_eval_count ?? 0;
        const outputTokens = body.eval_count ?? 0;
        latencyHistogram.record((performance.now() - started) / 1000, { model: this.model });
        tokensCounter.add(promptTokens, {
          model: this.model,
          prompt_version: promptVersion,
          direction: "in",
        });
        tokensCounter.add(outputTokens, {
          model: this.model,
          prompt_version: promptVersion,
          direction: "out",
        });

        return { content: body.message?.content ?? "", promptTokens, outputTokens };
      },
    );
  }
}
