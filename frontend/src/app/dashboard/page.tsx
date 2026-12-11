"use client";

import { useAuth } from "@/hooks/use-auth";

// Signed-in landing page. Document and conversation summaries are added with those features.
export default function DashboardPage() {
  const { user } = useAuth();

  return (
    <section>
      <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">
        Welcome, {user?.name}
      </h1>
      <p className="mt-1 text-sm text-zinc-500">You&apos;re signed in as {user?.email}.</p>
    </section>
  );
}
