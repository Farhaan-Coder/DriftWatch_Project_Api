"use client";

import { useParams } from "next/navigation";
import { MonitorFormView } from "@/components/dashboard/views/monitors-view";

export default function EditMonitorPage() {
  const params = useParams<{ id: string }>();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  return <MonitorFormView monitorId={id} />;
}
