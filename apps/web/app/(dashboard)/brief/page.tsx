"use client";

/**
 * Trend research page (Layer 1: Ideation and Planning).
 *
 * Ananya describes her niche, presses "Research trends", and a background job
 * searches recent trends and asks the local model to turn them into:
 *   - Ideas:     10 story ideas she can approve, defer ("maybe next month") or skip
 *   - Trends:    what is rising right now, why, with links to the evidence
 *   - Hooks:     opening lines for Reels and Shorts
 *   - Hashtags:  ready-to-copy sets
 *   - Formats:   suggested mix of Reels, carousels, Shorts... for the week
 *   - Sources:   what the result is based on, and which sources failed
 *
 * The page polls the run every 3 seconds until it finishes.
 */

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  api,
  ApiError,
  type AgeGroup,
  type IdeaDecision,
  type Language,
  type NicheInput,
  type Platform,
  type ResearchRun,
} from "@/lib/api";
import { ResearchResults } from "./results";

/** Ananya's usual niche, so she only edits what changes this week. */
const DEFAULT_NICHE: NicheInput = {
  niche:
    "Bedtime stories with moral lessons for Indian kids, told warmly in Hindi and English by a former primary teacher",
  ageGroups: ["3-5", "5-8"],
  languages: ["en", "hi"],
  platforms: ["instagram", "youtube"],
  keywords: [],
  timeframeDays: 7,
  region: "IN",
};

const AGE_GROUPS: AgeGroup[] = ["1-3", "3-5", "5-8"];
const LANGUAGES: Array<{ value: Language; label: string }> = [
  { value: "en", label: "English" },
  { value: "hi", label: "Hindi" },
  { value: "hinglish", label: "Hinglish" },
];
const PLATFORMS: Platform[] = ["instagram", "youtube"];

/** Add or remove a value from a list (for the checkboxes). */
function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

