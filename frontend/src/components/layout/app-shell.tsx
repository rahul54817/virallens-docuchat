"use client";

import { FileText, LayoutDashboard, LogOut, MessagesSquare } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Logo } from "@/components/ui/logo";
import { useAuth } from "@/hooks/use-auth";

const NAV = [
  { href: "/dashboard", label: "Dashboard", Icon: LayoutDashboard },
  { href: "/documents", label: "Documents", Icon: FileText },
  { href: "/chat", label: "Chat", Icon: MessagesSquare },
] as const;

/** Sidebar navigation on wide screens, a top bar on narrow ones. Pages scroll inside <main>. */
export function AppShell({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [signingOut, setSigningOut] = useState(false);

  async function handleLogout() {
    setSigningOut(true);
    try {
      await logout();
    } finally {
      router.replace("/login");
    }
  }

  const navLinks = NAV.map(({ href, label, Icon }) => {
    const active = pathname === href || pathname.startsWith(`${href}/`);
    return (
      <Link
        key={href}
        href={href}
        aria-current={active ? "page" : undefined}
        className={`flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
          active ? "bg-zinc-100 text-zinc-900" : "text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900"
        }`}
      >
        <Icon className="size-4 shrink-0" aria-hidden />
        {label}
      </Link>
    );
  });

  return (
    <div className="flex h-dvh flex-col md:flex-row">
      {/* Wide screens: sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-zinc-200 bg-white md:flex">
        <div className="flex h-14 items-center border-b border-zinc-200 px-4">
          <Link href="/dashboard" aria-label="Dashboard">
            <Logo size="sm" />
          </Link>
        </div>
        <nav aria-label="Main" className="flex flex-1 flex-col gap-1 p-3">
          {navLinks}
        </nav>
        <div className="border-t border-zinc-200 p-3">
          <p className="truncate px-3 text-sm font-medium text-zinc-900">{user?.name}</p>
          <p className="mb-2 truncate px-3 text-xs text-zinc-500">{user?.email}</p>
          <Button variant="ghost" onClick={handleLogout} loading={signingOut} className="w-full">
            {!signingOut && <LogOut className="size-4" aria-hidden />}
            Sign out
          </Button>
        </div>
      </aside>

      {/* Narrow screens: top bar */}
      <header className="border-b border-zinc-200 bg-white md:hidden">
        <div className="flex h-14 items-center justify-between px-4">
          <Link href="/dashboard" aria-label="Dashboard">
            <Logo size="sm" />
          </Link>
          <Button variant="ghost" onClick={handleLogout} loading={signingOut} aria-label="Sign out">
            {!signingOut && <LogOut className="size-4" aria-hidden />}
          </Button>
        </div>
        <nav aria-label="Main" className="flex gap-1 overflow-x-auto px-2 pb-2">
          {navLinks}
        </nav>
      </header>

      <main className="min-h-0 min-w-0 flex-1 overflow-y-auto">{children}</main>
    </div>
  );
}
