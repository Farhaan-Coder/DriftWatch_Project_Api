import type { ReactNode } from "react";
import { DriftWatchProvider } from "@/features/driftwatch/store";
import { DriftWatchShell } from "@/components/dashboard/driftwatch-shell";

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return (
    <DriftWatchProvider>
      <DriftWatchShell>{children}</DriftWatchShell>
    </DriftWatchProvider>
  );
}
