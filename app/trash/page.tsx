"use client";
import { useMemo, useState } from "react";
import {
  ArchiveRestore, FolderKanban, Info, Library, ListChecks, NotebookPen, Trash2
} from "lucide-react";
import { useStore } from "@/lib/store";
import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/empty-state";
import { cn } from "@/lib/utils";

type TrashKind = "task" | "note" | "project" | "link";
type Filter = "all" | TrashKind;

interface TrashItem {
  kind: TrashKind;
  id: string;
  title: string;
  detail: string;
  trashedAt: string;
}

const KIND_LABEL: Record<TrashKind, string> = {
  task: "Task",
  note: "Note",
  project: "Project",
  link: "Link"
};

const KIND_ICON = {
  task: ListChecks,
  note: NotebookPen,
  project: FolderKanban,
  link: Library
};

const KIND_TONE: Record<TrashKind, string> = {
  task: "bg-violet-500/14 text-violet-700 dark:text-violet-300",
  note: "bg-blue-500/14 text-blue-700 dark:text-blue-300",
  project: "bg-amber-500/14 text-amber-700 dark:text-amber-300",
  link: "bg-cyan-500/14 text-cyan-700 dark:text-cyan-300"
};

function deletedLabel(iso: string): string {
  if (!iso) return "Recently deleted";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export default function TrashPage() {
  const {
    ready, tasks, smartNotes, projects, savedLinks,
    restoreTask, deleteTask, restoreSmartNote, deleteSmartNote,
    restoreProject, deleteProject, restoreSavedLink, deleteSavedLink, emptyTrash
  } = useStore();
  const [filter, setFilter] = useState<Filter>("all");

  const items = useMemo<TrashItem[]>(() => {
    const all: TrashItem[] = [
      ...tasks.filter((t) => t.trashed_at).map((t) => ({
        kind: "task" as const,
        id: t.id,
        title: t.title,
        detail: t.deadline_date ? `Deadline ${t.deadline_date}` : "No deadline",
        trashedAt: t.trashed_at || ""
      })),
      ...smartNotes.filter((n) => n.trashed_at).map((n) => ({
        kind: "note" as const,
        id: n.id,
        title: n.title,
        detail: n.note_type.charAt(0).toUpperCase() + n.note_type.slice(1),
        trashedAt: n.trashed_at || ""
      })),
      ...projects.filter((p) => p.trashed_at).map((p) => ({
        kind: "project" as const,
        id: p.id,
        title: p.name,
        detail: p.description || "No description",
        trashedAt: p.trashed_at || ""
      })),
      ...savedLinks.filter((l) => l.trashed_at).map((l) => ({
        kind: "link" as const,
        id: l.id,
        title: l.title || l.url,
        detail: (() => { try { return new URL(l.url).hostname.replace(/^www\./, ""); } catch { return l.url; } })(),
        trashedAt: l.trashed_at || ""
      }))
    ];
    return all.sort((a, b) => (a.trashedAt < b.trashedAt ? 1 : -1));
  }, [tasks, smartNotes, projects, savedLinks]);

  const counts = useMemo(() => ({
    all: items.length,
    task: items.filter((i) => i.kind === "task").length,
    note: items.filter((i) => i.kind === "note").length,
    project: items.filter((i) => i.kind === "project").length,
    link: items.filter((i) => i.kind === "link").length
  }), [items]);

  const visible = useMemo(
    () => (filter === "all" ? items : items.filter((i) => i.kind === filter)),
    [items, filter]
  );

  if (!ready) return <div className="skeleton h-64 w-full" />;

  const restore = (item: TrashItem) => {
    if (item.kind === "task") restoreTask(item.id);
    else if (item.kind === "note") restoreSmartNote(item.id);
    else if (item.kind === "project") restoreProject(item.id);
    else restoreSavedLink(item.id);
  };

  const deleteForever = (item: TrashItem) => {
    const consequence = item.kind === "project"
      ? " Its tasks, notes and links will be kept and unassigned."
      : item.kind === "note"
        ? " Tasks created from it will be kept."
        : item.kind === "task"
          ? " Its subtasks, task notes and calendar event will also be removed."
          : "";
    if (!confirm(`Permanently delete "${item.title}"? This cannot be undone.${consequence}`)) return;
    if (item.kind === "task") deleteTask(item.id, true);
    else if (item.kind === "note") deleteSmartNote(item.id, true);
    else if (item.kind === "project") deleteProject(item.id, true);
    else deleteSavedLink(item.id, true);
  };

  const filters: Array<{ value: Filter; label: string; count: number }> = [
    { value: "all", label: "All items", count: counts.all },
    { value: "task", label: "Tasks", count: counts.task },
    { value: "note", label: "Notes", count: counts.note },
    { value: "project", label: "Projects", count: counts.project },
    { value: "link", label: "Links", count: counts.link }
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        icon={Trash2}
        title="Trash"
        subtitle="Restore deleted work or permanently remove it. Nothing is erased automatically."
        actions={
          <button
            onClick={() => {
              if (!confirm(`Permanently delete all ${counts.all} item${counts.all === 1 ? "" : "s"} in Trash? This cannot be undone.`)) return;
              emptyTrash();
            }}
            disabled={counts.all === 0}
            className="flex items-center gap-1.5 rounded-xl border border-red-500/35 px-3 py-2 text-xs font-semibold text-red-700 dark:text-red-400 transition hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Trash2 size={14} /> Empty Trash
          </button>
        }
      />

      <div className="flex items-start gap-2.5 rounded-2xl border border-border/80 bg-muted/30 px-3.5 py-3 text-xs text-muted-foreground">
        <Info size={15} className="mt-0.5 shrink-0 text-violet-700 dark:text-violet-400" />
        <p>
          Deleted tasks, notes, projects and links stay here until you restore them or delete them forever.
          Restoring a project keeps its task, note and link relationships intact.
        </p>
      </div>

      <div className="card flex flex-wrap gap-1.5 p-2">
        {filters.map((f) => (
          <button
            key={f.value}
            onClick={() => setFilter(f.value)}
            className={cn("chip", filter === f.value && "chip-active")}
            aria-pressed={filter === f.value}
          >
            {f.label}
            <span className={cn("rounded-full px-1.5 py-0.5 text-[10px] font-semibold", filter === f.value ? "bg-violet-500/20 text-violet-700 dark:text-violet-100" : "bg-muted text-muted-foreground")}>
              {f.count}
            </span>
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <EmptyState
          icon={Trash2}
          title={filter === "all" ? "Trash is empty" : `No ${KIND_LABEL[filter].toLowerCase()}s in Trash`}
          body="When you delete a task, note, project or link it waits here so you can restore it safely."
        />
      ) : (
        <div className="space-y-2">
          {visible.map((item) => {
            const Icon = KIND_ICON[item.kind];
            return (
              <div key={`${item.kind}:${item.id}`} className="card flex flex-col gap-3 p-3 sm:flex-row sm:items-center">
                <span className={cn("icon-tile h-9 w-9 shrink-0", KIND_TONE[item.kind])}><Icon size={15} /></span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="truncate text-sm font-semibold">{item.title}</p>
                    <span className="rounded-full border border-border bg-muted/50 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">{KIND_LABEL[item.kind]}</span>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{item.detail} · Deleted {deletedLabel(item.trashedAt)}</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button onClick={() => restore(item)} className="btn-ghost flex items-center gap-1.5 !py-1.5 text-xs">
                    <ArchiveRestore size={13} /> Restore
                  </button>
                  <button
                    onClick={() => deleteForever(item)}
                    className="flex items-center gap-1.5 rounded-[10px] border border-red-500/35 px-3 py-1.5 text-xs font-medium text-red-700 dark:text-red-400 transition hover:bg-red-500/10"
                  >
                    <Trash2 size={12} /> Delete forever
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
