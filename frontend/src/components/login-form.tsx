"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type AuthMode = "login" | "signup";

export function LoginForm({
  className,
  ...props
}: React.ComponentProps<"form">) {
  const router = useRouter();
  const [mode, setMode] = useState<AuthMode>("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const isSignup = mode === "signup";

  const completeLocalSession = (user: { name: string; email: string; provider: string }) => {
    if (typeof window !== "undefined") {
      window.sessionStorage.setItem("driftwatch_session", JSON.stringify(user));
    }
    router.push("/dashboard");
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    const trimmedEmail = email.trim();
    const trimmedName = name.trim();

    if (isSignup && trimmedName.length < 2) {
      setError("Please enter your full name.");
      return;
    }

    if (!trimmedEmail || !trimmedEmail.includes("@")) {
      setError("Please enter a valid email address.");
      return;
    }

    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }

    setLoading(true);
    try {
      const endpoint = isSignup ? "/api/v1/auth/register" : "/api/v1/auth/login";
      const payload = isSignup
        ? { name: trimmedName, email: trimmedEmail, password }
        : { email: trimmedEmail, password };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        const json = (await res.json()) as {
          data?: { user?: { name?: string; email?: string } };
        };
        completeLocalSession({
          name: json.data?.user?.name || trimmedName || trimmedEmail.split("@")[0],
          email: json.data?.user?.email || trimmedEmail,
          provider: "password",
        });
        return;
      }

      if (res.status === 404 || res.status >= 500) {
        // Backend auth API not yet connected (pre-Phase 2); proceed with local UI session.
        completeLocalSession({
          name: trimmedName || trimmedEmail.split("@")[0],
          email: trimmedEmail,
          provider: "password",
        });
        return;
      }

      const body = (await res.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      setError(body?.error?.message || "Invalid email or password.");
    } catch {
      completeLocalSession({
        name: trimmedName || trimmedEmail.split("@")[0],
        email: trimmedEmail,
        provider: "password",
      });
    } finally {
      setLoading(false);
    }
  };

  const handleGitHubLogin = async () => {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/v1/auth/github", { method: "HEAD" });
      if (res.ok || res.status === 302) {
        // Full navigation is required for server-side OAuth redirect flow.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign("/api/v1/auth/github");
        return;
      }
    } catch {
      // Backend OAuth not yet connected; fall through to local preview session.
    }
    completeLocalSession({
      name: "GitHub Developer",
      email: "developer@github.local",
      provider: "github",
    });
    setLoading(false);
  };

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className={cn("flex flex-col gap-6 font-sans", className)}
      {...props}
    >
      <div className="flex flex-col items-center gap-2 text-center">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          {isSignup ? "Create your account" : "Login to your account"}
        </h1>
        <p className="text-muted-foreground text-sm text-balance">
          {isSignup
            ? "Enter your details below to start monitoring your APIs"
            : "Enter your email below to login to your account"}
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          {error}
        </div>
      )}

      <div className="grid gap-6">
        {isSignup && (
          <div className="grid gap-3">
            <Label htmlFor="name" className="text-sm font-medium text-foreground">
              Full name
            </Label>
            <Input
              id="name"
              type="text"
              placeholder="Alex Rivera"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={loading}
              required
              className="h-10 bg-background border-foreground/15 focus-visible:border-foreground focus-visible:ring-foreground/20 rounded-md text-sm"
            />
          </div>
        )}

        <div className="grid gap-3">
          <Label htmlFor="email" className="text-sm font-medium text-foreground">
            Email
          </Label>
          <Input
            id="email"
            type="email"
            placeholder="m@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={loading}
            required
            className="h-10 bg-background border-foreground/15 focus-visible:border-foreground focus-visible:ring-foreground/20 rounded-md text-sm"
          />
        </div>

        <div className="grid gap-3">
          <Label htmlFor="password" className="text-sm font-medium text-foreground">
            Password
          </Label>
          <Input
            id="password"
            type="password"
            placeholder="••••••••"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={loading}
            required
            className="h-10 bg-background border-foreground/15 focus-visible:border-foreground focus-visible:ring-foreground/20 rounded-md text-sm"
          />
        </div>

        <Button
          type="submit"
          disabled={loading}
          className="w-full h-10 bg-foreground text-background hover:bg-foreground/90 rounded-md text-sm font-medium transition-colors"
        >
          {loading
            ? isSignup
              ? "Creating account..."
              : "Logging in..."
            : isSignup
              ? "Create account"
              : "Login"}
        </Button>

        <div className="relative text-center text-sm after:absolute after:inset-0 after:top-1/2 after:z-0 after:flex after:items-center after:border-t after:border-foreground/10">
          <span className="bg-background text-muted-foreground relative z-10 px-2">
            Or continue with
          </span>
        </div>

        <Button
          type="button"
          variant="outline"
          disabled={loading}
          onClick={handleGitHubLogin}
          className="w-full h-10 border-foreground/15 bg-background hover:bg-foreground/[0.03] text-foreground rounded-md text-sm font-medium transition-colors"
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            className="w-4 h-4 mr-2"
            aria-hidden="true"
          >
            <path
              d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"
              fill="currentColor"
            />
          </svg>
          Login with GitHub
        </Button>
      </div>

      <div className="text-center text-sm text-foreground/80">
        {isSignup ? "Already have an account?" : "Don't have an account?"}{" "}
        <button
          type="button"
          onClick={() => {
            setError(null);
            setMode(isSignup ? "login" : "signup");
          }}
          className="text-foreground underline underline-offset-4 hover:text-foreground/80 cursor-pointer"
        >
          {isSignup ? "Sign in" : "Sign up"}
        </button>
      </div>
    </form>
  );
}
