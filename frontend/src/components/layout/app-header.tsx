"use client";

import { LogOut } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Logo } from "@/components/ui/logo";
import { useAuth } from "@/hooks/use-auth";

export function AppHeader() {
  const { user, logout } = useAuth();
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);

  async function handleLogout() {
    setSigningOut(true);
    try {
      await logout();
    } finally {
      router.replace("/login");
    }
  }

  return (
    <header className="border-b border-zinc-200 bg-white">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4">
        <Link href="/dashboard" aria-label="Dashboard">
          <Logo size="sm" />
        </Link>
        <div className="flex items-center gap-3">
          <span className="hidden text-sm text-zinc-600 sm:inline">{user?.email}</span>
          <Button variant="ghost" onClick={handleLogout} loading={signingOut}>
            {!signingOut && <LogOut className="size-4" aria-hidden />}
            Sign out
          </Button>
        </div>
      </div>
    </header>
  );
}
