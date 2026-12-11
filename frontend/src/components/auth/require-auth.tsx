"use client";

import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { FullPageSpinner } from "@/components/ui/full-page-spinner";
import { useAuth } from "@/hooks/use-auth";

/**
 * Shows its children only to signed-in users and sends everyone else to /login.
 * This is a UX guard; the backend enforces authentication on every API call regardless.
 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (status === "unauthenticated") router.replace("/login");
  }, [status, router]);

  if (status !== "authenticated") return <FullPageSpinner />;
  return <>{children}</>;
}

/** The opposite guard for /login and /signup: signed-in users go straight to the dashboard. */
export function RedirectIfAuthenticated({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (status === "authenticated") router.replace("/dashboard");
  }, [status, router]);

  if (status !== "unauthenticated") return <FullPageSpinner />;
  return <>{children}</>;
}
