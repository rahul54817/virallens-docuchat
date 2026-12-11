"use client";

import { createContext, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import * as authService from "@/services/auth.service";
import type { User } from "@/types/api";

type AuthStatus = "loading" | "authenticated" | "unauthenticated";

export interface AuthContextValue {
  user: User | null;
  status: AuthStatus;
  login: (payload: authService.LoginPayload) => Promise<void>;
  signup: (payload: authService.SignupPayload) => Promise<void>;
  logout: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * Holds who is signed in. The session itself is an HttpOnly cookie the page can't read, so the
 * user is learned from GET /api/auth/me on load and from login/signup responses.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [status, setStatus] = useState<AuthStatus>("loading");

  useEffect(() => {
    let cancelled = false;
    authService
      .getCurrentUser()
      .then((current) => {
        if (cancelled) return;
        setUser(current);
        setStatus(current ? "authenticated" : "unauthenticated");
      })
      .catch(() => {
        // Backend unreachable: treat as signed out; protected pages send the user to login.
        if (!cancelled) setStatus("unauthenticated");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (payload: authService.LoginPayload) => {
    const signedIn = await authService.login(payload);
    setUser(signedIn);
    setStatus("authenticated");
  }, []);

  const signup = useCallback(async (payload: authService.SignupPayload) => {
    const created = await authService.signup(payload);
    setUser(created);
    setStatus("authenticated");
  }, []);

  const logout = useCallback(async () => {
    try {
      await authService.logout();
    } finally {
      // Even if the request fails, forget the user locally.
      setUser(null);
      setStatus("unauthenticated");
    }
  }, []);

  const value = useMemo(
    () => ({ user, status, login, signup, logout }),
    [user, status, login, signup, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
