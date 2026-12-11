import { RequireAuth } from "@/components/auth/require-auth";
import { AppHeader } from "@/components/layout/app-header";

export default function DashboardLayout({ children }: LayoutProps<"/dashboard">) {
  return (
    <RequireAuth>
      <AppHeader />
      <div className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">{children}</div>
    </RequireAuth>
  );
}
