/**
 * Test fixtures for research: a valid model answer, and a fake Ollama /api/chat.
 */

import type { LlmResearchOutput } from "@kids/contracts";

/** A complete, valid answer, as the model would give it. Tests tweak copies of it. */
export function sampleResearchOutput(): LlmResearchOutput {
  const idea = (title: string, ageGroup: "1-3" | "3-5" | "5-8", moral: string) => ({
    title,
    ageGroup,
    moral,
    format: "reel" as const,
    language: "en" as const,
    hook: "What if the moon could only shine when you were kind?",
    whyItWorks: "Bedtime routines are trending with parents this week.",
    trendTopic: "Calm bedtime routines",
  });
  return {
    summary: "Parents are searching for calm bedtime routines and festival stories about sharing.",
    trends: [
      {
        topic: "Calm bedtime routines",
        whyNow: "Winter holidays shift sleep times.",
        momentum: "rising",
        evidence: [0, 1],
      },
      {
        topic: "Sharing during festivals",
        whyNow: "Festival season gatherings.",
        momentum: "seasonal",
        evidence: [2, 99],
      },
    ],
    ideas: [
      idea("The Sleepy Lantern of Jaipur", "3-5", "Patience"),
      idea("Chotu Shares His Laddoos", "3-5", "Sharing"),
      idea("The Little Star Who Was Afraid of the Dark", "3-5", "Courage"), // repeats ST-001
      idea("Moon Rabbit Counts to Ten", "1-3", "Routine"),
      idea("The Kite That Waited for Wind", "5-8", "Patience"),
    ],
    hooks: ["Shh... can you hear the lantern yawning?", "Who ate the last laddoo?"],
    hashtagSets: [
      { name: "Broad parenting", tags: ["#bedtimestories", "kidsstories", "#parenting"] },
      { name: "Hindi", tags: ["#hindikahani", "#bachonkikahani", "#kahani"] },
    ],
    formatMix: [
      { format: "reel", percent: 60, reason: "Reach" },
      { format: "carousel", percent: 40, reason: "Saves" },
    ],
    avoid: ["News about school closures due to weather"],
  };
}

/** A fake fetch for Ollama that returns the given contents one by one. */
export function fakeOllamaFetch(contents: string[]): { fetchFn: typeof fetch; requests: unknown[] } {
  const requests: unknown[] = [];
  let call = 0;
  const fetchFn = (async (_url: string | URL | Request, init?: RequestInit) => {
    requests.push(JSON.parse(String(init?.body ?? "{}")));
    const content = contents[Math.min(call, contents.length - 1)] ?? "";
    call += 1;
    return new Response(JSON.stringify({ message: { content }, prompt_eval_count: 100, eval_count: 50 }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { fetchFn, requests };
}
