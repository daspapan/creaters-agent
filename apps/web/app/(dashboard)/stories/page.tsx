"use client";

/**
 * Stories: every story with its status, and the actions the signed-in user may take.
 *
 * The buttons come from the API (`allowedNext`), which reads the same state
 * machine the server enforces. So the page can never offer a move the server
 * would refuse, and an operator never sees "Approve post".
 */

import { useCallback, useEffect, useState } from "react";
import { ACTION_LABELS, api, ApiError, type ContentStatus, type Story, type StoryDetail } from "@/lib/api";

export default function StoriesPage() {
  const [stories, setStories] = useState<Story[]>([]);
  const [selected, setSelected] = useState<StoryDetail | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    setStories(await api<Story[]>("/stories"));
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function open(id: string) {
    setMessage(null);
    setSelected(await api<StoryDetail>(`/stories/${id}`));
  }

  async function move(story: StoryDetail, to: ContentStatus) {
    try {
      // expectedVersion protects against two tabs acting on the same story.
      await api(`/stories/${story.id}/transition`, {
        method: "POST",
        body: JSON.stringify({ to, expectedVersion: story.version }),
      });
      setMessage(`${story.id} moved to ${to}.`);
      await load();
      await open(story.id);
    } catch (error) {
      if (error instanceof ApiError && error.code === "CONFLICT") {
        setMessage("Someone changed this story a moment ago. It has been reloaded.");
        await open(story.id);
      } else {
        setMessage(error instanceof Error ? error.message : "That did not work.");
      }
    }
  }

  return (
    <>
      <h1>Stories</h1>
      {message && <p className="card">{message}</p>}

      {selected && (
        <div className="card">
          <h2>
            {selected.id}: {selected.title}
          </h2>
          <p className="muted">
            Age {selected.ageGroup ?? "?"} · {selected.moral ?? "no moral yet"} · status{" "}
            <span className="badge">{selected.status}</span>
          </p>
          {selected.allowedNext.length === 0 ? (
            <p className="muted">Nothing for you to do on this story right now.</p>
          ) : (
            selected.allowedNext.map((to) => (
              <button key={to} onClick={() => move(selected, to)}>
                {ACTION_LABELS[to] ?? to}
              </button>
            ))
          )}
        </div>
      )}

      <div className="card">
        <table>
          <thead>
            <tr>
              <th>Id</th>
              <th>Title</th>
              <th>Age</th>
              <th>Moral</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {stories.map((story) => (
              <tr key={story.id} onClick={() => open(story.id)} style={{ cursor: "pointer" }}>
                <td>{story.id}</td>
                <td>{story.title}</td>
                <td>{story.ageGroup ?? ""}</td>
                <td>{story.moral ?? ""}</td>
                <td>
                  <span className="badge">{story.status}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
