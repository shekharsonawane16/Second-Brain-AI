"use client";
import Link from "next/link";
import { FolderKanban } from "lucide-react";
import { useStore } from "@/lib/store";
import { PageHeader } from "@/components/page-header";
import { TaskList } from "@/components/task-list";

export default function CategoryDetailPage({ params }: { params: { id: string } }) {
  const { id } = params;
  const { categories, tasks } = useStore();
  const cat = categories.find((c) => c.id === id);
  const list = tasks.filter((t) => t.category_id === id && !t.trashed_at && !t.archived && t.status !== "completed");

  if (!cat) {
    return (
      <div className="card p-8 text-center">
        <p className="font-semibold">Section not found</p>
        <Link href="/categories" className="text-sm text-indigo-700 dark:text-indigo-400 hover:underline">Back to sections</Link>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <PageHeader
        icon={FolderKanban}
        title={cat.name}
        actions={<Link href="/categories" className="btn-ghost py-1.5 text-xs">All sections</Link>}
      />
      <TaskList tasks={list} emptyTitle={`No active tasks in ${cat.name}`} emptyBody="Add a task to this section with Quick Add." />
    </div>
  );
}
