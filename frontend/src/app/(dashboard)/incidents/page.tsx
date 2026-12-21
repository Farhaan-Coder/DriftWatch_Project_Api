import { Suspense } from "react";
import { IncidentsView } from "@/components/dashboard/views/incidents-view";

export default function IncidentsPage() {
  return (
    <Suspense fallback={null}>
      <IncidentsView />
    </Suspense>
  );
}
