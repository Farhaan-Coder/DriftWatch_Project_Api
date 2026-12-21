"use client";

import { useParams } from "next/navigation";
import { MonitorDetailView } from "@/components/dashboard/views/monitor-detail-view";

export default function MonitorDetailPage() {
  const params = useParams<{ id: string }>();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  return <MonitorDetailView monitorId={id} />;
}
