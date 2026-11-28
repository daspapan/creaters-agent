"use client";

/**
 * Layout for every signed-in page: sidebar on the left, page on the right.
 * If the session is missing or expired, the user is sent to /login.
 */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { api, type Me } from "@/lib/api";

/** Pages planned per phase. Only "Stories" has content in Phase 0. */
const NAV = [
  {
    section: "Create",
    links: [
      { href: "/stories", label: "Stories" },
      { href: "/brief", label: "Research trends" },
      { href: "/drafts", label: "Drafts" },
      { href: "/assets", label: "Assets" },
    ],
  },
  {
    section: "Publish",
    links: [
      { href: "/schedule", label: "Schedule" },
      { href: "/comments", label: "Comments" },
      { href: "/growth", label: "Growth" },
    ],
  },
  {
    section: "System",
    links: [
      { href: "/activity", label: "Activity" },
      { href: "/system", label: "System health" },
    ],
  },
];

export default function DashboardLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);

  useEffect(() => {
    api<Me>("/auth/me")
      .then(setMe)
      .catch(() => router.replace("/login"));
  }, [router]);

  async function signOut() {
    await api("/auth/logout", { method: "POST" });
    router.replace("/login");
  }

  if (!me) {
    return <main className="muted">Loading...</main>;
  }

  return (
    <div className="shell">
      <nav className="sidebar">
        <strong>Kids Content Agent</strong>
        <p className="muted">
          {me.displayName} ({me.role})
        </p>
        {NAV.map((group) => (
          <div key={group.section}>
            <div className="section">{group.section}</div>
            {group.links.map((link) => (
              <Link key={link.href} href={link.href}>
                {link.label}
              </Link>
            ))}
          </div>
        ))}
        <div style={{ marginTop: 24 }}>
          <button className="secondary" onClick={signOut}>
            Sign out
          </button>
        </div>
      </nav>
      <main>{children}</main>
    </div>
  );
}
