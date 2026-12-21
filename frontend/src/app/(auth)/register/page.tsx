import type { Metadata } from "next";
import Link from "next/link";
import { LoginForm } from "@/components/login-form";
import { DriftWatchLogo } from "@/components/ui/driftwatch-logo";
import SentinelOrbit3D from "@/components/ui/sentinel-orbit-3d";

export const metadata: Metadata = {
  title: "Create account - DriftWatch",
  description: "Create your DriftWatch account.",
};

export default function RegisterPage() {
  return (
    <div className="grid min-h-svh lg:grid-cols-2 bg-background text-foreground font-sans">
      <div className="flex flex-col gap-4 p-6 md:p-10">
        <div className="flex justify-center gap-2 md:justify-start">
          <Link
            href="/"
            className="flex items-center gap-2 text-foreground hover:text-foreground/80 transition-colors"
          >
            <DriftWatchLogo markSize={24} textClassName="text-base font-semibold" />
          </Link>
        </div>
        <div className="flex flex-1 items-center justify-center">
          <div className="w-full max-w-xs">
            <LoginForm defaultMode="signup" />
          </div>
        </div>
      </div>

      <div className="relative hidden overflow-hidden border-l border-border bg-muted lg:flex">
        <SentinelOrbit3D theme="light" />
      </div>
    </div>
  );
}
