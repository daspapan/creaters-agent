"use client";

/**
 * The research result, shown as tabs so Ananya can look at it from several angles
 * before deciding: ideas, trends, hooks, hashtags, format mix, and sources.
 */

import { useState } from "react";
import type { IdeaDecision, ResearchResult, ResearchRun } from "@/lib/api";

const TABS = ["Ideas", "Trends", "Hooks", "Hashtags", "Formats", "Sources"] as const;
type Tab = (typeof TABS)[number];

const DECISION_LABELS: Record<IdeaDecision, string> = {
  approve: "Approved",
  defer: "Maybe next month",
  skip: "Skipped",
};

const MOMENTUM_COLOURS: Record<string, string> = {
  rising: "var(--teal)",
  steady: "var(--muted)",
  seasonal: "var(--amber)",
};

interface Props {
  run: ResearchRun;
  result: ResearchResult;
  onDecide: (index: number, decision: IdeaDecision) => Promise<void>;
}

export function ResearchResults({ run, result, onDecide }: Props) {
  const [tab, setTab] = useState<Tab>("Ideas");
  const [copied, setCopied] = useState<string | null>(null);

  async function copy(text: string, label: string) {
    await navigator.clipboard.writeText(text);
    setCopied(label);
    setTimeout(() => setCopied(null), 1500);
  }

  return (
    <>
      <div className="card">
        <strong>Summary</strong>
        <p>{result.summary}</p>
        {result.degraded && (
          <p className="error">
            Outside trend sources were unavailable, so this is based on your own past posts and the niche
            only.
          </p>
        )}
        {result.avoid.length > 0 && (
          <p className="muted">
            <strong>Avoid this week:</strong> {result.avoid.join(" · ")}
          </p>
        )}
        <p className="muted" style={{ fontSize: 13 }}>
          Model {run.model ?? "?"} · {result.items.length} items read · finished{" "}
          {run.finishedAt ? new Date(run.finishedAt).toLocaleString("en-IN") : ""}
        </p>
      </div>

      <div style={{ marginBottom: 12 }}>
        {TABS.map((name) => (
          <button key={name} className={tab === name ? "" : "secondary"} onClick={() => setTab(name)}>
            {name}
          </button>
        ))}
        {copied && <span className="muted"> Copied {copied}</span>}
      </div>

      {tab === "Ideas" && (
        <div
          style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", gap: 12 }}
        >
          {result.ideas.map((idea, index) => {
            const decided = result.decisions[String(index)];
            return (
              <div key={index} className="card" style={{ opacity: decided?.decision === "skip" ? 0.5 : 1 }}>
                <strong>{idea.title}</strong>
                <p className="muted" style={{ fontSize: 13 }}>
                  {idea.ageGroup} yrs · {idea.moral} · {idea.format} · {idea.language}
                </p>
                <p>
                  <em>&ldquo;{idea.hook}&rdquo;</em>
                </p>
                <p style={{ fontSize: 14 }}>{idea.whyItWorks}</p>
                <p className="muted" style={{ fontSize: 13 }}>
                  Trend: {idea.trendTopic}
                </p>
                {decided ? (
                  <p>
                    <span className="badge">{DECISION_LABELS[decided.decision]}</span> as {decided.storyId}
                  </p>
                ) : (
                  <div>
                    <button onClick={() => onDecide(index, "approve")}>Approve</button>
                    <button className="secondary" onClick={() => onDecide(index, "defer")}>
                      Maybe next month
                    </button>
                    <button className="secondary" onClick={() => onDecide(index, "skip")}>
                      Skip
                    </button>
                  </div>
                )}
              </div>
            );
          })}
          {result.droppedDuplicates.length > 0 && (
            <div className="card muted">
              Left out because they repeat existing stories: {result.droppedDuplicates.join(", ")}
            </div>
          )}
        </div>
      )}

      {tab === "Trends" && (
        <div className="card">
          <table>
            <thead>
              <tr>
                <th>Trend</th>
                <th>Momentum</th>
                <th>Why now</th>
                <th>Evidence</th>
              </tr>
            </thead>
            <tbody>
              {result.trends.map((trend) => (
                <tr key={trend.topic}>
                  <td>
                    <strong>{trend.topic}</strong>
                  </td>
                  <td style={{ color: MOMENTUM_COLOURS[trend.momentum] }}>{trend.momentum}</td>
                  <td>{trend.whyNow}</td>
                  <td>
                    {trend.evidence.map((itemIndex) => {
                      const item = result.items[itemIndex];
                      if (!item) return null;
                      return (
                        <div key={itemIndex} style={{ fontSize: 13 }}>
                          {item.url ? (
                            <a href={item.url} target="_blank" rel="noreferrer">
                              {item.title}
                            </a>
                          ) : (
                            item.title
                          )}{" "}
                          <span className="muted">({item.source})</span>
                        </div>
                      );
                    })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === "Hooks" && (
        <div className="card">
          {result.hooks.map((hook) => (
            <p key={hook}>
              &ldquo;{hook}&rdquo;{" "}
              <button className="secondary" onClick={() => copy(hook, "hook")}>
                Copy
              </button>
            </p>
          ))}
        </div>
      )}

      {tab === "Hashtags" && (
        <div className="card">
          {result.hashtagSets.map((set) => (
            <div key={set.name} style={{ marginBottom: 16 }}>
              <strong>{set.name}</strong>{" "}
              <button className="secondary" onClick={() => copy(set.tags.join(" "), set.name)}>
                Copy set
              </button>
              <p>{set.tags.join(" ")}</p>
            </div>
          ))}
        </div>
      )}

      {tab === "Formats" && (
        <div className="card">
          {result.formatMix.map((share) => (
            <div key={share.format} style={{ marginBottom: 12 }}>
              <div>
                <strong>{share.format}</strong> {share.percent}%{" "}
                <span className="muted">· {share.reason}</span>
              </div>
              <div style={{ background: "var(--bg)", borderRadius: 6, height: 10 }}>
                <div
                  style={{
                    width: `${share.percent}%`,
                    background: "var(--teal)",
                    height: 10,
                    borderRadius: 6,
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === "Sources" && (
        <div className="card">
          <table>
            <thead>
              <tr>
                <th>Source</th>
                <th>Status</th>
                <th>Items used</th>
              </tr>
            </thead>
            <tbody>
              {result.sources.map((source) => (
                <tr key={source.source}>
                  <td>{source.source}</td>
                  <td>
                    {source.skipped && <span className="muted">not configured</span>}
                    {!source.skipped && source.ok && "ok"}
                    {!source.skipped && !source.ok && <span className="error">failed: {source.error}</span>}
                  </td>
                  <td>{source.itemCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h3>Everything the agent read</h3>
          {result.items.map((item, index) => (
            <div key={index} style={{ fontSize: 13, padding: "4px 0" }}>
              [{index}]{" "}
              {item.url ? (
                <a href={item.url} target="_blank" rel="noreferrer">
                  {item.title}
                </a>
              ) : (
                item.title
              )}{" "}
              <span className="muted">
                ({item.source}
                {item.score !== undefined ? `, score ${item.score}` : ""})
              </span>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
