"use client";

/**
 * Sign-in page: email, password and the 6-digit code from the authenticator app.
 */

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { api, ApiError, type Me } from "@/lib/api";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [totp, setTotp] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api<Me>("/auth/login", { method: "POST", body: JSON.stringify({ email, password, totp }) });
      router.push("/stories");
    } catch (caught) {
      // 429 means too many attempts; any other error gets the API's message.
      if (caught instanceof ApiError && caught.status === 429) {
        setError("Too many attempts. Wait a minute and try again.");
      } else {
        setError(caught instanceof Error ? caught.message : "Sign-in failed.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <main style={{ maxWidth: 380, margin: "10vh auto" }}>
      <h1>Kids Content Agent</h1>
      <form className="card" onSubmit={handleSubmit}>
        <label>
          Email
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoComplete="username"
          />
        </label>
        <label>
          Password
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            autoComplete="current-password"
          />
        </label>
        <label>
          6-digit code
          <input
            inputMode="numeric"
            pattern="\d{6}"
            value={totp}
            onChange={(e) => setTotp(e.target.value.trim())}
            required
            autoComplete="one-time-code"
          />
        </label>
        {error && <p className="error">{error}</p>}
        <button type="submit" disabled={busy}>
          {busy ? "Signing in..." : "Sign in"}
        </button>
      </form>
    </main>
  );
}
