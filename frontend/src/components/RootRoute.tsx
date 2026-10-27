import { Loader2 } from "lucide-react";
import { useAuth } from "../lib/auth";
import { DashboardPage } from "../pages/DashboardPage";
import { LandingPage } from "../pages/LandingPage";

/**
 * `/` serves two audiences.
 *
 * A signed-in user gets straight to their workspace, exactly as before. An
 * anonymous visitor used to be bounced to the login form, which explains
 * nothing — they now get the landing page, which explains what the service
 * does and lets them try the public demo without an account.
 */
export function RootRoute() {
  const { token, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="h-screen grid place-items-center bg-[var(--color-bg)] text-[var(--color-ink-muted)]">
        <Loader2 size={18} strokeWidth={1.5} className="animate-spin" aria-hidden />
        <span className="sr-only">Loading</span>
      </div>
    );
  }

  return token ? <DashboardPage /> : <LandingPage />;
}