export default function ResearchPage() {
  const [form, setForm] = useState<NicheInput>(DEFAULT_NICHE);
  const [keywordText, setKeywordText] = useState("");
  const [history, setHistory] = useState<ResearchRun[]>([]);
  const [current, setCurrent] = useState<ResearchRun | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  const loadHistory = useCallback(async () => {
    setHistory(await api<ResearchRun[]>("/research"));
  }, []);

  const openRun = useCallback(async (id: string) => {
    setCurrent(await api<ResearchRun>(`/research/${id}`));
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  // While a run is queued or running, check on it every 3 seconds.
  useEffect(() => {
    if (!current || current.status === "succeeded" || current.status === "failed") {
      return;
    }
    const timer = setInterval(async () => {
      const latest = await api<ResearchRun>(`/research/${current.id}`);
      setCurrent(latest);
      if (latest.status === "succeeded" || latest.status === "failed") {
        void loadHistory();
      }
    }, 3_000);
    return () => clearInterval(timer);
  }, [current, loadHistory]);

  async function startResearch(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setStarting(true);
    try {
      const keywords = keywordText
        .split(",")
        .map((word) => word.trim())
        .filter(Boolean);
      const run = await api<ResearchRun>("/research", {
        method: "POST",
        body: JSON.stringify({ ...form, keywords }),
      });
      setCurrent(run);
      void loadHistory();
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 429) {
        setError("A few runs were started in the last minute. Wait a moment and try again.");
      } else {
        setError(caught instanceof Error ? caught.message : "Could not start the research.");
      }
    } finally {
      setStarting(false);
    }
  }

  async function decide(index: number, decision: IdeaDecision) {
    if (!current) return;
    try {
      await api(`/research/${current.id}/ideas/${index}/decision`, {
        method: "POST",
        body: JSON.stringify({ decision }),
      });
      await openRun(current.id);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "That did not work.");
    }
  }

  const busy = current?.status === "queued" || current?.status === "running";

  return (
    <>
      <h1>Trend research</h1>
      <p className="muted">
        Describe the niche, press the button, and the agent searches what is trending right now and suggests
        ideas. Nothing is created until you approve an idea.
      </p>

      <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 16 }}>
        <form className="card" onSubmit={startResearch}>
          <label>
            Niche
            <textarea
              value={form.niche}
              onChange={(e) => setForm({ ...form, niche: e.target.value })}
              rows={3}
              style={{
                width: "100%",
                font: "inherit",
                padding: 8,
                borderRadius: 8,
                border: "1px solid var(--line)",
              }}
            />
          </label>

          <fieldset style={{ border: "none", padding: 0, margin: "12px 0" }}>
            <strong>Age groups </strong>
            {AGE_GROUPS.map((age) => (
              <label key={age} style={{ marginRight: 12 }}>
                <input
                  type="checkbox"
                  style={{ width: "auto", margin: "0 4px" }}
                  checked={form.ageGroups.includes(age)}
                  onChange={() => setForm({ ...form, ageGroups: toggle(form.ageGroups, age) })}
                />
                {age} yrs
              </label>
            ))}
          </fieldset>

          <fieldset style={{ border: "none", padding: 0, margin: "12px 0" }}>
            <strong>Languages </strong>
            {LANGUAGES.map((language) => (
              <label key={language.value} style={{ marginRight: 12 }}>
                <input
                  type="checkbox"
                  style={{ width: "auto", margin: "0 4px" }}
                  checked={form.languages.includes(language.value)}
                  onChange={() => setForm({ ...form, languages: toggle(form.languages, language.value) })}
                />
                {language.label}
              </label>
            ))}
          </fieldset>

          <fieldset style={{ border: "none", padding: 0, margin: "12px 0" }}>
            <strong>Platforms </strong>
            {PLATFORMS.map((platform) => (
              <label key={platform} style={{ marginRight: 12 }}>
                <input
                  type="checkbox"
                  style={{ width: "auto", margin: "0 4px" }}
                  checked={form.platforms.includes(platform)}
                  onChange={() => setForm({ ...form, platforms: toggle(form.platforms, platform) })}
                />
                {platform}
              </label>
            ))}
          </fieldset>

          <label>
            Focus keywords (optional, comma separated)
            <input
              value={keywordText}
              onChange={(e) => setKeywordText(e.target.value)}
              placeholder="diwali, sharing, bedtime routine"
            />
          </label>

          <label>
            How recent
            <select
              value={form.timeframeDays}
              onChange={(e) => setForm({ ...form, timeframeDays: Number(e.target.value) })}
              style={{ font: "inherit", padding: 6, marginLeft: 8 }}
            >
              <option value={3}>Last 3 days</option>
              <option value={7}>Last 7 days</option>
              <option value={14}>Last 14 days</option>
              <option value={30}>Last 30 days</option>
            </select>
          </label>

          {error && <p className="error">{error}</p>}
          <div style={{ marginTop: 12 }}>
            <button type="submit" disabled={starting || busy}>
              {busy ? "Researching..." : "Research trends"}
            </button>
          </div>
        </form>

        <div className="card">
          <strong>Recent runs</strong>
          {history.length === 0 && <p className="muted">No runs yet.</p>}
          {history.map((run) => (
            <div key={run.id} style={{ padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
              <a href="#" onClick={(e) => (e.preventDefault(), void openRun(run.id))}>
                {new Date(run.createdAt).toLocaleString("en-IN")}
              </a>
              <div className="muted" style={{ fontSize: 13 }}>
                <span className="badge">{run.status}</span> {run.ideaCount} ideas
              </div>
            </div>
          ))}
        </div>
      </div>

      {current && busy && (
        <div className="card">
          <strong>
            {current.status === "queued" ? "Waiting to start..." : "Searching trends and writing ideas..."}
          </strong>
          <p className="muted">
            This usually takes 1 to 3 minutes on the MacBook. You will also get a notification on your phone.
          </p>
        </div>
      )}
      {current?.status === "failed" && (
        <div className="card">
          <p className="error">The research did not finish: {current.error}</p>
          <p className="muted">Press "Research trends" to try again.</p>
        </div>
      )}
      {current?.status === "succeeded" && current.result && (
        <ResearchResults run={current} result={current.result} onDecide={decide} />
      )}
    </>
  );
}
