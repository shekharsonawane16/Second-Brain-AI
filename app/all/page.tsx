"use client";
import { useMemo } from "react";
import { ListTodo } from "lucide-react";
import { useStore } from "@/lib/store";
import { PageHeader } from "@/components/page-header";
import { TaskList } from "@/components/task-list";

export default function AllPage() {
  const { tasks } = useStore();
  const list = useMemo(() => tasks.filter((t) => !t.trashed_at && !t.archived && t.status !== "completed"), [tasks]);
  return (
    <div className="space-y-4">
      <PageHeader
        icon={ListTodo}
        title="All Tasks"
        subtitle={`${list.length} active task${list.length === 1 ? "" : "s"}. Search, filter and sort everything on your plate.`}
      />
      <TaskList tasks={list} emptyTitle="No active tasks" emptyBody="Press N or Add task to create your first task." />
    </div>
  );
}
