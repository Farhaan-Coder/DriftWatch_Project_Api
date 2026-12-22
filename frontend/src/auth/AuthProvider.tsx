"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";
import { clearAccessToken, setAccessToken } from "@/auth/tokenStore";
import {
  apiFetch,
  refreshAccessToken,
  setUnauthorizedHandler,
  type AuthUser,
  type RefreshResponseData,
} from "@/lib/api";

const PROTECTED_ROUTE_PREFIXES = ["/dashboard", "/monitors", "/incidents", "/settings"];

export function isProtectedRoute(pathname: string | null): boolean {
  if (!pathname) return false;
  return PROTECTED_ROUTE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

interface AuthContextValue {
  user: AuthUser | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  login: (email: string, password: string) => Promise<AuthUser>;
  register: (name: string, email: string, password: string) => Promise<AuthUser>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<AuthUser | null>;
  clearSession: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const isProtected = isProtectedRoute(pathname);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [hasCheckedSession, setHasCheckedSession] = useState(false);

  const clearSession = useCallback(() => {
    clearAccessToken();
    setHasCheckedSession(true);
    setUser(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(clearSession);
    return () => setUnauthorizedHandler(null);
  }, [clearSession]);

  const refreshSession = useCallback(async (): Promise<AuthUser | null> => {
    const data = await refreshAccessToken();
    setHasCheckedSession(true);
    if (!data) {
      setUser(null);
      return null;
    }
    setUser(data.user);
    return data.user;
  }, []);

  useEffect(() => {
    if (!isProtected || user || hasCheckedSession) {
      return;
    }

    let active = true;
    (async () => {
      try {
        const data = await refreshAccessToken();
        if (active) {
          setUser(data ? data.user : null);
        }
      } finally {
        if (active) {
          setHasCheckedSession(true);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [hasCheckedSession, isProtected, user]);

  const login = useCallback(async (email: string, password: string): Promise<AuthUser> => {
    const data = await apiFetch<RefreshResponseData>("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
      skipAuthRefresh: true,
    });
    setAccessToken(data.accessToken);
    setHasCheckedSession(true);
    setUser(data.user);
    return data.user;
  }, []);

  const register = useCallback(
    async (name: string, email: string, password: string): Promise<AuthUser> => {
      const data = await apiFetch<RefreshResponseData>("/api/v1/auth/register", {
        method: "POST",
        body: JSON.stringify({ name, email, password }),
        skipAuthRefresh: true,
      });
      setAccessToken(data.accessToken);
      setHasCheckedSession(true);
      setUser(data.user);
      return data.user;
    },
    [],
  );

  const logout = useCallback(async (): Promise<void> => {
    try {
      await apiFetch<{ loggedOut: boolean }>("/api/v1/auth/logout", {
        method: "POST",
        skipAuthRefresh: true,
      });
    } catch {
      // Clear local session state even if logout request fails
    } finally {
      clearSession();
    }
  }, [clearSession]);

  const isLoading = isProtected && !user && !hasCheckedSession;

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isLoading,
      isAuthenticated: Boolean(user),
      login,
      register,
      logout,
      refreshSession,
      clearSession,
    }),
    [clearSession, isLoading, login, logout, refreshSession, register, user],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
