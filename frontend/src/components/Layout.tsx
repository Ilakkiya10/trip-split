import { useQueryClient } from "@tanstack/react-query";
import { Link, Navigate, Outlet, useLocation } from "react-router";
import { useConfig } from "../lib/queries";
import { useAuthStore } from "../stores/auth";
import { Button } from "./ui";

function DemoBanner() {
  const { data } = useConfig();
  if (!data?.demo_mode) return null;
  return (
    <div role="note" className="bg-amber-100 px-4 py-2 text-center text-sm text-amber-900">
      <strong>Demo mode:</strong> no Anthropic API key is configured, so receipt scanning returns a sample receipt.
    </div>
  );
}

/** Redirects to /login when there is no session. */
export function RequireAuth() {
  const access = useAuthStore((s) => s.access);
  const location = useLocation();
  if (!access) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <Outlet />;
}

export function Layout() {
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const queryClient = useQueryClient();

  return (
    <div className="min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:p-2">
        Skip to content
      </a>
      <DemoBanner />
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
          <Link to="/" className="flex items-center gap-2 text-lg font-bold text-brand-700">
            <img src="/favicon.svg" alt="" className="size-7" />
            TripSplit
          </Link>
          {user && (
            <div className="flex items-center gap-3 text-sm">
              <span className="hidden text-slate-600 sm:inline">Hi, {user.name}</span>
              <Button
                variant="ghost"
                onClick={() => {
                  logout();
                  queryClient.clear();
                }}
              >
                Log out
              </Button>
            </div>
          )}
        </div>
      </header>
      <main id="main" className="mx-auto max-w-5xl px-4 py-6">
        <Outlet />
      </main>
    </div>
  );
}
