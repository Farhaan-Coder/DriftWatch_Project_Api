import type { ReactNode } from "react";
import { AuthGuard } from "@/components/auth-guard";
import { DriftWatchProvider } from "@/features/driftwatch/store";
import { DriftWatchShell } from "@/components/dashboard/driftwatch-shell";

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return (
    <AuthGuard>
      <DriftWatchProvider>
        <DriftWatchShell>{children}</DriftWatchShell>
      </DriftWatchProvider>
    </AuthGuard>
  );
}
