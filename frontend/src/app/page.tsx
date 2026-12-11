"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { FullPageSpinner } from "@/components/ui/full-page-spinner";
import { useAuth } from "@/hooks/use-auth";

/** Entry point: signed-in users go to the dashboard, everyone else to sign in. */
export default function Home() {
  const { status } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (status === "authenticated") router.replace("/dashboard");
    if (status === "unauthenticated") router.replace("/login");
  }, [status, router]);

  return <FullPageSpinner />;
}
