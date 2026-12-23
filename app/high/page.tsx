"use client";
import { useMemo } from "react";
import { Flag } from "lucide-react";
import { useStore } from "@/lib/store";
import { PageHeader } from "@/components/page-header";
import { TaskList } from "@/components/task-list";

export default function HighPage() {
  const { tasks } = useStore();
  const list = useMemo(() => tasks.filter((t) => !t.trashed_at && !t.archived && t.status !== "completed" && t.priority === "high").sort((a, b) => (a.deadline_date || "9999") < (b.deadline_date || "9999") ? -1 : 1), [tasks]);
  return (
    <div className="space-y-4">
      <PageHeader
        icon={Flag}
        title="High Priority"
        subtitle="Deadlines 5–10 days away, earliest first."
      />
      <TaskList tasks={list} showFilters={false} emptyTitle="No high-priority tasks" emptyBody="Tasks due in 5–10 days will appear here." />
    </div>
  );
}
