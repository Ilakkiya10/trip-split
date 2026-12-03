import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { User } from "../lib/types";

interface AuthState {
  user: User | null;
  access: string | null;
  refresh: string | null;
  login: (data: { user: User; access: string; refresh: string }) => void;
  setAccess: (access: string) => void;
  setUser: (user: User) => void;
  logout: () => void;
}

/**
 * Auth session, persisted to localStorage so a page refresh keeps you logged in.
 * Trade-off: localStorage is readable by any script on the page (XSS risk).
 * An httpOnly refresh cookie would be safer; see README "Future improvements".
 */
export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      access: null,
      refresh: null,
      login: ({ user, access, refresh }) => set({ user, access, refresh }),
      setAccess: (access) => set({ access }),
      setUser: (user) => set({ user }),
      logout: () => set({ user: null, access: null, refresh: null }),
    }),
    { name: "tripsplit-auth" },
  ),
);
